// Flavors as entries in EmDash: a copy of Square's list that staff edit, with Square in charge.
import assert from "node:assert/strict";
import test from "node:test";
import {
  canTrash,
  copyFlavors,
  forgetFlavor,
  hideFlavor,
  published,
  publishFlavor,
  readEntries,
  readLinks,
  stampRemoved,
} from "../src/square/copy.ts";
import { settleAllergens } from "../src/square/edit.ts";
import { readSnapshot, refresh } from "../src/square/snapshot.ts";
import {
  addMenuPages,
  catalogOf,
  emdashDatabase,
  fakeCatalog,
  json,
  standInFor,
} from "./fake-square.mjs";

const seed = json("seed/square.json");
const access = { appId: "sq0idp-app", appSecret: "secret", refreshToken: "refresh" };
const options = { purge: async () => {} };
const pause = () => new Promise((resolve) => setTimeout(resolve, 3));
const JPEG = { bytes: new ArrayBuffer(8), type: "image/jpeg" };

const withNuts = seed.flavors.find(
  ({ allergens, type }) => allergens.join() === "Nuts" && type === "Ice cream",
);

const plain = seed.flavors.find(({ allergens, type }) => !allergens.length && type === "Ice cream");

/** EmDash's part, as entries.ts asks for it, on the tables themselves. */
function writer(db) {
  let made = 0;
  let clock = 0;
  const now = () => `2027-01-01T00:00:00.${String(++clock).padStart(6, "0")}Z`;
  const cells = (data) => [
    data.name,
    data.type,
    data.description,
    data.allergens && JSON.stringify(data.allergens),
    Number(data.half_gallon),
    data.photo && JSON.stringify(data.photo),
  ];

  const run = (sql, ...values) =>
    db
      .prepare(sql)
      .bind(...values)
      .run();

  const calls = [];

  return {
    calls,
    async create(data) {
      const id = `E${String(++made).padStart(4, "0")}`;
      calls.push(["create", data.name]);

      await run(
        "INSERT INTO ec_flavors (name, type, description, allergens, half_gallon, photo, id, slug, status, created_at, updated_at, version, locale) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, 1, 'en')",
        ...cells(data),
        id,
        id,
        now(),
        now(),
      );

      return id;
    },
    async settle(id, live, on) {
      calls.push(["settle", live.name, on]);

      await run(
        "UPDATE ec_flavors SET name = ?, type = ?, description = ?, allergens = ?, half_gallon = ?, photo = ?, draft_revision_id = NULL, status = ?, updated_at = ? WHERE id = ?",
        ...cells(live),
        on ? "published" : "draft",
        now(),
        id,
      );
    },
    async stage(id, draft) {
      calls.push(["stage", draft.name]);
      const revision = `R${++made}`;

      await run(
        "INSERT INTO revisions (id, collection, entry_id, data, created_at) VALUES (?, 'flavors', ?, ?, ?)",
        revision,
        id,
        JSON.stringify(draft),
        now(),
      );

      await run("UPDATE ec_flavors SET draft_revision_id = ? WHERE id = ?", revision, id);
    },
  };
}

/** A site whose Flavors entries match the stand-in Square. */
async function site() {
  const db = await emdashDatabase();
  await addMenuPages(db);

  await db
    .prepare(
      "CREATE TABLE ec_flavors (id, slug, status, created_at, updated_at, deleted_at, version, locale, live_revision_id, draft_revision_id, name, type, description, allergens, half_gallon, photo)",
    )
    .run();

  const catalog = fakeCatalog(catalogOf(seed));
  const square = standInFor(catalog);
  const entries = writer(db);

  const copy = (most) => copyFlavors(db, entries, most);

  const read = async () => {
    await pause();
    await refresh(db, access, options);

    return copy();
  };

  const entry = async (name) =>
    (await readEntries(db)).find(({ live, draft }) => [live.name, draft.name].includes(name));

  /** What EmDash does when someone presses Publish: the hook, then the draft becomes the entry. */
  const publish = async (id, photo = async () => JPEG) => {
    await pause();

    try {
      await publishFlavor(db, access, id, photo, options);
    } catch (error) {
      await copy();
      throw error;
    }

    const { draft } = (await readEntries(db)).find((one) => one.id === id);
    await entries.settle(id, draft, true);
    await published(db, id);
  };

  const type = async (name, change) => {
    const { id, draft } = await entry(name);
    const next = { ...draft, ...change };
    const allergens = await stampRemoved(db, id, next.allergens);
    await entries.stage(id, allergens ? { ...next, allergens } : next);

    return id;
  };

  await read();
  while (await copy());
  entries.calls.length = 0;

  return { db, catalog, square, entries, copy, read, entry, publish, type };
}

