/**
 * Flavors as Square holds them: one modifier list, "Flavors", with a modifier for each flavor and
 * four custom attributes of ours on it. No imports but types, so tests can use it.
 *
 * Square's permission to edit covers its whole catalog, prices included, so nothing is sent without
 * passing onlyFlavors().
 */
import type { CatalogObject } from "./menus.ts";

export const LIST_NAME = "Flavors";

const MAX_TEXT = 255;

/** Only this app sees these: not the register, not the Dashboard. Keys and types can't change once made. */
const ATTRIBUTES = {
  description: { key: "flavor_description", type: "STRING", name: "Flavor description" },
  allergens: { key: "flavor_allergens", type: "SELECTION", name: "Flavor allergens" },
  type: { key: "flavor_type", type: "SELECTION", name: "Flavor type" },
  halfGallon: { key: "flavor_half_gallon", type: "BOOLEAN", name: "Flavor sold in half gallons" },
} as const;

const KEYS: string[] = Object.values(ATTRIBUTES).map(({ key }) => key);

/** What staff set for a flavor. */
export interface FlavorDetails {
  name: string;
  /** Vegan, Sherbet. */
  type: string;
  description: string;
  /** What it's known to contain. Empty means nobody has said, never that it's free of anything. */
  allergens: string[];
  halfGallon: boolean;
  /** Off the website. Square's own "hidden online", so it shows in Square too. */
  hidden: boolean;
}

export interface Flavor extends FlavorDetails {
  id: string;
  /** Square's switch, shown to staff only. */
  soldOut: boolean;
  photo?: { id: string; url?: string };
  /** Allergens that went missing in Square without anyone here removing them. Still in `allergens`. */
  lost?: string[];
}

export interface FlavorList {
  list: CatalogObject;
  definitions: CatalogObject[];
}

/** Most flavors are this, so it isn't part of their names in Square. */
export const PLAIN = "Ice cream";

/** A flavor's name in Square, where the list is one long column: "Vanilla", "Vanilla (Vegan)". */
export const squareName = ({ name, type }: Pick<Flavor, "name" | "type">) =>
  type && type !== PLAIN ? `${name} (${type})` : name;

export const modifiersOf = (list?: CatalogObject): CatalogObject[] =>
  (list?.modifier_list_data?.modifiers ?? []).filter((modifier) => !modifier.is_deleted);

const nameOf = (modifier: CatalogObject) => modifier.modifier_data?.name?.trim() ?? "";

const imageOf = (modifier: CatalogObject): string | undefined =>
  modifier.modifier_data?.image_id || undefined;

const listName = (list: CatalogObject) => list.modifier_list_data?.name?.trim().toLowerCase();

/** Our list and attributes among what Square sent. Another app's attributes can share a key, so the app is checked. */
export function pickFlavorList(
  objects: CatalogObject[],
  appId: string,
  listId?: string,
): FlavorList | undefined {
  const live = objects.filter((object) => !object.is_deleted);

  const lists = live.filter(
    (object) =>
      object.type === "MODIFIER_LIST" &&
      (listId ? object.id === listId : listName(object) === LIST_NAME.toLowerCase()),
  );

  if (lists.length > 1)
    throw new Error(
      `Square has ${lists.length} modifier lists called “${LIST_NAME}”. Rename or delete all but one.`,
    );

  return (
    lists[0] && {
      list: lists[0],
      definitions: live.filter(
        (object) =>
          object.type === "CUSTOM_ATTRIBUTE_DEFINITION" &&
          KEYS.includes(object.custom_attribute_definition_data?.key) &&
          [undefined, appId].includes(
            object.custom_attribute_definition_data?.source_application?.application_id,
          ),
      ),
    }
  );
}

const definitionOf = (definitions: CatalogObject[], key: string) =>
  definitions.find((object) => object.custom_attribute_definition_data.key === key);

const selections = (definitions: CatalogObject[], key: string): { uid: string; name: string }[] =>
  definitionOf(definitions, key)?.custom_attribute_definition_data.selection_config
    ?.allowed_selections ?? [];

