// Previews change a stand-in for Square. Node runs this file on its own, so what it sets reaches no other test.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { emdashDatabase, json } from "./fake-square.mjs";
import { addFlavorsTable, writer } from "./flavor-entries.mjs";

test("a preview reads and writes its stand-in, and never asks for anything over the network", async (t) => {
  const db = await emdashDatabase();
  await addFlavorsTable(db);
  globalThis.__SQUARE_STAND_IN__ = true;
  globalThis.standInEnv = { DB: db };

  registerHooks({
    resolve: (name, context, next) =>
      name === "cloudflare:workers"
        ? {
            url: "data:text/javascript,export const env = globalThis.standInEnv",
            shortCircuit: true,
          }
        : next(name, context),
  });

  // After the line above that stands in for the build's own.
  const { copyFlavors, publishFlavor, readEntries } = await import("../src/square/copy.ts");
  const { readSnapshot, refresh } = await import("../src/square/snapshot.ts");
  const { STAND_IN_ACCESS: access } = await import("../src/square/stand-in.ts");

  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("asked over the network"));
  const entries = writer(db);

  await refresh(db, access, { purge: async () => {} });
  while ((await copyFlavors(db, entries)).left);

  const { flavors } = json("seed/square.json");
  const [entry] = await readEntries(db);
  assert.equal((await readEntries(db)).length, flavors.length);

  await entries.stage(entry.id, { ...entry.live, description: "Only here" });
  await publishFlavor(db, access, entry.id, assert.fail, { purge: async () => {} });
  await refresh(db, access, { purge: async () => {} });

  const snapshot = await readSnapshot(db);
  assert.ok(snapshot.flavors.some(({ description }) => description === "Only here"));
  assert.equal(fetch.mock.callCount(), 0);
});