test("the first copy takes a few turns, gives every flavor an entry, and doing it again changes nothing", async () => {
  const { db, entries, copy } = await site();
  const rows = await readEntries(db);
  assert.equal(rows.length, 55);
  assert.ok(rows.every((row) => row.published));

  assert.deepEqual(
    rows.map(({ live }) => live.name).toSorted(),
    seed.flavors.map(({ name }) => name).toSorted(),
  );

  assert.equal((await readLinks(db)).size, 55);
  assert.equal(await copy(), 0);
  assert.deepEqual(entries.calls, []);
});

test("publishing saves the draft in Square; until then Square hears nothing", async () => {
  const { catalog, type, publish, entry, read, entries } = await site();
  const id = await type(plain.name, { description: "Smooth" });
  assert.equal(catalog.writes.length, 0);

  await publish(id);

  assert.equal(
    catalog.flavor(plain.name).custom_attribute_values.flavor_description.string_value,
    "Smooth",
  );

  assert.equal((await entry(plain.name)).live.description, "Smooth");
  entries.calls.length = 0;
  await read();
  assert.deepEqual(entries.calls, [], "Square's answer says the same");
});

test("when Square refuses or is down, the draft stays a draft and the entry is as Square has it", async () => {
  const { catalog, square, type, publish, entry } = await site();
  const id = await type(plain.name, { description: "Smooth" });

  catalog.refuse = "Not today";
  await assert.rejects(publish(id), /Square said: Not today/);
  catalog.refuse = undefined;
  square.down = true;
  await assert.rejects(publish(id), /isn’t answering right now\. Nothing was saved/);

  const { live, draft, published: on } = await entry(plain.name);
  assert.deepEqual([live.description, draft.description, on], ["", "Smooth", true]);

  square.down = false;
  await publish(id);
  assert.equal((await entry(plain.name)).live.description, "Smooth");
});

test("if Square saved it but its answer was lost, the entry finds out by itself", async () => {
  const { square, type, publish, entry, read } = await site();
  const id = await type(plain.name, { description: "Smooth" });

  square.meanwhile = async (path) => {
    if (path !== "/v2/catalog/batch-upsert") return;
    square.meanwhile = undefined;
    square.lose = true;
  };

  await assert.rejects(publish(id), /may or may not have been saved/);
  await read();
  const { live, draft } = await entry(plain.name);
  assert.deepEqual([live.description, draft.description], ["Smooth", "Smooth"]);
});

test("the same flavor changed in both: Square's box wins, the rest of the draft stays, and nothing is written over", async () => {
  const { catalog, type, publish, entry } = await site();
  const id = await type(plain.name, { description: "Ours", half_gallon: true });

  const theirs = catalog.flavor(plain.name);
  const definition = catalog.objects.find(
    (o) => o.custom_attribute_definition_data?.key === "flavor_description",
  );

  catalog.edit(theirs, (o) => {
    o.custom_attribute_values.flavor_description = {
      key: "flavor_description",
      type: "STRING",
      custom_attribute_definition_id: definition.id,
      string_value: "Theirs",
    };
  });

  await assert.rejects(publish(id), /Someone changed this flavor in Square/);
  assert.equal(catalog.writes.length, 0);

  const { live, draft } = await entry(plain.name);
  assert.deepEqual([live.description, draft.description], ["Theirs", "Theirs"]);
  assert.deepEqual([live.half_gallon, draft.half_gallon], [false, true]);

  await publish(id);
  const { custom_attribute_values: values } = catalog.flavor(plain.name);
  assert.equal(values.flavor_description.string_value, "Theirs");
  assert.equal(values.flavor_half_gallon.boolean_value, true);
});

