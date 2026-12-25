/**
 * Changing flavors in Square, for the Flavors page. Every write reads Square's current list first,
 * goes through the gate in flavors.ts, is checked against what Square says it saved, and ends with
 * the site reading Square again.
 */
import { readFlavorList, SquareConflict, uploadPhoto, writeFlavors, type PhotoFile, type SquareAccess } from './api.ts';
import { missingDefinitions, modifiersOf, problemWith, sameDetails, squareName, toFlavor, toModifier, type FlavorDetails, type FlavorList } from './flavors.ts';
import { readSnapshot, refresh, type Db, type RefreshOptions } from './snapshot.ts';
import type { CatalogObject } from './menus.ts';

export interface FlavorEdit {
  /** Missing for a new flavor. */
  id?: string;
  flavor: FlavorDetails;
  /** What the form opened with, so a change made in Square meanwhile isn't written over. */
  was?: FlavorDetails;
  /** A new photo, null to take it off, or undefined to leave it. */
  photo?: PhotoFile | null;
}

async function withDefinitions(access: SquareAccess, held: FlavorList, flavors: FlavorDetails[]): Promise<FlavorList> {
  const missing = missingDefinitions(held.definitions, flavors);
  if (!missing.length) return held;
  const saved = await writeFlavors(access, missing, held);
  return { ...held, definitions: [...new Map([...held.definitions, ...saved].filter(({ type }) => type === 'CUSTOM_ATTRIBUTE_DEFINITION').map((object) => [object.id, object])).values()] };
}

/** Square answers with what it holds now. If that isn't what was sent, say so instead of "Saved". */
function check(saved: CatalogObject[], wanted: FlavorDetails[], { definitions }: FlavorList) {
  const now = saved.filter(({ type }) => type === 'MODIFIER').map((modifier) => toFlavor(modifier, definitions));
  for (const flavor of wanted) if (!now.some((one) => sameDetails(one, flavor))) throw new Error(`Square didn’t keep everything you entered for ${squareName(flavor)}. Check it below.`);
}

/** Writes, then reads Square again even if the write failed part way. Gives the new snapshot. */
async function thenRefresh(db: Db, access: SquareAccess, options: RefreshOptions | undefined, work: () => Promise<string[]>) {
  let settled: string[] = [];
  try {
    settled = await work();
  } catch (error) {
    await refresh(db, access, options);
    throw error;
  }
  return refresh(db, access, { ...options, settled });
}

export async function saveFlavor(db: Db, access: SquareAccess, { id, flavor, was, photo }: FlavorEdit, options?: RefreshOptions) {
  return thenRefresh(db, access, options, async () => {
    const read = await readFlavorList(access, (await readSnapshot(db)).place);
    const existing = id ? modifiersOf(read.list).find((modifier) => modifier.id === id) : undefined;
    if (id && !existing) throw new Error('This flavor isn’t in Square any more.');
    if (existing && was && !sameDetails(toFlavor(existing, read.definitions), was)) throw new SquareConflict('Someone changed this flavor in Square while you had it open. Look at it again, then save.');
    const problem = problemWith(flavor, id, read);
    if (problem) throw new Error(problem);
    const held = await withDefinitions(access, read, [flavor]);
    const image = photo ? await uploadPhoto(access, squareName(flavor), photo) : photo;
    const saved = await writeFlavors(access, [toModifier(flavor, held, existing, image)], held, image ? [image] : []);
    check(saved, [flavor], held);
    return saved.map((object) => object.id);
  });
}

/**
 * Allergens that went missing in Square. Putting them back writes them there again; saying they were
 * taken off on purpose lets Square's list stand. Either way someone here has looked.
 */
export async function settleAllergens(db: Db, access: SquareAccess, ids: string[], putBack: boolean, options?: RefreshOptions) {
  if (!putBack) return refresh(db, access, { ...options, settled: ids });
  return thenRefresh(db, access, options, async () => {
    const { place, flavors } = await readSnapshot(db);
    const read = await readFlavorList(access, place);
    const lost = flavors.filter((flavor) => flavor.lost && ids.includes(flavor.id));
    const pairs = lost.flatMap((flavor) => {
      const existing = modifiersOf(read.list).find(({ id }) => id === flavor.id);
      if (!existing) return [];
      const now = toFlavor(existing, read.definitions);
      return [{ existing, flavor: { ...now, allergens: [...new Set([...now.allergens, ...flavor.lost!])] } }];
    });
    if (!pairs.length) return [];
    const held = await withDefinitions(access, read, pairs.map(({ flavor }) => flavor));
    check(await writeFlavors(access, pairs.map(({ flavor, existing }) => toModifier(flavor, held, existing)), held), pairs.map(({ flavor }) => flavor), held);
    return pairs.map(({ flavor }) => flavor.id);
  });
}
