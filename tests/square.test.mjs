// Square end to end, against a stand-in for its API and EmDash's own tables.
import assert from "node:assert/strict";
import test from "node:test";
import { approvalAddress, connect, isFromSquare } from "../src/square/api.ts";
import { saveFlavor, settleAllergens, settleDeleted } from "../src/square/edit.ts";
import { onlyFlavors } from "../src/square/flavors.ts";
import {
  allItems,
  buildMenus,
  changedSince,
  menuOf,
  partsOf,
  rowsOf,
  sectionsOf,
  siteWords,
} from "../src/square/menus.ts";
import { readSnapshot, refresh } from "../src/square/snapshot.ts";
import {
  catalogOf,
  addMenuPages,
  emdashDatabase,
  fakeCatalog,
  json,
  standInFor,
} from "./fake-square.mjs";

const seed = json("seed/square.json");
const app = { appId: "sq0idp-app", appSecret: "secret" };
const access = { ...app, refreshToken: "refresh" };

const details = ({ name, type, description, allergens, halfGallon, hidden }) => ({
  name,
  type,
  description,
  allergens,
  halfGallon,
  hidden,
});

const pause = () => new Promise((resolve) => setTimeout(resolve, 3));

/** A new site connected to the stand-in Square, and read once. */
async function site() {
  const db = await emdashDatabase();
  await addMenuPages(db);
  const catalog = fakeCatalog(catalogOf(seed));
  const square = standInFor(catalog);
  const purged = [];

  const options = {
    purge: async () => {
      purged.push(1);
    },
  };

  const read = async (more) => {
    await pause();

    return refresh(db, access, { ...options, ...more });
  };

  const save = async (edit) => {
    await pause();

    return saveFlavor(db, access, edit, options);
  };

  const settle = async (...args) => {
    await pause();

    return settleAllergens(db, access, ...args, options);
  };

  const settleGone = async (...args) => {
    await pause();

    return settleDeleted(db, access, ...args, options);
  };

  await read();

  return {
    db,
    catalog,
    square,
    purged,
    read,
    save,
    settle,
    settleGone,
    find: (name, { flavors }) => flavors.find((f) => f.name === name),
  };
}

const known = seed.flavors.find(
  ({ allergens, type }) => allergens.length === 1 && type === "Ice cream",
);

const plain = seed.flavors.find(({ allergens, type }) => !allergens.length && type === "Ice cream");

test("before Square is connected, the site shows what it was built with", async () => {
  const { read, ...snapshot } = await readSnapshot(await emdashDatabase());
  assert.equal(read, false);
  assert.deepEqual(snapshot, seed);
});

test("reading Square gives the same menus and flavors as the ones in the seed", async () => {
  const { db } = await site();
  const now = await readSnapshot(db);
  assert.equal(now.read, true);
  assert.deepEqual(now.errors, []);
  assert.deepEqual(now.menus, seed.menus);
  assert.deepEqual(now.flavors.map(details), seed.flavors.map(details));
});

test("a change in Square reaches the site and clears its cached pages; no change clears nothing", async () => {
  const { catalog, purged, read } = await site();
  purged.length = 0;
  await read();
  assert.equal(purged.length, 0);
  const item = catalog.objects.find((o) => o.type === "ITEM" && o.item_data.categories.length);

  catalog.edit(item, (o) => {
    o.item_data.name = "Renamed Thing";
  });

  const next = await read();
  assert.match(JSON.stringify(next.menus), /Renamed Thing/);
  assert.equal(purged.length, 1);
});

