/**
 * The website's menus in Square. No imports, so tests can use it.
 *
 * In Square a menu is a category, its children are its parts ("Food & drinks"), their children the
 * headings, and items link to a heading. Square decides what is listed, where and in what order.
 * EmDash decides what shows it: a period in Schedule picks a menu, an entry in Pages picks a part.
 */
export interface SquareItem {
  id: string;
  name: string;
  /** Variation names, when there is a choice. */
  options: string[];
}

export interface SquareSection {
  id: string;
  name: string;
  items: SquareItem[];
}

/** One part of a menu: what a page shows. */
export interface SquarePart {
  id: string;
  name: string;
  sections: SquareSection[];
}

export interface SquareMenu {
  id: string;
  name: string;
  parts: SquarePart[];
}

/** A period's choice in EmDash. */
export interface MenuPick {
  id: string;
  name: string;
}

/** A page's choice in EmDash: one part, in each menu that has it. */
export interface PartPick {
  name: string;
  ids: string[];
}

/** The parts of Square's CatalogObject this site reads. */
export interface CatalogObject {
  type: string;
  id: string;
  is_deleted?: boolean;
  version?: number;
  custom_attribute_values?: Record<string, any>;
  custom_attribute_definition_data?: any;
  image_data?: { url?: string };
  modifier_list_data?: { name?: string; modifiers?: CatalogObject[]; [field: string]: unknown };
  modifier_data?: {
    name?: string;
    ordinal?: number;
    modifier_list_id?: string;
    [field: string]: any;
  };
  category_data?: {
    name?: string;
    category_type?: string;
    parent_category?: { id?: string; ordinal?: number };
  };
  item_data?: {
    name?: string;
    is_archived?: boolean;
    categories?: { id: string; ordinal?: number }[];
    variations?: {
      is_deleted?: boolean;
      item_variation_data?: { name?: string; ordinal?: number };
    }[];
  };
}

/** For matching names: case, punctuation and spaces don't count, and "&", "+" and "N" are "and". */
export const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/&|\+|\bn\b/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, "");

const byOrdinal = (a: { ordinal?: number }, b: { ordinal?: number }) =>
  (a.ordinal ?? Infinity) - (b.ordinal ?? Infinity) || 0;

function optionNames(item: CatalogObject) {
  const names = (item.item_data?.variations ?? [])
    .filter((variation) => !variation.is_deleted)
    .map((variation) => ({
      name: variation.item_variation_data?.name?.trim() ?? "",
      ordinal: variation.item_variation_data?.ordinal,
    }))
    .toSorted(byOrdinal)
    .map(({ name }) => name)
    .filter(Boolean);

  // "Regular" by itself is what Square calls an item with no choices.
  return names.length === 1 && plain(names[0]) === "regular" ? [] : names;
}

const isPick = (part: { id: string; name: string }, pick: PartPick) =>
  pick.ids.includes(part.id) || plain(part.name) === plain(pick.name);

/** "Balsam is" or "Balsam, Fraser are". */
const listed = (names: string[]) => `${names.join(", ")} ${names.length === 1 ? "is" : "are"}`;

/**
 * Every menu in Square that is laid out for the website: parts, then headings, then items. The
 * register's own menus have no headings, so they never count.
 *
 * `picks` are the parts EmDash's pages show. One that is gone or empty is `missing`: far more likely
 * a mistake, or half an answer, than a plan. `notes` are things staff may want to put right.
 */
export function buildMenus(
  objects: CatalogObject[],
  picks: PartPick[] = [],
): { menus: SquareMenu[]; missing: string[]; notes: string[] } {
  const live = objects.filter((object) => !object.is_deleted);

  const categories = live.filter(
    ({ type, category_data }) =>
      type === "CATEGORY" && category_data?.category_type === "MENU_CATEGORY",
  );

  const childrenOf = (parent?: string) =>
    categories
      .filter(({ category_data }) => category_data!.parent_category?.id === parent)
      .map(({ id, category_data }) => ({
        id,
        name: category_data!.name?.trim() ?? "",
        ordinal: category_data!.parent_category?.ordinal,
      }))
      .toSorted(byOrdinal);

  const items = live.filter(
    ({ type, item_data }) => type === "ITEM" && !item_data?.is_archived && item_data?.name?.trim(),
  );

  const itemsIn = (category: string): SquareItem[] =>
    items
      .flatMap((item) =>
        (item.item_data!.categories ?? [])
          .filter((link) => link.id === category)
          .map((link) => ({ item, ordinal: link.ordinal })),
      )
      .toSorted(byOrdinal)
      .map(({ item }) => ({
        id: item.id,
        name: item.item_data!.name!.trim(),
        options: optionNames(item),
      }));

  const sectionsIn = (part: string): SquareSection[] =>
    childrenOf(part)
      .map(({ id, name }) => ({ id, name, items: itemsIn(id) }))
      .filter((section) => section.items.length);

  const menus = childrenOf()
    .map(({ id, name }) => ({
      id,
      name,
      parts: childrenOf(id)
        .map((part) => ({ id: part.id, name: part.name, sections: sectionsIn(part.id) }))
        .filter((part) => part.sections.length),
    }))
    .filter((menu) => menu.parts.length);

  if (!menus.length) throw new Error("There’s no menu for the website in this Square account.");

  const parts = menus.flatMap((menu) => menu.parts);

  const missing = picks
    .filter((pick) => parts.filter((part) => isPick(part, pick)).length < (pick.ids.length || 1))
    .map(
      ({ name }) =>
        `“${name}” is missing or empty on one of the website’s menus in Square. If that’s on purpose, open its page under Pages and choose what it shows again.`,
    );

  const notes = menus.flatMap((menu) =>
    menu.parts.flatMap((part) => {
      const loose = itemsIn(part.id).map((item) => item.name);

      return [
        ...(loose.length
          ? [
              `${menu.name}: ${listed(loose)} in “${part.name}” but under none of its headings, so the site leaves ${loose.length === 1 ? "it" : "them"} out.`,
            ]
          : []),
        ...(picks.length && !picks.some((pick) => isPick(part, pick))
          ? [`${menu.name}: no page shows “${part.name}”.`]
          : []),
      ];
    }),
  );

  return { menus, missing, notes };
}

