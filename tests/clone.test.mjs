// A new preview is a copy of production: its content and photos, and nothing private.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import test, { before } from "node:test";
import { applySeed } from "emdash/seed";
import { clone, isSetUp } from "../scripts/clone.mjs";
import { emdashDatabase, json } from "./fake-square.mjs";

registerHooks({
  load: (url, context, next) =>
    url.endsWith("/seed/seed.json")
      ? {
          format: "module",
          shortCircuit: true,
          source: `export default ${readFileSync(new URL(url), "utf8")}`,
        }
      : next(url, context),
});

const seed = json("seed/seed.json");
const SITE = "https://a-branch.example.workers.dev";
const NEW = ["email_button", "reopening_line"];
// Longer than D1 takes in one statement, with what could break it in two: quotes, lines, emoji.
const LONG = "It’s 'quoted';\n-- 🍦\n".repeat(9000);

let production;
let preview;
let copy;
let added;

const reading = (db) => async (sql) => {
  assert.match(sql, /^SELECT [^;]*$/, "production is only read");

  return db.rows(sql);
};

before(async () => {
  production = await emdashDatabase();
  assert.equal(await isSetUp(reading(production)), false);

  // Production before the branch: without Jobs, and without two of Store info's fields.
  await applySeed(
    production.kysely,
    {
      ...seed,
      collections: seed.collections
        .filter(({ slug }) => slug !== "jobs")
        .map((c) => ({ ...c, fields: c.fields.filter(({ slug }) => !NEW.includes(slug)) })),
      content: Object.fromEntries(
        Object.entries(seed.content)
          .filter(([slug]) => slug !== "jobs")
          .map(([slug, rows]) => [
            slug,
            rows.map((row) => ({
              ...row,
              data: Object.fromEntries(
                Object.entries(row.data).filter(([field]) => !NEW.includes(field)),
              ),
            })),
          ]),
      ),
    },
    { onConflict: "skip", includeContent: true },
  );

  const run = (sql, ...values) =>
    production
      .prepare(sql)
      .bind(...values)
      .run();

  await run("INSERT INTO users (id, email, name, role) VALUES ('u1', 'PRIVATE@x.test', 'P', 50)");
  await run(
    "INSERT INTO auth_tokens (hash, user_id, type, expires_at) VALUES ('PRIVATE', 'u1', 'invite', '2030')",
  );
  await run("INSERT INTO _emdash_404_log (id, path, ip) VALUES ('l', '/PRIVATE', 'PRIVATE')");
  await run("UPDATE ec_store SET phone = '603-555-0100', allergy_note = ?, author_id = 'u1'", LONG);
  await run("UPDATE _emdash_bylines SET user_id = 'u1'");
  await run(
    "INSERT INTO media (id, filename, mime_type, storage_key, status, author_id) VALUES ('m1', 'a.jpg', 'image/jpeg', 'm1.jpg', 'ready', 'u1')",
  );

  for (const [name, value] of [
    ["emdash:setup_complete", true],
    ["emdash:site_url", "https://PRIVATE.test"],
    ["site:url", "https://PRIVATE.test"],
    ["emdash:preview_secret", "PRIVATE"],
    ["plugin:haywards-admin:settings:square", "PRIVATE"],
    ["plugin:haywards-admin:settings:squareWebhook", "PRIVATE"],
  ])
    await run("INSERT INTO options (name, value) VALUES (?, ?)", name, JSON.stringify(value));

  for (const [plugin, collection, id, data] of [
    ["haywards-admin", "square", "snapshot", { at: "2027" }],
    ["haywards-admin", "square", "editing", { on: true }],
    ["haywards-admin", "tubs", "f1", { hard: 2 }],
    ["haywards-admin", "tubLog", "t1", { by: "PRIVATE" }],
    ["password", "credentials", "u1", { hash: "PRIVATE" }],
    ["password", "resets", "r1", { hash: "PRIVATE" }],
  ])
    await run(
      "INSERT INTO _plugin_storage (plugin_id, collection, id, data) VALUES (?, ?, ?, ?)",
      plugin,
      collection,
      id,
      JSON.stringify(data),
    );

  assert.equal(await isSetUp(reading(production)), true);
  copy = await clone(reading(production), SITE);
  preview = await emdashDatabase(copy.sql);
  const { addNewFields } = await import("../src/lib/new-fields.ts");
  added = [
    await addNewFields(preview, preview.kysely),
    await addNewFields(preview, preview.kysely),
  ];
});

test("the content is production’s, long texts included", () => {
  const [store] = preview.rows("SELECT phone, allergy_note FROM ec_store");
  assert.equal(store.phone, "603-555-0100");
  assert.equal(store.allergy_note, LONG);

  for (const table of [
    "ec_site_pages",
    "ec_schedule",
    "ec_posts",
    "_emdash_menu_items",
    "_emdash_content_references",
    "_emdash_redirects",
    "_emdash_redirect_state",
  ])
    assert.deepEqual(
      preview.rows(`SELECT * FROM ${table}`),
      production.rows(`SELECT * FROM ${table}`),
      table,
    );

  assert.deepEqual(
    copy.photos.toSorted(),
    production
      .rows("SELECT storage_key FROM media")
      .map((m) => m.storage_key)
      .toSorted(),
  );

  assert.ok(copy.photos.includes("m1.jpg"));
});

test("every table, index and trigger is there", () => {
  const names = (db) =>
    db
      .rows("SELECT type, name FROM sqlite_master WHERE name NOT LIKE '%jobs%'")
      .map(({ type, name }) => `${type} ${name}`);

  const there = new Set(names(preview));

  assert.deepEqual(
    names(production).filter((name) => !there.has(name)),
    [],
  );
});

test("nothing private leaves production", () => {
  assert.doesNotMatch(copy.sql, /PRIVATE/i);
  assert.deepEqual(preview.rows("SELECT id FROM users"), []);
  assert.deepEqual(preview.rows("SELECT id FROM ec_store WHERE author_id IS NOT NULL"), []);
  assert.deepEqual(preview.rows("PRAGMA foreign_key_check"), []);
});

test("a copy can’t change Square, and keeps the menu and tub counts", () => {
  assert.deepEqual(preview.rows("SELECT collection, id FROM _plugin_storage ORDER BY collection"), [
    { collection: "square", id: "snapshot" },
    { collection: "tubs", id: "f1" },
  ]);

  assert.deepEqual(preview.rows("SELECT name FROM options WHERE name LIKE 'plugin:%'"), []);
});

test("it has its own address", () => {
  assert.deepEqual(preview.rows("SELECT value FROM options WHERE name LIKE '%url'"), [
    { value: JSON.stringify(SITE) },
  ]);
});

test("what the branch adds to the seed is added once, with its wording", () => {
  assert.deepEqual(added[0].toSorted(), ["jobs", ...NEW.map((field) => `store.${field}`)]);
  assert.deepEqual(added[1], []);
  const { email_button, reopening_line } = seed.content.store[0].data;

  assert.deepEqual(preview.rows("SELECT phone, email_button, reopening_line FROM ec_store"), [
    { phone: "603-555-0100", email_button, reopening_line },
  ]);

  assert.deepEqual(
    preview.rows(
      "SELECT json_extract(data, '$.email_button') AS b FROM revisions WHERE id IN (SELECT live_revision_id FROM ec_store)",
    ),
    preview.rows("SELECT email_button AS b FROM ec_store WHERE live_revision_id IS NOT NULL"),
  );

  assert.equal(preview.rows("SELECT id FROM ec_jobs").length, seed.content.jobs.length);
});