test("when Square is down, or half an answer comes back, the last good menu and flavors stay", async () => {
  const { catalog, square, read } = await site();
  square.down = true;
  const down = await read();
  assert.ok(down.errors.length);
  assert.deepEqual(down.menus, seed.menus);
  square.down = false;

  const food = catalog.objects.filter(
    (o) => o.type === "CATEGORY" && o.category_data.name === "Food & drinks",
  );

  food.forEach((o) => {
    o.is_deleted = true;
  });

  catalog.edit(catalog.list(), (l) => {
    l.modifier_list_data.modifiers.pop();
  });

  const half = await read();
  assert.match(half.errors.join(), /“Food & drinks” is missing or empty/);
  assert.deepEqual(half.menus, seed.menus, "no page goes empty");

  assert.equal(
    half.flavors.length,
    seed.flavors.length - 1,
    "the flavors, which were fine, still moved on",
  );

  food.forEach((o) => {
    o.is_deleted = false;
  });

  catalog.edit(catalog.list(), (l) => {
    l.modifier_list_data.name = "Flavours";
  });

  assert.deepEqual((await read()).errors, [], "a renamed list is still known by its ID");
});

test("an older reading never replaces a newer one", async () => {
  const { db, catalog, square, read } = await site();
  const item = catalog.objects.find((o) => o.type === "ITEM" && o.item_data.categories.length);
  let newer;

  // While the first reading waits for its flavors, Square changes and a second one starts and finishes.
  square.meanwhile = async (path) => {
    if (path !== "/v2/catalog/batch-retrieve" || newer) return;

    newer = "under way";
    await pause();

    catalog.edit(item, (o) => {
      o.item_data.name = "Newest Name";
    });

    newer = await refresh(db, access, { purge: async () => {} });
  };

  await read();
  const now = await readSnapshot(db);
  assert.equal(now.at, newer.at);
  assert.match(JSON.stringify(now.menus), /Newest Name/);
});

test("saving a flavor changes only that flavor, and everything else on it goes back as it was", async () => {
  const { db, catalog, save, find } = await site();
  const first = seed.flavors[0];
  const before = structuredClone(catalog.objects);

  const next = await save({
    id: first.id,
    was: details(first),
    flavor: { ...details(first), description: "New words.", halfGallon: !first.halfGallon },
  });

  assert.equal(find(first.name, next).description, "New words.");

  assert.deepEqual(
    catalog.find(first.id).modifier_data.price_money,
    { amount: 75, currency: "USD" },
    "a price someone set stays",
  );

  const rest = (objects) =>
    objects.map((o) =>
      o.type === "MODIFIER_LIST" && o.modifier_list_data.name === "Flavors"
        ? {
            ...o,
            version: 0,
            modifier_list_data: {
              ...o.modifier_list_data,
              modifiers: o.modifier_list_data.modifiers.filter(({ id }) => id !== first.id),
            },
          }
        : o,
    );

  assert.deepEqual(rest(catalog.objects), rest(before));
  assert.equal((await readSnapshot(db)).flavors.length, seed.flavors.length);
});

test("a new flavor joins the one list there is, with a new allergen as a new choice", async () => {
  const { catalog, save, find } = await site();

  const next = await save({
    flavor: {
      name: "Test Flavor",
      type: "Vegan",
      description: "",
      allergens: ["Eggs", "Nuts"],
      halfGallon: false,
      hidden: true,
    },
  });

  const made = find("Test Flavor", next);
  assert.deepEqual([made.type, made.allergens, made.hidden], ["Vegan", ["Eggs", "Nuts"], true]);
  assert.ok(catalog.flavor("Test Flavor (Vegan)"));

  assert.equal(
    catalog.objects.filter(
      (o) => o.type === "MODIFIER_LIST" && o.modifier_list_data.name === "Flavors",
    ).length,
    1,
  );

  await assert.rejects(save({ flavor: { ...details(made) } }), /already has Test Flavor \(Vegan\)/);
});

test("a photo goes to Square and comes off again", async () => {
  const { catalog, save, find } = await site();
  const photo = { type: "image/jpeg", bytes: new Uint8Array([1, 2, 3]).buffer };
  const added = find(plain.name, await save({ id: plain.id, flavor: details(plain), photo }));
  assert.ok(added.photo?.id && catalog.images.includes(added.photo.id));

  const kept = find(
    plain.name,
    await save({ id: plain.id, flavor: { ...details(plain), halfGallon: true } }),
  );

  assert.equal(kept.photo?.id, added.photo.id, "other changes leave it");

  assert.equal(
    find(plain.name, await save({ id: plain.id, flavor: details(plain), photo: null })).photo,
    undefined,
  );
});

