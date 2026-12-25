import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runMigrations } from "emdash/db";
import { createDialect } from "emdash/db/sqlite";
import { Kysely } from "kysely";

export const json = (path) =>
  JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

/** EmDash's own tables, made by its own migrations, with D1's way of asking. `kysely` is what EmDash asks with. `start` is SQL to begin from. */
export async function emdashDatabase(start = "") {
  const file = join(mkdtempSync(join(tmpdir(), "haywards-")), "test.db");
  const sqlite = new DatabaseSync(file);
  if (start) sqlite.exec(`BEGIN; ${start} COMMIT;`);
  const kysely = new Kysely({ dialect: createDialect({ url: `file:${file}` }) });
  await runMigrations(kysely);

  const prepare = (sql, params = []) => ({
    bind: (...values) => prepare(sql, values),
    first: async (column) => {
      const row = sqlite.prepare(sql).get(...params) ?? null;

      return column ? (row?.[column] ?? null) : row;
    },
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }),
  });

  return {
    kysely,
    prepare,
    batch: (statements) => Promise.all(statements.map((statement) => statement.run())),
    rows: (sql) =>
      sqlite
        .prepare(sql)
        .all()
        .map((row) => ({ ...row })),
  };
}

const DETAILS = {
  flavor_allergens: ["SELECTION", ["Gluten", "Nuts"]],
  flavor_type: ["SELECTION", ["Frozen yogurt", "Ice cream", "No sugar added", "Sherbet", "Vegan"]],
  flavor_half_gallon: ["BOOLEAN"],
  flavor_description: ["STRING"],
};

/** The one content table the Square code reads: which parts of its menus the seed's pages show. */
export async function addMenuPages(db) {
  await db.prepare("CREATE TABLE ec_site_pages (status, deleted_at, square_part)").run();

  for (const { status, data } of json("seed/seed.json").content.site_pages)
    await db
      .prepare("INSERT INTO ec_site_pages (status, square_part) VALUES (?, ?)")
      .bind(status, data.square_part ? JSON.stringify(data.square_part) : null)
      .run();
}

const itemOf = (id, name, options) => ({
  type: "ITEM",
  id,
  version: 1,
  item_data: {
    name,
    categories: [],
    variations: (options.length ? options : ["Regular"]).map((option, ordinal) => ({
      item_variation_data: {
        name: option,
        ordinal,
        price_money: { amount: 100, currency: "USD" },
      },
    })),
  },
});

/** Square's catalog as it would have to be for the site to read this snapshot from it. */
export function catalogOf({ menus, flavors, place }, appId = "sq0idp-app") {
  const items = new Map();
  const categories = [];

  const category = (id, name, parent, ordinal) =>
    categories.push({
      type: "CATEGORY",
      id,
      version: 1,
      category_data: {
        name,
        category_type: "MENU_CATEGORY",
        parent_category: { ...(parent ? { id: parent } : {}), ordinal },
      },
    });

  menus.forEach((menu, i) => {
    category(menu.id, menu.name, undefined, i);

    menu.parts.forEach((part, j) => {
      category(part.id, part.name, menu.id, j);

      part.sections.forEach((section, k) => {
        category(section.id, section.name, part.id, k);

        section.items.forEach(({ id, name, options }, ordinal) => {
          if (!items.has(id)) items.set(id, itemOf(id, name, options));
          items.get(id).item_data.categories.push({ id: section.id, ordinal });
        });
      });
    });
  });

  const definitions = Object.entries(DETAILS).map(([key, [type, choices]], i) => ({
    type: "CUSTOM_ATTRIBUTE_DEFINITION",
    id: place.definitions[i] ?? `DEF${i}`,
    version: 1,
    custom_attribute_definition_data: {
      key,
      type,
      name: key,
      source_application: { application_id: appId },
      allowed_object_types: ["MODIFIER"],
      ...(choices
        ? {
            selection_config: {
              max_allowed_selections: 100,
              allowed_selections: choices.map((name) => ({ uid: `${key}:${name}`, name })),
            },
          }
        : {}),
    },
  }));

  const value = (key, held) => ({
    [key]: {
      key,
      type: DETAILS[key][0],
      custom_attribute_definition_id: definitions.find(
        (d) => d.custom_attribute_definition_data.key === key,
      ).id,
      ...held,
    },
  });

  const modifiers = flavors.map((flavor, ordinal) => ({
    type: "MODIFIER",
    id: flavor.id,
    version: 1,
    modifier_data: {
      name: flavor.type === "Ice cream" ? flavor.name : `${flavor.name} (${flavor.type})`,
      ordinal,
      modifier_list_id: place.list,
      ...(ordinal ? {} : { price_money: { amount: 75, currency: "USD" } }),
    },
    custom_attribute_values: {
      ...value("flavor_type", { selection_uid_values: [`flavor_type:${flavor.type}`] }),
      ...value("flavor_half_gallon", { boolean_value: flavor.halfGallon }),
      ...(flavor.allergens.length
        ? value("flavor_allergens", {
            selection_uid_values: flavor.allergens.map((name) => `flavor_allergens:${name}`),
          })
        : {}),
      ...(flavor.description
        ? value("flavor_description", { string_value: flavor.description })
        : {}),
    },
  }));

  return [
    ...categories,
    ...items.values(),
    ...definitions,
    {
      type: "MODIFIER_LIST",
      id: place.list,
      version: 1,
      modifier_list_data: { name: "Flavors", modifiers },
    },
    ...others,
  ];
}

