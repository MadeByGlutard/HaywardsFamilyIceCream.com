import { getEmDashCollection } from "emdash";
import { snapshot } from "../square/connection.ts";
import {
  rowsOf,
  sectionsOf,
  siteWords,
  type MenuPick,
  type PartPick,
  type SquareItem,
} from "../square/menus.ts";
import { groupFlavors, sharedOptions, slugOf } from "./catalog-text";
import { getLocation } from "./site";
import { lines } from "./text";

/** One line of a menu. `edit` is empty for an item in Square's own words: there's nothing to edit here. */
interface MenuItem {
  name: string;
  options?: string;
  edit: { name?: Record<string, string>; options?: Record<string, string> };
}

/**
 * A page's headings, in order, each with its items: Square's menus decide both. Items show Square's
 * words in the site's sentence case, or their own from Menu wording in the admin.
 */
export async function menuGroups(part: PartPick | undefined, menu: MenuPick | undefined) {
  const [{ entries: wordings }, { menus }, { data: place }] = await Promise.all([
    getEmDashCollection("menu_wording", { limit: 500, orderBy: { position: "asc" } }),
    snapshot(),
    getLocation(),
  ]);

  const proper = lines(place.proper_names);

  return sectionsOf(menus, menu, part).map((section) => {
    const items = rowsOf(
      section.items,
      wordings,
      ({ data }) => (data.square_items ?? []) as SquareItem[],
    ).map((row): MenuItem =>
      "data" in row
        ? {
            name: row.data.name,
            options: row.data.options,
            edit: row.edit as unknown as MenuItem["edit"],
          }
        : { ...siteWords(row, proper), edit: {} },
    );

    return {
      name: section.name,
      slug: slugOf(section.name),
      items,
      shared: sharedOptions(items.map(({ options }) => options)),
    };
  });
}

export type MenuGroup = Awaited<ReturnType<typeof menuGroups>>[number];

/** The flavors by type, in Store info's order. A type with no flavors is kept, because the page says so; one Store info doesn't list comes last. */
export async function flavorGroups() {
  const [{ flavors }, { data: place }] = await Promise.all([snapshot(), getLocation()]);

  return groupFlavors(flavors, place.flavor_types);
}

/**
 * Splits a list into `count` runs, in order, so the longest run is as short as possible
 * (weights are each item's length). Used to lay a menu's headings out in columns.
 */
export function splitEvenly<T>(list: T[], count: number, weight: (item: T) => number): T[][] {
  const n = list.length;
  const k = Math.max(1, Math.min(count, n));
  const sums = [0];
  for (const item of list) sums.push(sums.at(-1)! + weight(item));

  // best[j][i]: the smallest longest run when the first i items go into j runs.
  const best = Array.from({ length: k + 1 }, () => Array(n + 1).fill(Infinity));
  const cut = Array.from({ length: k + 1 }, () => Array(n + 1).fill(0));
  best[0][0] = 0;

  for (let j = 1; j <= k; j++)
    for (let i = j; i <= n; i++)
      for (let m = j - 1; m < i; m++) {
        const longest = Math.max(best[j - 1][m], sums[i] - sums[m]);

        if (longest < best[j][i]) {
          best[j][i] = longest;
          cut[j][i] = m;
        }
      }

  const runs: T[][] = [];
  for (let j = k, i = n; j > 0; i = cut[j][i], j--) runs.unshift(list.slice(cut[j][i], i));

  return runs;
}
