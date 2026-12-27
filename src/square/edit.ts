/**
 * Changing flavors in Square, for the Flavors entries (copy.ts). Every write reads Square's current list first,
 * goes through the gate in flavors.ts, is checked against what Square says it saved, and ends with
 * the site reading Square again.
 */
import {
  readFlavorList,
  readPhotos,
  SquareConflict,
  uploadPhoto,
  writeFlavors,
  type PhotoFile,
  type SquareAccess,
} from "./api.ts";
import {
  missingDefinitions,
  modifiersOf,
  problemWith,
  sameDetails,
  squareName,
  toFlavor,
  toModifier,
  type FlavorDetails,
  type FlavorList,
  type Settled,
} from "./flavors.ts";
import { readSnapshot, refresh, type Db, type RefreshOptions } from "./snapshot.ts";
import type { CatalogObject } from "./menus.ts";

export interface FlavorEdit {
  /** Missing for a new flavor. */
  id?: string;
  flavor: FlavorDetails;
  /** What the form opened with, so a change made in Square meanwhile isn't written over. */
  was?: FlavorDetails;
  /** The allergens it showed, with any missing in Square. Leaving one of these out is deliberate. */
  seen?: string[];
  /** A new photo, null to take it off, or undefined to leave it. */
  photo?: PhotoFile | null;
}

/** Square's list as it is now. Every change starts here, so when Square is down nothing has been sent. */
const current = async (db: Db, access: SquareAccess) =>
  readFlavorList(access, (await readSnapshot(db)).place).catch((error: Error) => {
    throw new Error(`${error.message} Nothing was saved.`);
  });

async function withDefinitions(
  access: SquareAccess,
  held: FlavorList,
  flavors: FlavorDetails[],
): Promise<FlavorList> {
  const missing = missingDefinitions(held.definitions, flavors);
  if (!missing.length) return held;

  const saved = await writeFlavors(access, missing, held);

  return {
    ...held,
    definitions: [
      ...new Map(
        [...held.definitions, ...saved]
          .filter(({ type }) => type === "CUSTOM_ATTRIBUTE_DEFINITION")
          .map((object) => [object.id, object]),
      ).values(),
    ],
  };
}

/** Square answers with what it holds now. If that isn't what was sent, say so instead of "Saved". */
function check(saved: CatalogObject[], wanted: FlavorDetails[], { definitions }: FlavorList) {
  const now = saved
    .filter(({ type }) => type === "MODIFIER")
    .map((modifier) => toFlavor(modifier, definitions));

  for (const flavor of wanted)
    if (!now.some((one) => sameDetails(one, flavor)))
      throw new Error(
        `Square didn’t keep everything you entered for ${squareName(flavor)}. Check it below.`,
      );
}

/** Writes, then reads Square again even if the write failed part way. Gives the new snapshot. */
async function thenRefresh(
  db: Db,
  access: SquareAccess,
  options: RefreshOptions | undefined,
  work: () => Promise<Settled[]>,
) {
  let settled: Settled[];

  try {
    settled = await work();
  } catch (error) {
    await refresh(db, access, options);
    throw error;
  }

  return refresh(db, access, { ...options, settled });
}

export async function saveFlavor(
  db: Db,
  access: SquareAccess,
  { id, flavor, was, seen = [], photo }: FlavorEdit,
  options?: RefreshOptions,
) {
  return thenRefresh(db, access, options, async () => {
    const read = await current(db, access);
    const existing = id ? modifiersOf(read.list).find((modifier) => modifier.id === id) : undefined;
    if (id && !existing) throw new Error("This flavor isn’t in Square any more.");
    if (existing && was && !sameDetails(toFlavor(existing, read.definitions), was))
      throw new SquareConflict(
        "Someone changed this flavor in Square while you had it open. Look at it again, then save.",
      );

    const problem = problemWith(flavor, id, read);
    if (problem) throw new Error(problem);

    const held = await withDefinitions(access, read, [flavor]);
    const image = photo ? await uploadPhoto(access, squareName(flavor), photo) : photo;

    const saved = await writeFlavors(
      access,
      [toModifier(flavor, held, existing, image)],
      held,
      image ? [image] : [],
    );

    check(saved, [flavor], held);

    return id ? [{ id, allergens: seen }] : [];
  });
}

/**
 * Allergens that went missing in Square. Putting them back writes them there again; saying they were
 * taken off on purpose lets Square's list stand. `seen` are the ones the page showed, and only those are settled.
 */
export async function settleAllergens(
  db: Db,
  access: SquareAccess,
  seen: Settled[],
  putBack: boolean,
  options?: RefreshOptions,
) {
  if (!putBack) return refresh(db, access, { ...options, settled: seen });

  return thenRefresh(db, access, options, async () => {
    const read = await current(db, access);

    const pairs = seen.flatMap(({ id, allergens }) => {
      const existing = modifiersOf(read.list).find((modifier) => modifier.id === id);
      if (!existing) return [];

      const now = toFlavor(existing, read.definitions);

      return [
        { existing, flavor: { ...now, allergens: [...new Set([...now.allergens, ...allergens])] } },
      ];
    });

    if (!pairs.length) return [];

    const held = await withDefinitions(
      access,
      read,
      pairs.map(({ flavor }) => flavor),
    );

    check(
      await writeFlavors(
        access,
        pairs.map(({ flavor, existing }) => toModifier(flavor, held, existing)),
        held,
      ),
      pairs.map(({ flavor }) => flavor),
      held,
    );

    return [];
  });
}

/** A flavor deleted in Square: made again there just as it last was, or let go. */
export async function settleDeleted(
  db: Db,
  access: SquareAccess,
  id: string,
  putBack: boolean,
  options?: RefreshOptions,
) {
  if (!putBack) return refresh(db, access, { ...options, settled: [{ id, allergens: [] }] });

  return thenRefresh(db, access, options, async () => {
    const flavor = (await readSnapshot(db)).deleted?.find((one) => one.id === id);
    if (!flavor) throw new Error("Someone has already settled this one.");

    const read = await current(db, access);
    const problem = problemWith(flavor, undefined, read);
    if (problem) throw new Error(problem);

    const held = await withDefinitions(access, read, [flavor]);

    // Its photo stays in Square when a flavor goes, unless someone deleted that too.
    const photo =
      flavor.photo && (await readPhotos(access, [flavor.photo.id])).has(flavor.photo.id)
        ? flavor.photo.id
        : undefined;

    check(
      await writeFlavors(
        access,
        [toModifier(flavor, held, undefined, photo)],
        held,
        photo ? [photo] : [],
      ),
      [flavor],
      held,
    );

    return [];
  });
}
