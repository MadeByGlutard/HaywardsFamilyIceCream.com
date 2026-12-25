// The one seed, set up by EmDash's own code on its own tables, as on a new site.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test, { before } from "node:test";
import { applySeed, validateSeed } from "emdash/seed";
import { allItems, rowsOf, sectionsOf } from "../src/square/menus.ts";
import { toFlavors } from "../src/square/flavors.ts";
import { catalogOf, emdashDatabase, json } from "./fake-square.mjs";

const seed = json("seed/seed.json");
const photos = json("seed/photos.json");
const square = json("seed/square.json");
const image = (filename) => readFileSync(new URL(`../seed/images/${filename}`, import.meta.url));

let db;

before(async () => {
  db = await emdashDatabase();

  globalThis.testEnv = {
    DB: db,
    MEDIA: {
      head: async (key) => (uploaded.has(key) ? {} : null),
      put: async () => assert.fail("only `astro dev` adds the files itself"),
    },
  };

  registerHooks({
    resolve: (name, context, next) =>
      name === "cloudflare:workers"
        ? { url: "stub:workers", shortCircuit: true }
        : next(name, context),
    load: (url, context, next) => {
      const module = (source) => ({ format: "module", shortCircuit: true, source });
      if (url === "stub:workers") return module("export const env = globalThis.testEnv;");
      if (url.endsWith(".json"))
        return module(`export default ${readFileSync(new URL(url), "utf8")}`);

      return next(url, context);
    },
  });

  // EmDash adds the content types on a new site's first request, and the content when it's set up.
  await applySeed(db.kysely, seed, { onConflict: "skip", includeContent: false });
  const { firstRun } = await import("../src/lib/first-run.ts");

  const setUp = async () => {
    await applySeed(db.kysely, seed, { onConflict: "skip", includeContent: true });

    return new Response("{}");
  };

  // Without the files, setup says so and changes nothing.
  refused = await firstRun("https://x.test", () => assert.fail("set up without photos"));
  mediaWhenRefused = db.rows("SELECT id FROM media");

  for (const { storage_key } of photos) uploaded.add(storage_key);
  await firstRun("https://x.test", setUp);

  // Setup on D1 takes several requests, so doing it again must change nothing.
  await firstRun("https://x.test", setUp);
});

const uploaded = new Set();
let refused;
let mediaWhenRefused;

test("setup waits for the starting photos", async () => {
  assert.equal(refused.status, 503);
  assert.match((await refused.json()).error.message, /sundae\.jpg.*npm run photos/);
  assert.deepEqual(mediaWhenRefused, []);
});

test("EmDash accepts the seed", () => {
  const { valid, errors } = validateSeed(seed);
  assert.deepEqual(errors, []);
  assert.ok(valid);
});

test("a new site gets every row once, and only this site’s content types", () => {
  for (const [collection, rows] of Object.entries(seed.content)) {
    assert.deepEqual(
      db.rows(`SELECT slug, status FROM ec_${collection} ORDER BY slug`),
      rows
        .map(({ slug, status = "published" }) => ({ slug, status }))
        .toSorted((a, b) => (a.slug < b.slug ? -1 : 1)),
      collection,
    );
  }

  assert.deepEqual(
    db
      .rows("SELECT slug FROM _emdash_collections")
      .map(({ slug }) => slug)
      .toSorted(),
    Object.keys(seed.content).toSorted(),
  );

  assert.deepEqual(db.rows("SELECT * FROM _emdash_taxonomy_defs"), []);
});

test("search engines are let in, except to Page not found", () => {
  assert.equal(seed.settings.staging, false);

  assert.deepEqual(
    db.rows(
      "SELECT p.slug FROM _emdash_seo s JOIN ec_site_pages p ON p.id = s.content_id WHERE s.seo_no_index = 1",
    ),
    [{ slug: "not-found" }],
  );
});