/** Sends every request for Square to the stand-in instead. `asked` lists them; `down` makes Square answer 503. */
export function standInFor(catalog) {
  const square = { asked: [], down: false, scopes: ["ITEMS_READ", "ITEMS_WRITE"] };

  globalThis.fetch = async (address, { body }) => {
    const { hostname, pathname } = new URL(address);
    if (hostname !== "connect.squareup.com") throw new Error(`Unexpected request to ${hostname}`);

    const sent = typeof body === "string" ? JSON.parse(body) : body;
    square.asked.push({ path: pathname, scopes: sent.scopes });
    await square.meanwhile?.(pathname, sent);
    if (square.down)
      return Response.json({ errors: [{ code: "SERVICE_UNAVAILABLE" }] }, { status: 503 });
    if (pathname === "/oauth2/token")
      return Response.json({
        access_token: "access",
        refresh_token: "refresh",
        expires_at: new Date(Date.now() + 864e5).toISOString(),
      });
    if (pathname === "/oauth2/token/status") return Response.json({ scopes: square.scopes });

    const { status, body: answer } = catalog.answer(pathname, sent);

    return Response.json(answer, { status });
  };

  return square;
}

/**
 * Square's catalog, standing in: objects are replaced whole, a stale
 * version is refused, a batch is all or nothing, Square hands out the IDs, and sold out is Square's.
 */
