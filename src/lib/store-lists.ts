/**
 * Store info's lists, and the one-time move from the text boxes that held them, one entry to a line.
 * EmDash can't turn a text field into a list, so each list is a new field that starts with what its box
 * holds. The box keeps its text, last in the form, so going back to the code before this loses nothing.
 *
 * Once the live site has moved: delete the three old fields under Content Types, and here everything but
 * storeLists, along with its call in src/middleware.ts.
 */
import { SchemaRegistry, type CreateFieldInput } from "emdash";
import { lines } from "./text.ts";

/** Headings have an order staff can change, so they are rows with a name. The others are tags. */
const LISTS = [
  { from: "flavor_types", to: "flavor_headings", was: "Flavors page headings", rows: true },
  { from: "proper_names", to: "capital_words", was: "menu words that keep their capital" },
  { from: "allergens", to: "allergen_choices", was: "allergens to choose from" },
];

type Data = Record<string, unknown>;

/** The entries of a list, saved as tags or as rows. Until the move has run, those of the old box. */
function entries(data: Data, to: string) {
  const saved = data[to];

  if (!Array.isArray(saved))
    return lines(data[LISTS.find((list) => list.to === to)!.from] as string | undefined);

  return saved
    .map((entry) => String((typeof entry === "string" ? entry : entry?.name) ?? "").trim())
    .filter(Boolean);
}

export const storeLists = (data: Data) => ({
  flavorHeadings: entries(data, "flavor_headings"),
  capitalWords: entries(data, "capital_words"),
  allergenChoices: entries(data, "allergen_choices"),
});

/** The parts of D1 used here. */
interface Statement {
  bind(...values: unknown[]): Statement;
  all<T>(): Promise<{ results: T[] }>;
}

interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<unknown>;
}

type Kysely = ConstructorParameters<typeof SchemaRegistry>[0];

/** How an old box's label starts once its list has moved. That is also how a later run knows. */
const DONE = "No longer used: ";

/**
 * Makes the new fields and fills them, in the entry and in its saved versions. Safe to run more than once or
 * twice at the same time: filling and relabeling happen together or not at all, and a list that has a
 * value is left alone. `kysely` is EmDash's own handle on `db`. Answers which lists it moved.
 */
export async function moveLists(db: Database, kysely: Kysely, fields: CreateFieldInput[]) {
  const { results: there } = await db
    .prepare(
      `SELECT f.id, f.slug, f.label, f.sort_order FROM _emdash_fields f
      JOIN _emdash_collections c ON c.id = f.collection_id WHERE c.slug = 'store'`,
    )
    .all<{ id: string; slug: string; label: string; sort_order: number }>();

  const todo = LISTS.flatMap((list) => {
    const old = there.find(({ slug }) => slug === list.from);

    return old && !old.label.startsWith(DONE) ? [{ ...list, old }] : [];
  });

  if (!todo.length) return [];

  const registry = new SchemaRegistry(kysely);

  for (const { to, old } of todo) {
    if (there.some(({ slug }) => slug === to)) continue;

    const field = fields.find(({ slug }) => slug === to);
    if (!field) throw new Error(`seed/seed.json has no ${to} in Store info.`);
    await registry.createField("store", { ...field, sortOrder: old.sort_order });
  }

  const value = (text: unknown, rows?: boolean) => {
    const list = lines(typeof text === "string" ? text : "");

    return JSON.stringify(rows ? list.map((name) => ({ name })) : list);
  };

  const [{ results: stores }, { results: versions }] = await Promise.all([
    db.prepare("SELECT * FROM ec_store").all<Data>(),
    db
      .prepare("SELECT id, data FROM revisions WHERE collection = 'store'")
      .all<{ id: string; data: string }>(),
  ]);

  await db.batch(
    todo.flatMap(({ from, to, was, rows, old }) => [
      ...stores.map((store) =>
        db
          .prepare(`UPDATE ec_store SET "${to}" = ? WHERE id = ? AND "${to}" IS NULL`)
          .bind(value(store[from], rows), store.id),
      ),
      ...versions.map(({ id, data }) =>
        db
          .prepare(
            `UPDATE revisions SET data = json_set(data, '$.${to}', json(?))
            WHERE id = ? AND json_extract(data, '$.${to}') IS NULL`,
          )
          .bind(value(JSON.parse(data)[from], rows), id),
      ),
      db
        .prepare("UPDATE _emdash_fields SET label = ?, sort_order = ? WHERE id = ?")
        .bind(DONE + was, old.sort_order + 1000, old.id),
    ]),
  );

  return todo.map(({ to }) => to);
}

let moved = false;

/**
 * For the site's middleware: moves the lists the first time someone or something asks for the admin or its
 * API after the deploy. If it can't, the request goes on as usual, pages keep reading the old boxes, and
 * the next request tries again.
 */
export async function moveListsOnce(pathname: string) {
  if (moved || !pathname.startsWith("/_emdash/") || pathname.startsWith("/_emdash/api/media/"))
    return;

  try {
    const [{ env }, { getDb }, { default: seed }] = await Promise.all([
      import("cloudflare:workers"),
      import("emdash/runtime"),
      import("../../seed/seed.json"),
    ]);

    const { fields } = seed.collections.find(({ slug }) => slug === "store")!;
    const { DB } = env as unknown as { DB: Database };
    const lists = await moveLists(DB, await getDb(), fields as CreateFieldInput[]);
    if (lists.length) console.log(`[store-lists] Moved: ${lists.join(", ")}`);
    moved = true;
  } catch (error) {
    console.error("[store-lists] Couldn’t move the lists yet:", error);
  }
}