/** The attributes to add or widen first, so that every one of these flavors can be written. */
export function missingDefinitions(
  definitions: CatalogObject[],
  flavors: FlavorDetails[],
): CatalogObject[] {
  const objects: CatalogObject[] = [];

  const wanted: Record<string, string[]> = {
    [ATTRIBUTES.allergens.key]: flavors.flatMap(({ allergens }) => allergens),
    [ATTRIBUTES.type.key]: flavors.map(({ type }) => type),
  };

  for (const { key, type, name } of Object.values(ATTRIBUTES)) {
    const existing = definitionOf(definitions, key);
    const known = selections(definitions, key).map((choice) => choice.name);

    const added = [...new Set(wanted[key])]
      .filter((choice) => !known.includes(choice))
      .map((choice) => ({ name: choice }));

    if (type === "SELECTION" && !added.length) continue;
    if (existing && type !== "SELECTION") continue;

    if (existing) {
      const data = existing.custom_attribute_definition_data;

      objects.push({
        ...existing,
        custom_attribute_definition_data: {
          ...data,
          selection_config: {
            ...data.selection_config,
            allowed_selections: [...selections(definitions, key), ...added],
          },
        },
      });

      continue;
    }

    objects.push({
      type: "CUSTOM_ATTRIBUTE_DEFINITION",
      id: `#${key}`,
      custom_attribute_definition_data: {
        key,
        type,
        name,
        allowed_object_types: ["MODIFIER"],
        seller_visibility: "SELLER_VISIBILITY_HIDDEN",
        app_visibility: "APP_VISIBILITY_HIDDEN",
        ...(type === "SELECTION"
          ? {
              selection_config: {
                max_allowed_selections: key === ATTRIBUTES.type.key ? 1 : 100,
                allowed_selections: added,
              },
            }
          : {}),
      },
    });
  }

  return objects;
}

/** One of Square's modifiers as a flavor. Without our type on it, "Vanilla (Vegan)" still says what it is. */
export function toFlavor(modifier: CatalogObject, definitions: CatalogObject[]): Flavor {
  const values = modifier.custom_attribute_values ?? {};

  const chosen = (key: string) =>
    ((values[key]?.selection_uid_values ?? []) as string[]).map((uid) => {
      const choice = selections(definitions, key).find((one) => one.uid === uid);

      // Better to keep the last good list than to drop an allergen nobody can name.
      if (!choice)
        throw new Error(
          `Square has a detail on ${nameOf(modifier)} that it no longer has a name for.`,
        );

      return choice.name;
    });

  const full = nameOf(modifier);
  const [, before, inBrackets] = full.match(/^(.*\S) \(([^()]+)\)$/) ?? [];
  const types = selections(definitions, ATTRIBUTES.type.key).map((choice) => choice.name);

  const type =
    chosen(ATTRIBUTES.type.key)[0] ??
    (inBrackets && types.includes(inBrackets) ? inBrackets : PLAIN);

  const data = modifier.modifier_data!;

  return {
    id: modifier.id,
    name: inBrackets === type ? before : full,
    type,
    description: (values[ATTRIBUTES.description.key]?.string_value ?? "") as string,
    allergens: chosen(ATTRIBUTES.allergens.key),
    halfGallon: !!values[ATTRIBUTES.halfGallon.key]?.boolean_value,
    hidden: !!data.hidden_online,
    soldOut: !!data.location_overrides?.some((place: any) => place.sold_out),
    ...(imageOf(modifier) ? { photo: { id: imageOf(modifier)! } } : {}),
  };
}

/** Every flavor in the list, or an error if there are none: an empty list is a mistake, not a plan. */
export function toFlavors({ list, definitions }: FlavorList): Flavor[] {
  const flavors = modifiersOf(list)
    .filter(nameOf)
    .map((modifier) => toFlavor(modifier, definitions));

  if (!flavors.length) throw new Error("The Flavors list in Square is empty.");

  return flavors;
}

const sorted = (names: string[]) => names.toSorted().join();

