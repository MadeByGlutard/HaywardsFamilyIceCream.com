// Hayward's own content in a preview, and what preview.config.mjs lets it take from the site's plugin.
import assert from "node:assert/strict";
import test, { before } from "node:test";
import { applySeed } from "emdash/seed";
import site from "../preview.config.mjs";
import { clone } from "../scripts/clone.mjs";
import { emdashDatabase, json } from "./database.mjs";

let production;
let preview;

before(async () => {
  production = await emdashDatabase();

  await applySeed(production.kysely, json("seed/seed.json"), {
    onConflict: "skip",
    includeContent: true,
  });

  for (const [plugin, collection, id] of [
    ["haywards-admin", "square", "snapshot"],
    ["haywards-admin", "square", "editing"],
    ["haywards-admin", "square", "stand-in"],
    ["haywards-admin", "links", "e1"],
    ["haywards-admin", "tubs", "f1"],
    ["haywards-admin", "tubLog", "t1"],
    ["auth:password", "credentials", "u1"],
  ])
    await production
      .prepare(
        "INSERT INTO _plugin_storage (plugin_id, collection, id, data) VALUES (?, ?, ?, '{}')",
      )
      .bind(plugin, collection, id)
      .run();

  for (const name of ["square", "squareWebhook"])
    await production
      .prepare("INSERT INTO options (name, value) VALUES (?, '\"PRIVATE\"')")
      .bind(`plugin:haywards-admin:settings:${name}`)
      .run();

  const { sql } = await clone(async (query) => production.rows(query), "https://x.test", site);
  preview = await emdashDatabase(sql);
});

test("the content is production’s", () => {
  for (const table of [
    "ec_store",
    "ec_site_pages",
    "ec_schedule",
    "ec_posts",
    "_emdash_menu_items",
    "_emdash_content_references",
    "_emdash_redirects",
    "_emdash_redirect_state",
  ]) {
    const rows = production.rows(`SELECT * FROM ${table}`);
    assert.ok(rows.length, table);
    assert.deepEqual(preview.rows(`SELECT * FROM ${table}`), rows, table);
  }
});

test("a copy can’t change Square, and keeps the menu and tub counts", () => {
  assert.deepEqual(preview.rows("SELECT collection, id FROM _plugin_storage ORDER BY collection"), [
    { collection: "links", id: "e1" },
    { collection: "square", id: "snapshot" },
    { collection: "tubs", id: "f1" },
  ]);

  assert.deepEqual(preview.rows("SELECT name FROM options WHERE name LIKE 'plugin:%'"), []);
});
