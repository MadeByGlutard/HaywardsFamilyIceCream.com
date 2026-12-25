/**
 * Previews only: a preview copies production, or keeps its own content from an earlier push, so it can
 * lack fields and content types its branch has just added to seed/seed.json. This adds them, with the
 * seed's values. What is there already stays as it is. The same file in every site that has these
 * previews (scripts/preview.mjs).
 */
import { applySeed, type SeedFile } from "emdash/seed";

/** The parts of D1 used here. */
interface Statement {
  bind(...values: unknown[]): Statement;
  all<T>(): Promise<{ results: T[] }>;
}

interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<unknown>;
}

type Kysely = Parameters<typeof applySeed>[0];
type Row = { collection: string; field: string | null };

/** How a column holds a value: lists and objects as JSON, yes and no as 1 and 0. */
const stored = (value: unknown) => {
  if (typeof value === "boolean") return Number(value);

  return typeof value === "object" && value !== null ? JSON.stringify(value) : value;
};

/** A photo's file isn't read again here: pick it in the admin. */
const isPlain = (value: unknown) =>
  value !== undefined && !JSON.stringify(value).includes('"$media"');

/** Fills a field that was just made, in the entry and in the versions of it the editor opens. */
function fill(db: Database, collection: string, slug: string, field: string, value: unknown) {
  const table = `ec_${collection}`;

  return [
    db.prepare(`UPDATE ${table} SET "${field}" = ? WHERE slug = ?`).bind(stored(value), slug),
    db
      .prepare(
        `UPDATE revisions SET data = json_set(data, '$.${field}', json(?)) WHERE id IN (
        SELECT live_revision_id FROM ${table} WHERE slug = ? UNION SELECT draft_revision_id FROM ${table} WHERE slug = ?)`,
      )
      .bind(JSON.stringify(value), slug, slug),
  ];
}

/** Answers what it added, such as `store.phone`. `kysely` is EmDash's own handle on `db`. */
export async function addNewFields(db: Database, kysely: Kysely, seed: SeedFile) {
  const { results } = await db
    .prepare(
      "SELECT c.slug AS collection, f.slug AS field FROM _emdash_collections c LEFT JOIN _emdash_fields f ON f.collection_id = c.id",
    )
    .all<Row>();

  const added: string[] = [];

  for (const collection of seed.collections ?? []) {
    const { slug } = collection;
    const there = results.filter((row) => row.collection === slug);
    const entries = seed.content?.[slug] ?? [];

    if (!there.length) {
      await applySeed(
        kysely,
        { version: seed.version, collections: [collection], content: { [slug]: entries } },
        { onConflict: "skip", includeContent: true },
      );

      added.push(slug);
      continue;
    }

    const fields = collection.fields.filter((f) => !there.some(({ field }) => field === f.slug));
    if (!fields.length) continue;

    await applySeed(
      kysely,
      { version: seed.version, collections: [{ ...collection, fields }] },
      { onConflict: "update" },
    );

    const values = entries.flatMap(({ slug: entry, data }) =>
      fields
        // A link to another entry isn't kept in a column. Pick it in the admin.
        .filter((field) => entry && field.type !== "reference" && isPlain(data[field.slug]))
        .flatMap((field) => fill(db, slug, entry as string, field.slug, data[field.slug])),
    );

    if (values.length) await db.batch(values);
    added.push(...fields.map((field) => `${slug}.${field.slug}`));
  }

  return added;
}

/**
 * For the site's middleware. scripts/preview.mjs asks for EmDash's setup after every deploy, and a copy that
 * is already set up answers 409: the new fields are added then, and X-Added says which.
 */
export async function onPreviewSetup(request: Request, response: Response, kysely: Kysely) {
  const { pathname } = new URL(request.url);
  if (request.method !== "POST" || pathname !== "/_emdash/api/setup" || response.status !== 409)
    return;

  const { env } = await import("cloudflare:workers");
  const { default: seed } = await import("../../seed/seed.json");
  const { DB } = env as unknown as { DB: Database };
  const added = await addNewFields(DB, kysely, seed as unknown as SeedFile);
  // Always there, so the deploy knows this ran.
  response.headers.set("X-Added", added.join(", ") || "nothing");
}