/** The form saves curly apostrophes and no stray spaces. Square may hold either, and that isn't a change. */
export const tidy = (text: string) => text.trim().replace(/'/g, "’");

/** Whether two flavors say the same, apart from what only Square sets. */
export const sameDetails = (a: FlavorDetails, b: FlavorDetails) =>
  tidy(a.name) === tidy(b.name) &&
  a.type === b.type &&
  tidy(a.description) === tidy(b.description) &&
  a.halfGallon === b.halfGallon &&
  a.hidden === b.hidden &&
  sorted(a.allergens) === sorted(b.allergens);

/** Every flavor ever known to contain something, so that can't quietly go missing in Square. */
export interface KnownAllergens {
  id: string;
  name: string;
  allergens: string[];
}

/** A flavor someone here has just decided about, and the allergens they saw. */
export interface Settled {
  id: string;
  allergens: string[];
}

export const nameKey = (flavor: Pick<Flavor, "name" | "type">) =>
  squareName(flavor)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Puts back any allergen a flavor was known to have and Square no longer lists, and marks it as
 * lost for staff to settle. A flavor deleted and made again in Square is known by its name.
 * `settled` is what someone here was just looking at. Square's word stands for those allergens, and
 * any other that has gone missing since is still marked.
 */
export function keepAllergens(flavors: Flavor[], known: KnownAllergens[], settled: Settled[] = []) {
  const kept = flavors.map((flavor): Flavor => {
    const seen = settled.filter(({ id }) => id === flavor.id).flatMap(({ allergens }) => allergens);

    const before = known
      .filter((one) => one.id === flavor.id || one.name === nameKey(flavor))
      .flatMap((one) => one.allergens);

    const lost = [...new Set(before)].filter(
      (allergen) => !flavor.allergens.includes(allergen) && !seen.includes(allergen),
    );

    return lost.length ? { ...flavor, allergens: [...flavor.allergens, ...lost], lost } : flavor;
  });

  const now = kept
    .filter(({ allergens }) => allergens.length)
    .map((flavor) => ({ id: flavor.id, name: nameKey(flavor), allergens: flavor.allergens }));

  const gone = known.filter(
    (one) => !kept.some((flavor) => flavor.id === one.id || nameKey(flavor) === one.name),
  );

  return { flavors: kept, known: [...now, ...gone] };
}

/**
 * Flavors deleted in Square, as they last were, until someone here puts them back or lets them go.
 * Our details go with a flavor when it's deleted there, so this is the only place they're still kept.
 */
export function deletedFlavors(
  before: Flavor[],
  deleted: Flavor[],
  now: Flavor[],
  settled: Settled[] = [],
): Flavor[] {
  const gone = [...deleted, ...before].filter(
    (flavor) =>
      !settled.some(({ id }) => id === flavor.id) &&
      !now.some((one) => one.id === flavor.id || nameKey(one) === nameKey(flavor)),
  );

  return [...new Map(gone.map(({ lost: _lost, ...flavor }) => [nameKey(flavor), flavor])).values()];
}

/**
 * The modifier to send for a flavor. Square replaces the whole object, so everything already on it
 * (a price someone set, sold out, its place in the list) goes back exactly as it came.
 * `photo`: a new one's ID, null to take it off, or undefined to leave it.
 */
export function toModifier(
  flavor: FlavorDetails,
  { list, definitions }: FlavorList,
  existing?: CatalogObject,
  photo?: string | null,
): CatalogObject {
  const values: Record<string, unknown> = { ...existing?.custom_attribute_values };

  const put = (which: keyof typeof ATTRIBUTES, value?: object) => {
    const { key, type } = ATTRIBUTES[which];
    if (value)
      values[key] = {
        key,
        type,
        custom_attribute_definition_id: definitionOf(definitions, key)!.id,
        ...value,
      };
    else delete values[key];
  };

  const choose = (which: "allergens" | "type", names: string[]) => {
    const uids = names.map(
      (name) =>
        selections(definitions, ATTRIBUTES[which].key).find((choice) => choice.name === name)?.uid,
    );

    if (uids.some((uid) => !uid))
      throw new Error(`Square has no choice for ${flavor.name}’s ${which}.`);

    put(which, uids.length ? { selection_uid_values: uids } : undefined);
  };

  put("description", flavor.description ? { string_value: flavor.description } : undefined);

  // None listed isn't the same as free of any, so nothing is written for it.
  choose("allergens", flavor.allergens);
  choose("type", [flavor.type]);
  put("halfGallon", { boolean_value: flavor.halfGallon });

  const name = squareName(flavor);
  const data: NonNullable<CatalogObject["modifier_data"]> = { ...existing?.modifier_data, name };
  if (photo === null) delete data.image_id;
  else if (photo) data.image_id = photo;

  if (flavor.hidden || "hidden_online" in data) data.hidden_online = flavor.hidden;
  if (existing) return { ...existing, custom_attribute_values: values, modifier_data: data };

  // After the last one that comes before it: ice cream first, then the other types, each A to Z.
  const ordinal = Math.max(
    0,
    ...modifiersOf(list)
      .filter((modifier) => registerOrder(nameOf(modifier), name) <= 0)
      .map((modifier) => modifier.modifier_data?.ordinal ?? 0),
  );

  return {
    type: "MODIFIER",
    id: "#flavor",
    custom_attribute_values: values,
    modifier_data: { ...data, ordinal, modifier_list_id: list.id },
  };
}

function registerOrder(a: string, b: string) {
  const type = (name: string) => name.match(/ \(([^()]+)\)$/)?.[1] ?? "";

  return type(a).localeCompare(type(b)) || a.localeCompare(b, "en", { ignorePunctuation: true });
}

/** Why this can't be saved, in words, or undefined. Square's limit counts characters as people do, not UTF-16. */
export function problemWith(flavor: FlavorDetails, id: string | undefined, { list }: FlavorList) {
  if (!flavor.name) return "Give the flavor a name.";
  if (!flavor.type) return "Choose a type.";
  if ([...squareName(flavor)].length > MAX_TEXT)
    return "The name is too long for Square (255 characters).";
  if ([...flavor.description].length > MAX_TEXT)
    return "The description is too long for Square (255 characters).";
  if (
    modifiersOf(list).some(
      (modifier) =>
        modifier.id !== id && nameOf(modifier).toLowerCase() === squareName(flavor).toLowerCase(),
    )
  )
    return `Square already has ${squareName(flavor)}.`;
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    !a ||
    !b ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;

  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);

  return [...keys].every((key) => same((a as any)[key], (b as any)[key]));
};