test("the menu and the bands lead to pages that exist", () => {
  assert.deepEqual(
    db.rows(
      "SELECT i.label FROM _emdash_menu_items i LEFT JOIN ec_site_pages p ON p.id = i.reference_id WHERE p.id IS NULL",
    ),
    [],
  );

  const bands =
    db.rows(`SELECT a.slug AS page, b.slug AS target FROM _emdash_content_references r JOIN _emdash_relations n ON n.id = r.relation_id
    JOIN ec_site_pages a ON a.translation_group = r.parent_group OR a.id = r.parent_group JOIN ec_site_pages b ON b.translation_group = r.child_group OR b.id = r.child_group ORDER BY 1`);

  assert.deepEqual(bands, [
    { page: "home", target: "history" },
    { page: "trees", target: "visit" },
  ]);
});

test("the blog post has its author, with the photo", () => {
  assert.deepEqual(
    db.rows(
      "SELECT b.display_name, m.filename FROM _emdash_bylines b JOIN media m ON m.id = b.avatar_media_id",
    ),
    [{ display_name: "Jennifer Robinson", filename: "jennifer.jpg" }],
  );
});

test("every photo the content uses is added, once, and is the file it says it is", () => {
  const used = [
    ...new Set(
      JSON.stringify([seed.content, seed.settings]).match(/01[A-HJKMNP-TV-Z0-9]{24}(?=")/g),
    ),
  ];

  for (const id of used)
    assert.ok(
      photos.some((photo) => photo.id === id),
      id,
    );

  assert.deepEqual(
    db.rows("SELECT id FROM media ORDER BY id").map(({ id }) => id),
    photos.map(({ id }) => id).toSorted(),
  );

  for (const { filename, size, storage_key } of photos) {
    assert.equal(image(filename).length, size, filename);
    assert.ok(storage_key.endsWith(".jpg"));
  }

  assert.equal(
    new Set(
      photos.map(({ filename }) => createHash("sha256").update(image(filename)).digest("hex")),
    ).size,
    photos.length,
    "no photo twice",
  );
});

test("the seed’s own wordings are for items that are on a menu", () => {
  const ids = new Set(allItems(square.menus).map(({ id }) => id));

  const items = seed.content.menu_wording.flatMap(({ slug, data }) =>
    data.square_items.map(({ id }) => [slug, id]),
  );

  assert.deepEqual(
    items.filter(([, id]) => !ids.has(id)),
    [],
  );

  for (const { slug, data } of seed.content.menu_wording) assert.ok(data.square_items.length, slug);
});

test("every heading has something under it, and no wording shows twice under one", () => {
  const pages = seed.content.site_pages.filter(({ data }) => data.square_part);

  assert.deepEqual(pages.map(({ slug }) => slug).toSorted(), [
    "flavors",
    "food",
    "sundaes",
    "trees",
  ]);

  for (const { data: period } of seed.content.schedule)
    for (const { data: page } of pages)
      for (const { name, items } of sectionsOf(
        square.menus,
        period.square_menu,
        page.square_part,
      )) {
        const rows = rowsOf(items, seed.content.menu_wording, ({ data }) => data.square_items);
        assert.ok(rows.length, name);
        assert.equal(new Set(rows).size, rows.length, name);
      }
});

test("the seed picks its menus from what Square offers", () => {
  const { menus, parts } = square.choices;

  for (const { slug, data } of seed.content.schedule)
    assert.ok(
      menus.some(({ id, name }) => id === data.square_menu.id && name === data.square_menu.name),
      slug,
    );

  for (const { slug, data } of seed.content.site_pages)
    if (data.square_part)
      assert.deepEqual(
        parts.find(({ name }) => name === data.square_part.name)?.ids,
        data.square_part.ids,
        slug,
      );
});

test("the seed’s flavors read back from Square the same", () => {
  const objects = catalogOf(square);

  const flavors = toFlavors({
    list: objects.find((o) => o.id === square.place.list),
    definitions: objects.filter((o) => o.type === "CUSTOM_ATTRIBUTE_DEFINITION"),
  });

  assert.equal(flavors.length, 55);

  assert.deepEqual(
    square.known.map(({ id }) => id).toSorted(),
    flavors
      .filter(({ allergens }) => allergens.length)
      .map(({ id }) => id)
      .toSorted(),
  );
});
