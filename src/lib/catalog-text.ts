/** Menu helpers without EmDash imports, so tests and the admin can use them. */
import type { Flavor } from "../square/flavors.ts";

export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Options three or more rows repeat ("24-inch"): said once, by the heading. */
export function sharedOptions(options: (string | undefined | null)[]) {
  return (
    options.find((value) => value && options.filter((other) => other === value).length >= 3) ??
    undefined
  );
}

/** Flavors in alphabetical order. S’mores sorts as "smores". */
export const byName = <T extends { name: string }>(flavors: T[]) =>
  [...flavors].sort((a, b) => a.name.localeCompare(b.name, "en", { ignorePunctuation: true }));

/** Store info's types, one to a line, then any others in use. */
export const typesIn = (listed: string | undefined, flavors: Pick<Flavor, "type">[]) => [
  ...new Set([
    ...(listed ?? "")
      .split("\n")
      .map((name) => name.trim())
      .filter(Boolean),
    ...flavors.map(({ type }) => type),
  ]),
];
export function groupFlavors(flavors: Flavor[], listed?: string) {
  const shown = flavors.filter(({ hidden }) => !hidden);
  return typesIn(listed, shown).map((name) => ({
    name,
    slug: slugOf(name),
    flavors: byName(shown.filter((flavor) => flavor.type === name)),
  }));
}
