/**
 * Previews only: a preview copies production, or keeps its own content from an earlier push, so it can
 * lack fields and content types its branch has just added to seed/seed.json. This adds them, with the
 * seed's values. What is there already stays as it is.
 */
import { applySeed, type SeedFile } from "emdash/seed";
import seedFile from "../../seed/seed.json";

const seed = seedFile as unknown as SeedFile;
type Row = { collection: string; field: string | null };

/** How a column holds a value: lists and objects as JSON, yes and no as 1 and 0. */
const stored = (value: unknown) => {
  if (typeof value === "boolean") return Number(value);

  return typeof value === "object" && value !== null ? JSON.stringify(value) : value;
};

/** Fills a field that was just made, in the entry and in the versions of it the editor opens. */
function fill(db: D1Database, collection: string, slug: string, field: string, value: unknown) {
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

/** Answers what it added, such as `store.email_button`. `kysely` is EmDash's own handle on `db`. */
export async function addNewFields(db: D1Database, kysely: Parameters<typeof applySeed>[0]) {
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
        .filter((field) => entry && field.type !== "reference" && data[field.slug] !== undefined)
        .flatMap((field) => fill(db, slug, entry as string, field.slug, data[field.slug])),
    );

    if (values.length) await db.batch(values);
    added.push(...fields.map((field) => `${slug}.${field.slug}`));
  }

  return added;
}