/** The menu a period picked, or the first one if it's gone. */
export const menuOf = (menus: SquareMenu[], pick?: MenuPick): SquareMenu | undefined =>
  menus.find(({ id }) => id === pick?.id) ??
  menus.find(({ name }) => pick && plain(name) === plain(pick.name)) ??
  menus[0];

/**
 * A page's headings, from the period's menu. A part that menu doesn't have comes from another one
 * that does: the tree lot is only on the winter menu, but shows before it opens too.
 */
export function sectionsOf(menus: SquareMenu[], menu?: MenuPick, part?: PartPick): SquareSection[] {
  if (!part) return [];

  const first = menuOf(menus, menu);

  return (
    [first, ...menus.filter((other) => other !== first)]
      .flatMap((each) => each?.parts ?? [])
      .find((each) => isPick(each, part))?.sections ?? []
  );
}

/** What a page can pick: every part, once, with each menu that has it. */
export function partsOf(menus: SquareMenu[]): (PartPick & { menus: string[] })[] {
  const parts = new Map<string, PartPick & { menus: string[] }>();

  for (const menu of menus)
    for (const { id, name } of menu.parts) {
      const part = parts.get(plain(name)) ?? { name, ids: [], menus: [] };
      part.ids.push(id);
      part.menus.push(menu.name);
      parts.set(plain(name), part);
    }

  return [...parts.values()];
}

/** Every item on any menu, once. */
export const allItems = (menus: SquareMenu[]) => [
  ...new Map(
    menus
      .flatMap(({ parts }) => parts)
      .flatMap(({ sections }) => sections)
      .flatMap(({ items }) => items)
      .map((item) => [item.id, item]),
  ).values(),
];

/**
 * Square's Title Case in the site's sentence case: "Hot Fudge Sundae" is "Hot fudge sundae".
 * `proper` are the words that keep their capital (Store info). All capitals (BLT, M&M) always do.
 */
const sentence = (text: string, proper: string[]) =>
  text
    .trim()
    .replace(/'/g, "’")
    .replace(/ (&|n) /gi, " and ")
    .split(" ")
    .map((word, i) => {
      const capitalised = /^\p{Lu}[\p{Ll}’]+[,.)]?$/u.test(word);
      const keeps = proper.includes(word.replace(/[,.)]$/, ""));

      return i && capitalised && !keeps ? word.toLowerCase() : word;
    })
    .join(" ");

/** How the site words an item that has no wording of its own in EmDash. */
export function siteWords({ name, options }: SquareItem, proper: string[] = []) {
  const list =
    options.length < 2
      ? options.join("")
      : `${options.slice(0, -1).join(", ")} or ${options.at(-1)}`;

  return { name: sentence(name, proper), options: sentence(list, proper) };
}

/** A heading's rows, in Square's order: each item's own wording if it has any, once, else Square's item. */
export function rowsOf<T>(
  items: SquareItem[],
  wordings: T[],
  squareOf: (wording: T) => SquareItem[],
): (T | SquareItem)[] {
  const rows: (T | SquareItem)[] = [];

  for (const item of items) {
    const own = wordings.filter((wording) => squareOf(wording).some(({ id }) => id === item.id));
    if (!own.length) rows.push(item);
    else for (const wording of own) if (!rows.includes(wording)) rows.push(wording);
  }

  return rows;
}

const same = (a: SquareItem, b: SquareItem) =>
  plain(a.name) === plain(b.name) &&
  a.options.map(plain).toSorted().join() === b.options.map(plain).toSorted().join();

/**
 * What Square now says (`now`) for items whose own wording was written for something else. Prices,
 * capitals and order don't count.
 */
export const changedSince = (written: SquareItem[], now: SquareItem[]) =>
  written.flatMap((was) => {
    const is = now.find(({ id }) => id === was.id);

    return is && !same(was, is) ? [is] : [];
  });