test("a change made in Square while the form was open isn’t written over", async () => {
  const { catalog, save } = await site();

  catalog.edit(catalog.find(plain.id), (m) => {
    m.modifier_data.name = "Something Else";
  });

  await assert.rejects(
    save({ id: plain.id, was: details(plain), flavor: { ...details(plain), description: "x" } }),
    /while you had it open/,
  );

  assert.equal(catalog.writes.length, 0);
});

test("straight apostrophes in Square aren’t mistaken for a change", async () => {
  const { catalog, read, save, find } = await site();

  catalog.edit(catalog.find(plain.id), (m) => {
    m.modifier_data.name = "Hayward's Best";
  });

  const was = find("Hayward's Best", await read());

  const next = await save({
    id: plain.id,
    was: { ...details(was), name: "Hayward’s Best" },
    flavor: { ...details(was), name: "Hayward’s Best", halfGallon: true },
  });

  assert.ok(find("Hayward’s Best", next));
});

test("an allergen that goes missing in Square stays on the site and is flagged until someone settles it", async () => {
  const { catalog, read, settle, find } = await site();

  const strip = () =>
    catalog.edit(catalog.find(known.id), (m) => {
      delete m.custom_attribute_values.flavor_allergens;
    });

  strip();
  const missing = find(known.name, await read());
  assert.deepEqual([missing.allergens, missing.lost], [known.allergens, known.allergens]);
  assert.deepEqual(find(known.name, await read()).lost, known.allergens, "and stays flagged");

  const back = find(known.name, await settle([{ id: known.id, allergens: known.allergens }], true));
  assert.deepEqual([back.allergens, back.lost], [known.allergens, undefined]);
  assert.ok(catalog.find(known.id).custom_attribute_values.flavor_allergens);

  strip();
  await read();

  const gone = find(
    known.name,
    await settle([{ id: known.id, allergens: known.allergens }], false),
  );

  assert.deepEqual([gone.allergens, gone.lost], [[], undefined]);
  assert.equal(find(known.name, await read()).lost, undefined, "settled for good");
});

test("a flavor deleted and made again in Square still has its allergens", async () => {
  const { catalog, read, find } = await site();

  catalog.edit(catalog.list(), (list) => {
    const { modifiers } = list.modifier_list_data;
    const at = modifiers.findIndex(({ id }) => id === known.id);

    modifiers[at] = {
      type: "MODIFIER",
      id: "AGAIN",
      version: 2,
      modifier_data: { name: known.name, modifier_list_id: list.id },
    };
  });

  const again = find(known.name, await read());
  assert.deepEqual([again.id, again.lost], ["AGAIN", known.allergens]);
});

test("settling one missing allergen never settles another that nobody was shown", async () => {
  const { catalog, read, save, settle, find } = await site();
  const both = [known.allergens[0], "Sesame"];

  await save({
    id: known.id,
    was: details(known),
    seen: known.allergens,
    flavor: { ...details(known), allergens: both },
  });

  catalog.edit(catalog.find(known.id), (m) => {
    delete m.custom_attribute_values.flavor_allergens;
  });

  await read();

  assert.deepEqual(
    find(known.name, await settle([{ id: known.id, allergens: [both[0]] }], false)).lost,
    ["Sesame"],
  );
});

test("a flavor deleted in Square leaves the site but can be put back just as it was", async () => {
  const { catalog, read, settleGone, find } = await site();

  const remove = () =>
    catalog.edit(catalog.list(), (list) => {
      list.modifier_list_data.modifiers = list.modifier_list_data.modifiers.filter(
        (m) => m.modifier_data.name !== known.name,
      );
    });

  remove();
  await read();
  const without = await read();
  assert.equal(find(known.name, without), undefined);
  assert.deepEqual(without.deleted.map(details), [details(known)], "kept through later readings");

  const back = await settleGone(known.id, true);
  assert.deepEqual(details(find(known.name, back)), details(known));
  assert.deepEqual(back.deleted, []);

  remove();

  const {
    deleted: [again],
  } = await read();

  assert.deepEqual((await settleGone(again.id, false)).deleted, []);
  assert.deepEqual((await read()).deleted, [], "let go for good");
});