test("a flavor added here is new in Square, and one added there is new here", async () => {
  const { db, catalog, entries, publish, read, entry } = await site();

  const data = {
    name: "Moon Dust",
    type: "Vegan",
    description: "",
    allergens: { contains: ["Soy"] },
    half_gallon: false,
    photo: null,
  };

  const id = await entries.create(data);
  await read();
  assert.equal((await readLinks(db)).has(id), false, "still only a draft");
  await publish(id);
  assert.ok(catalog.flavor("Moon Dust (Vegan)"));
  await read();
  assert.equal((await readEntries(db)).filter(({ live }) => live.name === "Moon Dust").length, 1);

  // A second with the same name is refused.
  const again = await entries.create(data);
  await assert.rejects(publish(again), /Square already has Moon Dust \(Vegan\)/);

  catalog.edit(catalog.list(), (list) => {
    list.modifier_list_data.modifiers.push({
      ...structuredClone(catalog.flavor(plain.name)),
      id: "THEIRS",
      modifier_data: { ...catalog.flavor(plain.name).modifier_data, name: "Made There" },
    });
  });

  await read();
  assert.equal((await entry("Made There")).published, true);
});

test("a duplicate is a new flavor, not a second hand on the first one", async () => {
  const { db, entries, publish, entry } = await site();
  const id = await entries.create((await entry(plain.name)).live);
  await assert.rejects(publish(id), /Square already has/);
  assert.equal((await readLinks(db)).get(id)?.square, undefined);
});

test("Unpublish is Square's hidden online, both ways, and Publish undoes it", async () => {
  const { db, catalog, entries, entry, read, publish } = await site();
  const { id } = await entry(plain.name);
  await hideFlavor(db, access, id, options);
  await entries.settle(id, (await entry(plain.name)).live, false);
  await published(db, id);
  assert.equal(catalog.flavor(plain.name).modifier_data.hidden_online, true);
  assert.equal(await canTrash(db, id), false);

  await publish(id);
  assert.equal(catalog.flavor(plain.name).modifier_data.hidden_online, false);

  catalog.edit(catalog.flavor(plain.name), (o) => (o.modifier_data.hidden_online = true));
  await read();
  assert.equal((await entry(plain.name)).published, false);
});

test("deleted in Square: a draft here, which Publish puts back with its changes", async () => {
  const { db, catalog, entry, read, type, publish } = await site();
  const { id } = await entry(withNuts.name);
  catalog.edit(catalog.flavor(withNuts.name), (o) => (o.is_deleted = true));
  await read();
  assert.equal((await entry(withNuts.name)).published, false);
  assert.equal(await canTrash(db, id), true);

  await type(withNuts.name, { description: "Back again" });
  await publish(id);
  const back = catalog.list().modifier_list_data.modifiers.filter((m) => !m.is_deleted);
  const again = back.find((m) => m.modifier_data.name === withNuts.name);
  assert.equal(again.custom_attribute_values.flavor_description.string_value, "Back again");

  assert.deepEqual(again.custom_attribute_values.flavor_allergens.selection_uid_values, [
    "flavor_allergens:Nuts",
  ]);

  assert.deepEqual((await readSnapshot(db)).deleted, []);
  await read();
  assert.equal((await readLinks(db)).get(id).square, again.id);
});

test("deleted in Square and moved to Trash here: gone for good", async () => {
  const { db, catalog, entry, read } = await site();
  const { id } = await entry(plain.name);
  catalog.edit(catalog.flavor(plain.name), (o) => (o.is_deleted = true));
  await read();
  assert.equal((await readSnapshot(db)).deleted.length, 1);
  await db.prepare("UPDATE ec_flavors SET deleted_at = 'now' WHERE id = ?").bind(id).run();
  await forgetFlavor(db, async () => access, id, options);
  assert.deepEqual((await readSnapshot(db)).deleted, []);
  assert.equal((await readLinks(db)).has(id), false);
  await read();
  assert.equal(await entry(plain.name), undefined);
});

