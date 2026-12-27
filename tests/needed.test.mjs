// What can't be unpublished or deleted, because every page needs it.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { before } from "node:test";
import { applySeed } from "emdash/seed";
import { emdashDatabase, json } from "./database.mjs";

let db;
let neededBySite;

before(async () => {
  db = await emdashDatabase();
  await applySeed(db.kysely, json("seed/seed.json"), { onConflict: "skip", includeContent: true });
  globalThis.testDb = db.kysely;

  registerHooks({
    resolve: (name, context, next) =>
      name === "emdash/runtime" ? { url: "stub:runtime", shortCircuit: true } : next(name, context),
    load: (url, context, next) =>
      url === "stub:runtime"
        ? {
            format: "module",
            shortCircuit: true,
            source: "export const getDb = async () => globalThis.testDb;",
          }
        : next(url, context),
  });

  ({ neededBySite } = await import("../src/lib/needed.ts"));
});

test("Store info stays", async () => {
  assert.match(await neededBySite("store", "milford"), /has to stay published/);
});

test("the last dated period stays, and one without a first day doesn’t stand in for it", async () => {
  const [last, undated, ...others] = db.rows("SELECT slug FROM ec_schedule ORDER BY slug");
  assert.equal(await neededBySite("schedule", last.slug), undefined);

  for (const { slug } of others)
    await db.prepare("UPDATE ec_schedule SET status = 'draft' WHERE slug = ?").bind(slug).run();

  await db
    .prepare("UPDATE ec_schedule SET status = 'published' WHERE slug = ?")
    .bind(last.slug)
    .run();

  // The admin saves an empty date as '', not NULL.
  await db
    .prepare("UPDATE ec_schedule SET status = 'published', start_date = '' WHERE slug = ?")
    .bind(undated.slug)
    .run();

  assert.match(await neededBySite("schedule", last.slug), /only published period/);
  assert.equal(await neededBySite("schedule", undated.slug), undefined);
});