test("when Square is down, a save says nothing was saved", async () => {
  const { square, save } = await site();
  square.down = true;

  await assert.rejects(
    save({ id: plain.id, was: details(plain), flavor: { ...details(plain), name: "New" } }),
    /isn’t answering.*Nothing was saved/,
  );
});

test("taking an allergen off in the form is deliberate, so it isn’t flagged", async () => {
  const { read, save, find } = await site();

  await save({
    id: known.id,
    was: details(known),
    seen: known.allergens,
    flavor: { ...details(known), allergens: [] },
  });

  assert.equal(find(known.name, await read()).lost, undefined);
});

test("the gate stops anything but a flavor’s own details, and never lets a price through", () => {
  const objects = catalogOf(seed);

  const held = {
    list: objects.find((o) => o.id === seed.place.list),
    definitions: objects.filter((o) => seed.place.definitions.includes(o.id)),
  };

  const flavor = held.list.modifier_list_data.modifiers[0];
  const change = (data) => ({ ...flavor, modifier_data: { ...flavor.modifier_data, ...data } });
  onlyFlavors([change({ name: "Fine" })], held);
  onlyFlavors([change({ hidden_online: true })], held);
  const { price_money: _, ...unpriced } = flavor.modifier_data;

  for (const [object, why] of [
    [change({ price_money: { amount: 1, currency: "USD" } }), /only a flavor’s name/],
    [{ ...flavor, modifier_data: unpriced }, /only a flavor’s name/],
    [change({ image_id: "THEIRS" }), /site’s photos/],
    [{ ...flavor, is_deleted: true }, /only a flavor’s name/],
    [
      { type: "MODIFIER", id: "#new", modifier_data: { name: "x", modifier_list_id: "TOPPINGS" } },
      /isn’t in the Flavors list/,
    ],
    [
      {
        type: "MODIFIER",
        id: "#new",
        modifier_data: { name: "x", modifier_list_id: held.list.id, price_money: { amount: 1 } },
      },
      /can only have/,
    ],
    [objects.find((o) => o.type === "ITEM"), /only flavors/],
    [held.list, /only flavors/],
    [
      {
        ...held.definitions[0],
        custom_attribute_definition_data: {
          ...held.definitions[0].custom_attribute_definition_data,
          selection_config: { allowed_selections: [] },
        },
      },
      /choice would be lost/,
    ],
  ])
    assert.throws(() => onlyFlavors([object], held), why);
});

test("reading never asks for permission to write", async () => {
  const { square, read, save } = await site();
  await read();
  assert.ok(square.asked.every(({ scopes }) => !scopes?.includes("ITEMS_WRITE")));
  await save({ id: plain.id, flavor: { ...details(plain), halfGallon: !plain.halfGallon } });
});

test("the website’s menus are found by their layout, and pages and periods pick from them", () => {
  const objects = catalogOf(seed);

  const register = (id, name, parent) => ({
    type: "CATEGORY",
    id,
    category_data: {
      name,
      category_type: "MENU_CATEGORY",
      parent_category: parent ? { id: parent } : {},
    },
  });

  // The register's own menu: items right under its parts, no headings.
  objects.push(register("REGISTER", "Summer Season"), register("KITCHEN", "Kitchen", "REGISTER"));
  objects.find((o) => o.type === "ITEM").item_data.categories.push({ id: "KITCHEN" });
  const { menus, missing, notes } = buildMenus(objects, seed.choices.parts);
  assert.deepEqual(menus, seed.menus);
  assert.deepEqual([missing, notes], [[], []]);
  assert.deepEqual(partsOf(menus), seed.choices.parts);

  const summer = menus.find(({ name }) => name === "Website Summer");
  assert.equal(menuOf(menus, { id: summer.id, name: "Renamed since" }), summer);
  assert.equal(menuOf(menus, { id: "MADE AGAIN", name: "website summer" }), summer);
  const trees = seed.choices.parts.find(({ name }) => name === "Trees & wreaths");
  assert.ok(sectionsOf(menus, summer, trees).length, "from the winter menu");
  assert.deepEqual(sectionsOf(menus, summer, undefined), []);
});

