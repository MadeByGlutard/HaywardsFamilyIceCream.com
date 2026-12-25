/**
 * The two website menus in Square, turned into the site's pages. No imports, so tests can use it.
 *
 * In Square a menu is a category; its children are the site's pages, their children the headings,
 * and items link to a heading. Square decides what is listed, where and in what order.
 */
export type Season = "summer" | "winter";
export type SquarePage = "flavors" | "sundaes" | "food" | "trees";

export const SEASONS: Record<Season, { id: string; name: string }> = {
  summer: { id: "A4OLHB26X4C6X5LQ6APCZKI4", name: "Website Summer" },
  winter: { id: "HXJQJ6X2BJYQPFHN76GV53AV", name: "Website Winter" },
};
/** The menu's groups, by their names in Square. A renamed one is still known by the ID it had. */
const GROUPS: Record<SquarePage, string> = {
  flavors: "Flavors",
  sundaes: "Sundaes & shakes",
  food: "Food & drinks",
  trees: "Trees & wreaths",
};
/** The tree lot is only on the winter menu. */
const PAGES: Record<Season, SquarePage[]> = {
  summer: ["flavors", "sundaes", "food"],
  winter: ["flavors", "sundaes", "food", "trees"],
};

export interface SquareItem {
  id: string;
  name: string;
  /** Variation names, when there is a choice. */ options: string[];
}
export interface SquareSection {
  id: string;
  name: string;
  items: SquareItem[];
}
export type SquareMenu = Partial<Record<SquarePage, { id: string; sections: SquareSection[] }>>;
export type SquareMenus = Record<Season, SquareMenu>;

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
    .sort(byOrdinal)
    .map(({ name }) => name)
    .filter(Boolean);
  // "Regular" by itself is what Square calls an item with no choices.
  return names.length === 1 && plain(names[0]) === "regular" ? [] : names;
}

/**
 * Both menus from the whole catalog, or an error if any page is missing or empty: that is far more
 * likely a mistake, or half an answer, than a plan. `notes` are things staff may want to put right.
 */
export function buildMenus(
  objects: CatalogObject[],
  previous?: SquareMenus,
): { menus: SquareMenus; notes: string[] } {
  const notes: string[] = [];
  const live = objects.filter((object) => !object.is_deleted);
  const childrenOf = (id: string) =>
    live
      .filter(
        (object) =>
          object.type === "CATEGORY" &&
          object.category_data?.category_type === "MENU_CATEGORY" &&
          object.category_data.parent_category?.id === id,
      )
      .map((object) => ({
        id: object.id,
        name: object.category_data!.name?.trim() ?? "",
        ordinal: object.category_data!.parent_category!.ordinal,
      }))
      .sort(byOrdinal);
  const items = live.filter(
    (object) =>
      object.type === "ITEM" && !object.item_data?.is_archived && object.item_data?.name?.trim(),
  );
  const itemsIn = (id: string): SquareItem[] =>
    items
      .flatMap((item) =>
        (item.item_data!.categories ?? [])
          .filter((link) => link.id === id)
          .map((link) => ({ item, ordinal: link.ordinal })),
      )
      .sort(byOrdinal)
      .map(({ item }) => ({
        id: item.id,
        name: item.item_data!.name!.trim(),
        options: optionNames(item),
      }));

  const build = (season: Season) => {
    const root = SEASONS[season];
    const groups = childrenOf(root.id);
    const menu: SquareMenu = {};
    for (const page of PAGES[season]) {
      const group =
        groups.find((g) => plain(g.name) === plain(GROUPS[page])) ??
        groups.find((g) => g.id === previous?.[season][page]?.id);
      const sections = group
        ? childrenOf(group.id)
            .map(({ id, name }) => ({ id, name, items: itemsIn(id) }))
            .filter((section) => section.items.length)
        : [];
      if (!group || !sections.length)
        throw new Error(`“${GROUPS[page]}” is ${group ? "empty" : "missing"} in ${root.name}.`);
      const loose = itemsIn(group.id).map((item) => item.name);
      if (loose.length)
        notes.push(
          `${root.name}: ${loose.join(", ")} ${loose.length === 1 ? "is" : "are"} in “${group.name}” but under none of its headings, so the site leaves ${loose.length === 1 ? "it" : "them"} out.`,
        );
      menu[page] = { id: group.id, sections };
    }
    for (const group of groups)
      if (!Object.values(menu).some(({ id }) => id === group.id))
        notes.push(`${root.name}: the site has no page for “${group.name}”.`);
    return menu;
  };
  return { menus: { summer: build("summer"), winter: build("winter") }, notes };
}

/** A page's headings. The tree lot is only on the winter menu, but shows before it opens too. */
export const sectionsOf = (menus: SquareMenus, season: Season, page: SquarePage) =>
  (menus[season][page] ?? menus.winter[page])?.sections ?? [];

/** Every item on either menu, once. */
export const allItems = (menus: SquareMenus) => [
  ...new Map(
    Object.values(menus)
      .flatMap((menu) => Object.values(menu))
      .flatMap(({ sections }) => sections)
      .flatMap(({ items }) => items)
      .map((item) => [item.id, item]),
  ).values(),
];

/** Names that keep their capital in the middle of a line. All capitals (BLT, M&M) always do. */
const PROPER =
  /^(American|Swiss|Oreos?|Grahams|Kraut|Reese’s|Snickers|Heath|Christmas|Easter|Valentine’s|Patrick’s|Day)\b/;
/** Square's Title Case in the site's sentence case: "Hot Fudge Sundae" is "Hot fudge sundae". */
const sentence = (text: string) =>
  text
    .trim()
    .replace(/'/g, "’")
    .replace(/ (&|n) /gi, " and ")
    .split(" ")
    .map((word, i) =>
      i && /^\p{Lu}[\p{Ll}’]+[,.)]?$/u.test(word) && !PROPER.test(word) ? word.toLowerCase() : word,
    )
    .join(" ");

/** How the site words an item that has no wording of its own in EmDash. */
export function siteWords({ name, options }: SquareItem) {
  const list =
    options.length < 2
      ? options.join("")
      : `${options.slice(0, -1).join(", ")} or ${options.at(-1)}`;
  return { name: sentence(name), options: sentence(list) };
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
  a.options.map(plain).sort().join() === b.options.map(plain).sort().join();
/** What Square now says for items whose own wording was written for something else. Prices, capitals and order don't count. */
export function changedSince(square: SquareItem[], menus: SquareMenus) {
  const now = new Map(allItems(menus).map((item) => [item.id, item]));
  return square.flatMap((was) => {
    const is = now.get(was.id);
    return is && !same(was, is) ? [is] : [];
  });
}