test("an allergen that goes missing in Square stays here until someone settles it", async () => {
  const { db, catalog, entry, read, copy, type, publish } = await site();
  const { id } = await entry(withNuts.name);

  const clear = () =>
    catalog.edit(
      catalog.flavor(withNuts.name),
      (o) => delete o.custom_attribute_values.flavor_allergens,
    );

  clear();
  await read();
  assert.deepEqual((await entry(withNuts.name)).live.allergens.contains, ["Nuts"]);

  // Publishing anything else puts it back too, as it's ticked.
  await type(withNuts.name, { description: "Crunchy" });
  await publish(id);
  assert.ok(catalog.flavor(withNuts.name).custom_attribute_values.flavor_allergens);

  clear();
  await read();
  await pause();
  const { square } = (await readLinks(db)).get(id);
  await settleAllergens(db, access, [{ id: square, allergens: ["Nuts"] }], false, options);
  await copy();
  assert.deepEqual((await entry(withNuts.name)).live.allergens.contains, []);
});

test("an allergen only comes off by hand, never by bringing back an old version", async () => {
  const { catalog, entries, entry, type, publish, read } = await site();
  const { id, draft } = await entry(withNuts.name);

  // An old version, from before it was listed.
  await entries.stage(id, { ...draft, allergens: { contains: [] } });
  await assert.rejects(publish(id), /doesn’t list nuts, which the flavor contains now/);
  await entries.stage(id, { ...draft, allergens: null });
  await assert.rejects(publish(id), /allergens didn’t come through/);
  assert.equal(catalog.writes.length, 0);

  // By hand, and still so after something else about it changes in Square.
  await type(withNuts.name, { allergens: { contains: [], removed: ["Nuts"] } });
  catalog.edit(
    catalog.flavor(withNuts.name),
    (o) => (o.custom_attribute_values.flavor_half_gallon.boolean_value = true),
  );
  await read();
  const unticked = (await entry(withNuts.name)).draft;
  assert.equal(unticked.half_gallon, true);
  await publish(id);
  assert.equal(
    catalog.flavor(withNuts.name).custom_attribute_values.flavor_allergens,
    undefined,
  );

  // Listed again, then the version from when it was unticked is brought back.
  await type(withNuts.name, { allergens: { contains: ["Nuts"], removed: [] } });
  await publish(id);
  await entries.stage(id, unticked);
  await assert.rejects(publish(id), /doesn’t list nuts/);
});

test("photos: a new one goes to Square once, and a photo changed there shows here", async () => {
  const { db, catalog, type, publish, entry, read } = await site();
  const photo = { id: "M1", provider: "local" };
  const id = await type(plain.name, { photo });
  const asked = [];

  await publish(id, async (one) => {
    asked.push(one.id);

    return JPEG;
  });

  const { image_id: image } = catalog.flavor(plain.name).modifier_data;
  assert.ok(image);
  assert.equal((await readLinks(db)).get(id).photo, image);
  await read();
  assert.deepEqual((await entry(plain.name)).live.photo, photo);

  await type(plain.name, { description: "Same photo" });
  await publish(id, async () => assert.fail("it's in Square already"));
  assert.deepEqual(asked, ["M1"]);

  catalog.objects.push({
    type: "IMAGE",
    id: "OTHER",
    version: 1,
    image_data: { url: "https://square.test/other.jpg" },
  });

  catalog.edit(catalog.flavor(plain.name), (o) => (o.modifier_data.image_id = "OTHER"));
  await read();
  assert.equal((await entry(plain.name)).live.photo.src, "https://square.test/other.jpg");

  await type(plain.name, { photo: null });
  await publish(id);
  assert.equal(catalog.flavor(plain.name).modifier_data.image_id, undefined);
});

test("a reading of Square in the middle of a publish leaves that entry alone", async () => {
  const { db, square, entries, copy, type, publish, entry } = await site();
  const id = await type(plain.name, { description: "Smooth" });

  square.meanwhile = async (path) => {
    if (path !== "/v2/catalog/search") return;
    square.meanwhile = undefined;
    entries.calls.length = 0;
    await copy();
    assert.deepEqual(entries.calls, []);
  };

  await publish(id);
  assert.equal((await entry(plain.name)).live.description, "Smooth");
  assert.equal((await readLinks(db)).get(id).busy, undefined);
});