export function fakeCatalog(objects = [], appId = "sq0idp-app") {
  let clock = 1000;
  let made = 0;

  const catalog = {
    objects: structuredClone(objects),
    writes: [],
    images: ["THEIRS"],
    refuse: undefined,
  };

  const find = (id) =>
    catalog.objects
      .flatMap((o) => [o, ...(o.modifier_list_data?.modifiers ?? [])])
      .find((o) => o.id === id && !o.is_deleted);

  const error = (status, code, detail) => ({
    status,
    body: { errors: [{ category: "INVALID_REQUEST_ERROR", code, detail }] },
  });

  function upsert({ batches, idempotency_key }) {
    if (!idempotency_key) return error(400, "MISSING_REQUIRED_PARAMETER", "idempotency_key");

    const incoming = batches.flatMap((batch) => batch.objects);
    catalog.writes.push(structuredClone(incoming));
    if (catalog.refuse) return error(400, "INVALID_VALUE", catalog.refuse);

    const before = structuredClone(catalog.objects);
    const ids = [];

    const undo = (...problem) => {
      catalog.objects = before;

      return error(...problem);
    };

    const save = (object) => {
      const next = structuredClone(object);
      const old = object.id.startsWith("#") ? undefined : find(object.id);
      if (!object.id.startsWith("#") && !old) throw ["404", "NOT_FOUND", object.id];
      if (old && old.version !== object.version)
        throw [409, "VERSION_MISMATCH", "Object version does not match latest database version."];

      if (!old) {
        next.id = `SQ${++made}`;
        ids.push({ client_object_id: object.id, object_id: next.id });
      }

      next.version = clock;

      for (const place of next.modifier_data?.location_overrides ?? [])
        place.sold_out =
          old?.modifier_data.location_overrides?.find((o) => o.location_id === place.location_id)
            ?.sold_out ?? false;

      for (const [key, value] of Object.entries(next.custom_attribute_values ?? {})) {
        const definition = catalog.objects.find(
          (o) => o.id === value.custom_attribute_definition_id,
        )?.custom_attribute_definition_data;

        if (definition?.key !== key || value.key !== key)
          throw [400, "INVALID_VALUE", `No definition for ${key}`];
        if (
          value.selection_uid_values?.some(
            (uid) => !definition.selection_config.allowed_selections.some((s) => s.uid === uid),
          )
        )
          throw [400, "INVALID_VALUE", "Unknown selection"];
        if ([...(value.string_value ?? "")].length > 255)
          throw [400, "VALUE_TOO_LONG", "string_value"];
      }

      if (next.type === "CUSTOM_ATTRIBUTE_DEFINITION") {
        next.custom_attribute_definition_data.source_application ??= { application_id: appId };

        for (const choice of next.custom_attribute_definition_data.selection_config
          ?.allowed_selections ?? [])
          choice.uid ??= `UID${++made}`;
      }

      if (next.modifier_data?.image_id && !catalog.images.includes(next.modifier_data.image_id))
        throw [400, "INVALID_VALUE", "No such image"];

      if (next.type === "MODIFIER_LIST")
        next.modifier_list_data.modifiers = next.modifier_list_data.modifiers.map((m) => {
          const child = save(m);
          child.modifier_data.modifier_list_id = next.id;

          return child;
        });

      return next;
    };

    clock++;

    try {
      const saved = incoming.map((object) => {
        const next = save(object);

        if (next.type === "MODIFIER") {
          const { modifiers } = find(next.modifier_data.modifier_list_id).modifier_list_data;
          const at = modifiers.findIndex((m) => m.id === next.id);
          if (at < 0) modifiers.push(next);
          else modifiers[at] = next;
        } else {
          const at = catalog.objects.findIndex((o) => o.id === next.id);
          if (at < 0) catalog.objects.push(next);
          else catalog.objects[at] = next;
        }

        return next;
      });

      return { status: 200, body: { objects: structuredClone(saved), id_mappings: ids } };
    } catch (problem) {
      if (!Array.isArray(problem)) throw problem;

      return undo(...problem);
    }
  }

  return Object.assign(catalog, {
    find,
    list: () =>
      catalog.objects.find(
        (o) =>
          o.type === "MODIFIER_LIST" && o.modifier_list_data.name === "Flavors" && !o.is_deleted,
      ),
    flavor: (name) =>
      catalog.list()?.modifier_list_data.modifiers.find((m) => m.modifier_data.name === name),
    /** Someone in the Dashboard. */
    edit(object, change) {
      change(object);
      object.version = ++clock;
    },
    answer(path, body) {
      if (path === "/v2/catalog/batch-upsert") return upsert(body);

      if (path === "/v2/catalog/images") {
        const id = `IMG${++made}`;
        catalog.images.push(id);

        return { status: 200, body: { image: { type: "IMAGE", id } } };
      }

      if (path === "/v2/catalog/batch-retrieve")
        return {
          status: 200,
          body: { objects: structuredClone(body.object_ids.map(find).filter(Boolean)) },
        };
      if (path !== "/v2/catalog/search") return error(404, "NOT_FOUND", path);

      const all = catalog.objects.filter(
        (o) => !o.is_deleted && body.object_types.includes(o.type),
      );

      const from = Number(body.cursor ?? 0);

      return {
        status: 200,
        body: structuredClone({
          objects: all.slice(from, from + 100),
          ...(from + 100 < all.length ? { cursor: String(from + 100) } : {}),
        }),
      };
    },
  });
}

/** A priced list and another app's attribute, like the ones really there. */
export const others = [
  {
    type: "MODIFIER_LIST",
    id: "TOPPINGS",
    version: 5,
    modifier_list_data: {
      name: "Toppings",
      modifiers: [
        {
          type: "MODIFIER",
          id: "SPRINKLES",
          version: 5,
          modifier_data: {
            name: "Sprinkles",
            price_money: { amount: 50, currency: "USD" },
            ordinal: 0,
            modifier_list_id: "TOPPINGS",
          },
        },
      ],
    },
  },
  {
    type: "CUSTOM_ATTRIBUTE_DEFINITION",
    id: "ALCOHOL",
    version: 5,
    custom_attribute_definition_data: {
      type: "BOOLEAN",
      name: "Is Alcoholic",
      key: "is_alcoholic",
      source_application: { application_id: "sq0idp-other" },
      allowed_object_types: ["ITEM"],
    },
  },
];