/**
 * The gate every write goes through. Allowed: adding a flavor to the Flavors list, and changing a
 * flavor's name, our own attributes, whether it's hidden online, or its photo to one of `photos`,
 * which the site uploaded. Anything else, a price above all, stops the write.
 */
export function onlyFlavors(
  objects: CatalogObject[],
  { list, definitions }: FlavorList,
  photos: string[] = [],
) {
  const stop = (why: string): never => {
    throw new Error(`Nothing was sent to Square: ${why}.`);
  };

  for (const object of objects) {
    if (object.type === "CUSTOM_ATTRIBUTE_DEFINITION") {
      const data = object.custom_attribute_definition_data;
      if (!KEYS.includes(data.key)) stop("that isn’t one of the site’s attributes");

      if (object.id.startsWith("#")) {
        if (definitionOf(definitions, data.key)) stop("Square already has that attribute");
        continue;
      }

      const before =
        definitions.find(({ id }) => id === object.id) ??
        stop("that isn’t one of the site’s attributes");

      if (
        !same(
          {
            ...before,
            custom_attribute_definition_data: {
              ...before.custom_attribute_definition_data,
              selection_config: 0,
            },
          },
          { ...object, custom_attribute_definition_data: { ...data, selection_config: 0 } },
        )
      )
        stop("only the choices can change");

      if (
        !selections([before], data.key).every((choice) =>
          selections([object], data.key).some((other) => same(choice, other)),
        )
      )
        stop("a choice would be lost");
    } else if (object.type === "MODIFIER") {
      const data = object.modifier_data ?? {};
      if (data.modifier_list_id !== list.id) stop("that isn’t in the Flavors list");

      if (object.id.startsWith("#")) {
        if (
          Object.keys(data).some(
            (field) =>
              !["name", "ordinal", "modifier_list_id", "image_id", "hidden_online"].includes(field),
          )
        )
          stop("a new flavor can only have a name, a place and a photo");

        if (data.image_id && !photos.includes(data.image_id))
          stop("that isn’t one of the site’s photos");

        if (!Object.keys(object.custom_attribute_values ?? {}).every((key) => KEYS.includes(key)))
          stop("those aren’t the site’s attributes");

        continue;
      }

      const before =
        modifiersOf(list).find(({ id }) => id === object.id) ??
        stop("that isn’t in the Flavors list");

      const image = imageOf(object);
      if (image && image !== imageOf(before) && !photos.includes(image))
        stop("that isn’t one of the site’s photos");

      const others = (modifier: CatalogObject) => ({
        ...modifier,
        modifier_data: { ...modifier.modifier_data, name: 0, image_id: 0, hidden_online: 0 },
        custom_attribute_values: Object.fromEntries(
          Object.entries(modifier.custom_attribute_values ?? {}).filter(
            ([key]) => !KEYS.includes(key),
          ),
        ),
      });

      if (!same(others(before), others(object)))
        stop("only a flavor’s name and details can change");
    } else stop("only flavors can be changed");
  }
}
