// A new preview is a copy of production: its content and photos, and nothing private. The same file in every
// site that has these previews. What this site's own config copies is in preview-config.test.mjs, if it asks for anything.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { applySeed } from "emdash/seed";
import site from "../preview.config.mjs";
import { clone, isSetUp } from "../scripts/clone.mjs";
import { addNewFields } from "../src/lib/new-fields.ts";
import { emdashDatabase } from "./database.mjs";

const SITE = "https://a-branch.example.workers.dev";
// Longer than D1 takes in one statement, with what could break it in two: quotes, lines, emoji.
const LONG = "It’s 'quoted';\n-- 🍕\n".repeat(9000);

const field = (slug, type = "string") => ({ slug, label: slug, type });

const collection = (slug, fields) => ({
  slug,
  label: slug,
  supports: ["drafts", "revisions"],
  fields,
});

const old = {
  version: "1",
  settings: { title: "A site" },
  collections: [collection("shops", [field("title"), field("text", "text")])],
  content: {
    shops: [{ id: "one", slug: "one", status: "published", data: { title: "One", text: LONG } }],
  },
};

// What the branch adds: a field with a value, a yes or no, a list, and a content type.
const seed = {
  ...old,
  collections: [
    collection("shops", [
      ...old.collections[0].fields,
      field("phone"),
      field("open", "boolean"),
      field("hours", "json"),
    ]),
    collection("jobs", [field("title")]),
  ],
  content: {
    shops: [
      {
        ...old.content.shops[0],
        data: { title: "Not this", phone: "555-0100", open: true, hours: ["9 to 5"] },
      },
    ],
    jobs: [{ id: "cook", slug: "cook", status: "published", data: { title: "Cook" } }],
  },
};

let production;
let preview;
let copy;

const reading = (db) => async (sql) => {
  assert.match(sql, /^SELECT [^;]*$/, "production is only read");

  return db.rows(sql);
};

before(async () => {
  production = await emdashDatabase();
  assert.equal(await isSetUp(reading(production)), false);
  await applySeed(production.kysely, old, { onConflict: "skip", includeContent: true });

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
  await run("UPDATE ec_shops SET author_id = 'u1'");
  await run(
    "INSERT INTO media (id, filename, mime_type, storage_key, status, author_id) VALUES ('m1', 'a.jpg', 'image/jpeg', 'm1.jpg', 'ready', 'u1')",
  );

  for (const [name, value] of [
    ["emdash:setup_complete", true],
    ["emdash:site_url", "https://PRIVATE.test"],
    ["site:url", "https://PRIVATE.test"],
    ["emdash:preview_secret", "PRIVATE"],
    ["plugin:my-plugin:settings:token", "PRIVATE"],
  ])
    await run("INSERT INTO options (name, value) VALUES (?, ?)", name, JSON.stringify(value));

  for (const [plugin, name, id, data] of [
    ["my-plugin", "cache", "latest", { at: "2027" }],
    ["my-plugin", "cache", "older", { by: "PRIVATE" }],
    ["my-plugin", "log", "l1", { by: "PRIVATE" }],
    ["auth:admin-login-classic", "credentials", "u1", { hash: "PRIVATE" }],
    ["password", "resets", "r1", { hash: "PRIVATE" }],
  ])
    await run(
      "INSERT INTO _plugin_storage (plugin_id, collection, id, data) VALUES (?, ?, ?, ?)",
      plugin,
      name,
      id,
      JSON.stringify(data),
    );

  assert.equal(await isSetUp(reading(production)), true);
  copy = await clone(reading(production), SITE);
  preview = await emdashDatabase(copy.sql);
});

test("the content is production’s, long texts included", () => {
  assert.equal(preview.rows("SELECT text FROM ec_shops")[0].text, LONG);
  assert.deepEqual(copy.photos, ["m1.jpg"]);
  const settings = "SELECT name, value FROM options WHERE name = 'site:title'";
  assert.equal(preview.rows(settings).length, 1);
  assert.deepEqual(preview.rows(settings), production.rows(settings));
});

test("every table, index and trigger is there", () => {
  const names = (db) =>
    db.rows("SELECT type || ' ' || name AS n FROM sqlite_master").map((o) => o.n);

  const there = new Set(names(preview));

  assert.deepEqual(
    names(production).filter((name) => !there.has(name)),
    [],
  );
});

test("nothing private leaves production", () => {
  assert.doesNotMatch(copy.sql, /PRIVATE/i);
  assert.deepEqual(preview.rows("SELECT id FROM users"), []);
  assert.deepEqual(preview.rows("SELECT id FROM ec_shops WHERE author_id IS NOT NULL"), []);
  assert.deepEqual(preview.rows("SELECT id FROM _plugin_storage"), []);
  assert.deepEqual(preview.rows("PRAGMA foreign_key_check"), []);
});

test("a site can keep some of a plugin’s storage, never a sign-in plugin’s", async () => {
  const keep = (pluginData) => clone(reading(production), SITE, { pluginData });
  const kept = await emdashDatabase((await keep({ "my-plugin": { cache: ["latest"] } })).sql);
  assert.deepEqual(kept.rows("SELECT id FROM _plugin_storage"), [{ id: "latest" }]);

  for (const plugin of ["auth:admin-login-classic", "AUTH:x", "password"])
    await assert.rejects(keep({ [plugin]: { credentials: true } }), /stays in production/);

  await assert.rejects(keep({ "my-plugin": { cache: [] } }), /list the IDs/);
});

test("this site’s config names what production has, and asks for nothing private", async () => {
  for (const name of [site.worker, site.database, site.bucket]) assert.match(name, /^[a-z0-9-]+$/);
  assert.doesNotMatch((await clone(reading(production), SITE, site)).sql, /PRIVATE/i);
});

test("it has its own address", () => {
  assert.deepEqual(preview.rows("SELECT value FROM options WHERE name LIKE '%url'"), [
    { value: JSON.stringify(SITE) },
  ]);
});

test("what the branch adds to the seed is added once, with its values", async () => {
  const added = await addNewFields(preview, preview.kysely, seed);
  assert.deepEqual(added.toSorted(), ["jobs", "shops.hours", "shops.open", "shops.phone"]);
  assert.deepEqual(await addNewFields(preview, preview.kysely, seed), []);

  assert.deepEqual(preview.rows("SELECT title, phone, open, hours FROM ec_shops"), [
    { title: "One", phone: "555-0100", open: 1, hours: '["9 to 5"]' },
  ]);

  assert.deepEqual(preview.rows("SELECT title FROM ec_jobs"), [{ title: "Cook" }]);

  assert.deepEqual(
    preview.rows(
      "SELECT json_extract(data, '$.phone') AS phone FROM revisions WHERE id IN (SELECT live_revision_id FROM ec_shops)",
    ),
    preview.rows("SELECT phone FROM ec_shops WHERE live_revision_id IS NOT NULL"),
  );
});