test("a part of the menu taken away on purpose can be accepted, and a renamed one is still known", async () => {
  const { db, catalog, read } = await site();
  const [winter, summer] = seed.choices.parts.find(({ name }) => name === "Food & drinks").ids;

  catalog.edit(
    catalog.objects.find(({ id }) => id === winter),
    (o) => {
      o.category_data.name = "Hot food";
    },
  );

  assert.deepEqual((await read()).errors, []);
  catalog.objects.find(({ id }) => id === summer).is_deleted = true;
  const kept = await read();
  assert.equal(kept.errors.length, 1);
  const now = kept.choices.parts.find(({ ids }) => ids.includes(winter));
  assert.deepEqual([now.name, now.ids], ["Hot food", [winter]]);

  await db
    .prepare("UPDATE ec_site_pages SET square_part = ? WHERE square_part LIKE '%Food & drinks%'")
    .bind(JSON.stringify({ name: now.name, ids: now.ids }))
    .run();

  const accepted = await read();
  assert.deepEqual(accepted.errors, []);
  assert.equal(accepted.menus.find(({ name }) => name === "Website Summer").parts.length, 2);
});

test("connecting refuses wider access than it needs, and accounts that aren’t Hayward’s", async () => {
  const { catalog, square } = await site();
  assert.equal((await connect(app, "code")).refreshToken, "refresh");
  square.scopes = ["ITEMS_READ", "ITEMS_WRITE", "PAYMENTS_WRITE"];
  await assert.rejects(connect(app, "code"), /isn’t just for reading and editing items/);
  square.scopes = ["ITEMS_READ", "ITEMS_WRITE"];
  catalog.objects = [];
  await assert.rejects(connect(app, "code"), /no menu for the website/);
  assert.match(approvalAddress(app.appId, "s"), /scope=ITEMS_READ\+ITEMS_WRITE/);
});

test("only Square’s signature gets past the webhook", async () => {
  const [key, address, body] = ["key", "https://x.test/api/square-webhook", "{}"];

  const secret = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const signature = btoa(
    String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.sign("HMAC", secret, new TextEncoder().encode(address + body)),
      ),
    ),
  );

  assert.equal(await isFromSquare(key, address, body, signature), true);
  assert.equal(await isFromSquare(key, address, '{"a":1}', signature), false);
  assert.equal(await isFromSquare(key, address, body, "not base64!"), false);
  assert.equal(await isFromSquare(key, address, body, null), false);
});

test("the site’s own wording replaces the items it was written for, once, in Square’s place", () => {
  const items = [
    ["a", "Hot Fudge Sundae"],
    ["b", "Small BLT & Chips"],
    ["c", "Large BLT & Chips"],
  ].map(([id, name]) => ({ id, name, options: [] }));

  const own = { name: "BLT", items: [items[1], items[2]] };

  assert.deepEqual(
    rowsOf(items, [own], (w) => w.items),
    [items[0], own],
  );

  assert.deepEqual(siteWords({ name: "Hot Fudge Sundae", options: ["Small", "Medium", "Large"] }), {
    name: "Hot fudge sundae",
    options: "Small, medium or large",
  });

  assert.equal(siteWords(items[1]).name, "Small BLT and chips");
});

test("staff are told when Square changes an item the site words itself", () => {
  const { menus } = buildMenus(catalogOf(seed));
  const items = allItems(menus);
  const [item] = sectionsOf(menus, menus[1], { name: "Food & drinks", ids: [] })[0].items;
  assert.deepEqual(changedSince([item, { ...item, name: item.name.toUpperCase() }], items), []);
  assert.deepEqual(changedSince([{ ...item, name: "What it was called" }], items), [item]);
  assert.deepEqual(changedSince([{ ...item, options: ["One", "Two", "Three"] }], items), [item]);
});
