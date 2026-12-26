// Store info's lists leave their text boxes by themselves on the live site: nothing may be lost on the way.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { applySeed } from "emdash/seed";
import { lines } from "../src/lib/text.ts";
import { moveLists, storeLists } from "../src/lib/store-lists.ts";
import { emdashDatabase, json } from "./database.mjs";

const seed = json("seed/seed.json");
const store = seed.collections.find(({ slug }) => slug === "store");
const NEW = ["flavor_headings", "capital_words", "allergen_choices"];

// The live site before: three text boxes. Not the seed's own values, so these can only come from the boxes.
const text = {
  flavor_types: "Sorbet\n  Ice cream \n\nNo sugar added, ever",
  proper_names: 'Reese’s\nO\'Brien "Big"',
  allergens: "Sesame\nSoy",
};

const box = (slug) => ({ slug, label: `${slug}, one to a line`, type: "text" });

const live = {
  version: seed.version,
  collections: [
    {
      ...store,
      fields: [
        ...store.fields.filter(({ slug }) => !NEW.includes(slug)),
        ...Object.keys(text).map(box),
      ],
    },
  ],
  content: {
    store: [
      { ...seed.content.store[0], data: { phone: "1", address: "2", locality: "3", ...text } },
    ],
  },
};

let db;
let first;
const entry = () => db.rows("SELECT * FROM ec_store")[0];

const parsed = (row) => ({
  ...row,
  ...Object.fromEntries(NEW.map((f) => [f, JSON.parse(row[f])])),
});

before(async () => {
  db = await emdashDatabase();
  await applySeed(db.kysely, live, { onConflict: "skip", includeContent: true });

  // A draft with other text than what is live.
  const { id } = entry();
  const draft = JSON.stringify({ phone: "1", ...text, allergens: "Milk" });
  await db
    .prepare(
      "INSERT INTO revisions (id, collection, entry_id, data) VALUES ('draft', 'store', ?, ?)",
    )
    .bind(id, draft)
    .run();
  await db.prepare("UPDATE ec_store SET draft_revision_id = 'draft'").run();

  first = await moveLists(db, db.kysely, store.fields);
});

test("every entry moves, in order, and the old text stays", () => {
  assert.deepEqual(first, NEW);
  const row = parsed(entry());
  assert.deepEqual(row.flavor_headings, [
    { name: "Sorbet" },
    { name: "Ice cream" },
    { name: "No sugar added, ever" },
  ]);
  assert.deepEqual(row.capital_words, ["Reese’s", 'O\'Brien "Big"']);
  assert.deepEqual(row.allergen_choices, ["Sesame", "Soy"]);
  for (const [slug, value] of Object.entries(text)) assert.equal(row[slug], value);
});

test("a draft keeps its own entries", () => {
  const [{ data }] = db.rows("SELECT data FROM revisions WHERE id = 'draft'");
  assert.deepEqual(JSON.parse(data).allergen_choices, ["Milk"]);
});

test("pages show the same before the move as after it", () => {
  const same = {
    flavorHeadings: lines(text.flavor_types),
    capitalWords: lines(text.proper_names),
    allergenChoices: lines(text.allergens),
  };

  assert.deepEqual(storeLists(text), same);
  assert.deepEqual(storeLists(parsed(entry())), same);
});

test("a list staff empty stays empty", () => {
  assert.deepEqual(storeLists({ ...text, allergen_choices: [] }).allergenChoices, []);
});

test("doing it again changes nothing, not even with other entries in the lists", async () => {
  await db.prepare(`UPDATE ec_store SET allergen_choices = '["Eggs"]'`).run();
  assert.deepEqual(await moveLists(db, db.kysely, store.fields), []);

  // Two at once: the other one had looked before this one was done.
  await db.prepare("UPDATE _emdash_fields SET label = slug WHERE slug = 'allergens'").run();
  await moveLists(db, db.kysely, store.fields);
  assert.equal(entry().allergen_choices, '["Eggs"]');
});

test("the new fields take the old ones’ places, and the old ones go last", () => {
  const fields = db.rows(
    "SELECT slug, label, type, widget FROM _emdash_fields ORDER BY sort_order",
  );

  const last = fields.slice(-3);
  assert.deepEqual(last.map(({ slug }) => slug).toSorted(), Object.keys(text).toSorted());
  for (const { label } of last) assert.match(label, /^No longer used: /);

  for (const slug of NEW) {
    const { type, widget } = fields.find((field) => field.slug === slug);
    assert.equal(type, "json");
    assert.match(widget, /^field-kit:/);
  }
});

test("a new site has nothing to move", async () => {
  const fresh = await emdashDatabase();
  await applySeed(fresh.kysely, seed, { onConflict: "skip", includeContent: false });
  assert.deepEqual(await moveLists(fresh, fresh.kysely, store.fields), []);
});
