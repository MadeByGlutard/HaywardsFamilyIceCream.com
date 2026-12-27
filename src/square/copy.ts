/**
 * The Flavors content type in EmDash: a copy of Square's list for staff to edit, and nothing else reads
 * it. Square wins. Its changes are copied here, over anything staff have typed in the same box, and
 * an entry is published only once Square has saved it. Pages read the snapshot, never this.
 */
import { byName } from "../lib/catalog-text.ts";
import type { PhotoFile, SquareAccess } from "./api.ts";
import { saveFlavor, settleDeleted } from "./edit.ts";
import { nameKey, PLAIN, tidy, type Flavor, type FlavorDetails } from "./flavors.ts";
import { readSnapshot, type Db, type RefreshOptions } from "./snapshot.ts";

export const COLLECTION = "flavors";

/** The Contains box. `removed` is what someone unticked by hand, since the entry was as it was `at`. */
export interface Contains {
  contains: string[];
  removed?: string[];
  at?: string;
}

/** EmDash's own value for an image: one from its library, or an address. */
export interface Photo {
  id: string;
  provider?: string;
  src?: string;
}

/** The content type's fields. */
export interface FlavorData {
  name: string;
  type: string;
  description: string;
  allergens: Contains | null;
  half_gallon: boolean;
  photo: Photo | null;
}

/** An entry: `live` is what Square had when it was last copied, `draft` is with staff's changes. */
export interface FlavorEntry {
  id: string;
  published: boolean;
  /** Moves whenever `live` does, and not for a draft. */
  at: string;
  live: FlavorData;
  draft: FlavorData;
}

/** Which flavor in Square an entry is. Kept outside the entry, because Duplicate copies every field. */
export interface Link {
  square?: string;
  /** The ID in Square of the photo the entry shows. */
  photo?: string;
  /** No longer in Square. */
  deleted?: boolean;
  /** Being published until then, so a reading of Square leaves it alone. */
  busy?: number;
}

/** Writing entries, through EmDash (entries.ts). */
export interface Entries {
  create(data: FlavorData): Promise<string>;
  /** Makes these the entry's fields, published or not, with no changes waiting. */
  settle(id: string, live: FlavorData, published: boolean): Promise<void>;
  /** Unpublished changes on top. */
  stage(id: string, draft: FlavorData): Promise<void>;
}

const BUSY_MS = 60_000;

/** A first copy of the whole list takes a few turns. */
const MOST_AT_ONCE = 20;

const FIELDS = ["name", "type", "description", "allergens", "half_gallon", "photo"] as const;

const LINKS = "plugin_id = 'haywards-admin' AND collection = 'links'";

export async function readLinks(db: Db) {
  const { results } = await db
    .prepare(`SELECT id, data FROM _plugin_storage WHERE ${LINKS}`)
    .all<{ id: string; data: string }>();

  return new Map(results.map(({ id, data }) => [id, JSON.parse(data) as Link]));
}

export const writeLink = (db: Db, id: string, link: Link) =>
  db
    .prepare(`
  INSERT INTO _plugin_storage (plugin_id, collection, id, data) VALUES ('haywards-admin', 'links', ?, ?)
  ON CONFLICT (plugin_id, collection, id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')
`)
    .bind(id, JSON.stringify(link))
    .run();

const removeLink = (db: Db, id: string) =>
  db.prepare(`DELETE FROM _plugin_storage WHERE ${LINKS} AND id = ?`).bind(id).run();

/** Published, or about to be: there's nothing more for a reading of Square to wait for. */
export async function published(db: Db, id: string) {
  const link = (await readLinks(db)).get(id);
  if (link?.busy) await writeLink(db, id, { ...link, busy: undefined });
}

const inSquare = (link?: Link): link is Link & { square: string } =>
  !!link?.square && !link.deleted;

const isBusy = (link?: Link) => (link?.busy ?? 0) > Date.now();

const parsed = (value: unknown) => (typeof value === "string" ? JSON.parse(value) : value) ?? null;

/** Fields as a column or a saved version holds them. */
const toData = (row: Record<string, unknown>): FlavorData => ({
  name: String(row.name ?? ""),
  type: String(row.type ?? ""),
  description: String(row.description ?? ""),
  allergens: parsed(row.allergens),
  half_gallon: !!row.half_gallon,
  photo: parsed(row.photo),
});

export async function readEntries(db: Db): Promise<FlavorEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.status, e.updated_at, ${FIELDS.map((field) => `e.${field}`).join(", ")}, r.data AS draft
       FROM ec_${COLLECTION} e LEFT JOIN revisions r ON r.id = e.draft_revision_id
       WHERE e.deleted_at IS NULL ORDER BY e.id`,
    )
    .all<Record<string, unknown>>();

  return results.map((row) => {
    const live = toData(row);

    return {
      id: row.id as string,
      published: row.status === "published",
      at: row.updated_at as string,
      live,
      draft: row.draft ? toData({ ...row, ...JSON.parse(row.draft as string) }) : live,
    };
  });
}

const lastSettled = (db: Db, id: string) =>
  db
    .prepare(`SELECT updated_at FROM ec_${COLLECTION} WHERE id = ?`)
    .bind(id)
    .first<string>("updated_at");

const listed = (allergens: Contains | null) => allergens?.contains ?? [];

const photoKey = (photo: Photo | null) => photo && (photo.src || photo.id);

/** One field as text to compare: only what says something different counts as a change. */
function said(field: (typeof FIELDS)[number], data: FlavorData): string {
  if (field === "allergens") return listed(data.allergens).toSorted().join("\n");
  if (field === "photo") return photoKey(data.photo) ?? "";

  return tidy(String(data[field]));
}

const changes = (a: FlavorData, b: FlavorData) =>
  FIELDS.filter((field) => said(field, a) !== said(field, b));

/** A photo already here stays as it is here. */
function photoFrom({ photo }: Flavor, link?: Link, live?: FlavorData): Photo | null {
  if (live && link?.photo === photo?.id) return live.photo;

  return photo?.url ? { provider: "external", id: "", src: photo.url } : null;
}

/** A flavor in Square as the entry's fields. */
const fromSquare = (flavor: Flavor, link?: Link, live?: FlavorData): FlavorData => ({
  name: flavor.name,
  type: flavor.type,
  description: flavor.description,
  allergens: { contains: flavor.allergens },
  half_gallon: flavor.halfGallon,
  photo: photoFrom(flavor, link, live),
});

/** What the entry would have Square say. */
const toDetails = (data: FlavorData, hidden: boolean): FlavorDetails => ({
  name: tidy(data.name),
  type: data.type.trim() || PLAIN,
  description: data.description.trim(),
  allergens: [...new Set(listed(data.allergens))],
  halfGallon: data.half_gallon,
  hidden,
});

/** Puts staff's changes back on an entry that has just been settled, if any still differ. */
async function stageAgain(
  db: Db,
  entries: Entries,
  { id, at }: FlavorEntry,
  draft: FlavorData,
  live: FlavorData,
) {
  if (!changes(draft, live).length) return;

  const { allergens } = draft;

  await entries.stage(id, {
    ...draft,
    // Unticked by hand before, so still by hand.
    allergens:
      allergens?.at === at
        ? { ...allergens, at: (await lastSettled(db, id)) ?? undefined }
        : allergens,
  });
}

/**
 * Copies Square's list, as last read, to the entries. A box that changed in Square changes here, in the
 * entry and in its draft; what else staff have typed in the draft stays. Gives how many are left for next time.
 */
export async function copyFlavors(db: Db, entries: Entries, most = MOST_AT_ONCE): Promise<number> {
  const [{ flavors }, rows, links] = await Promise.all([
    readSnapshot(db),
    readEntries(db),
    readLinks(db),
  ]);

  const ids = new Set(flavors.map(({ id }) => id));
  const seen = new Set<string>();
  const todo: (() => Promise<void>)[] = [];

  const entryOf = (flavor: Flavor) => {
    const is = (row: FlavorEntry) => links.get(row.id)?.square === flavor.id;

    // Made here a moment ago, or deleted in Square and made again there: known by its name.
    const isNamed = ({ id, live, draft }: FlavorEntry) =>
      !ids.has(links.get(id)?.square ?? "") &&
      [live, draft].some((data) => nameKey(toDetails(data, false)) === nameKey(flavor));

    return rows.find(is) ?? rows.find((row) => !seen.has(row.id) && isNamed(row));
  };

  // EmDash lists what changed last first, so a first copy from Z to A reads A to Z.
  for (const flavor of byName(flavors).toReversed()) {
    const entry = entryOf(flavor);
    const link = entry && links.get(entry.id);
    if (entry) seen.add(entry.id);
    if (isBusy(link)) continue;

    const known = inSquare(link) && link.square === flavor.id;
    const live = fromSquare(flavor, known ? link : undefined, entry?.live);
    const changed = entry ? changes(live, entry.live) : FIELDS;
    if (known && !changed.length && entry!.published === !flavor.hidden) continue;

    todo.push(async () => {
      const id = entry?.id ?? (await entries.create(live));
      if (!known) await writeLink(db, id, { square: flavor.id });

      await entries.settle(id, live, !flavor.hidden);
      await writeLink(db, id, { square: flavor.id, photo: flavor.photo?.id });

      if (known) {
        const theirs = Object.fromEntries(changed.map((field) => [field, live[field]]));
        await stageAgain(db, entries, entry!, { ...entry!.draft, ...theirs }, live);
      }
    });
  }

  // Deleted in Square: off the site there and then, and a draft here until someone puts it back or bins it.
  for (const entry of rows) {
    const link = links.get(entry.id);
    if (seen.has(entry.id) || !inSquare(link) || isBusy(link)) continue;

    todo.push(async () => {
      await entries.settle(entry.id, entry.live, false);
      await writeLink(db, entry.id, { ...link, deleted: true });
      await stageAgain(db, entries, entry, entry.draft, entry.live);
    });
  }

  for (const work of todo.slice(0, most)) await work();

  return Math.max(0, todo.length - most);
}

async function find(db: Db, id: string) {
  const [snapshot, rows, links] = await Promise.all([
    readSnapshot(db),
    readEntries(db),
    readLinks(db),
  ]);

  const entry = rows.find((row) => row.id === id);
  if (!entry) throw new Error("This flavor isn’t here any more.");

  const link = links.get(id) ?? {};
  const lost = snapshot.flavors.find((flavor) => flavor.id === link.square)?.lost ?? [];
  const was = toDetails(entry.live, !entry.published);

  return {
    snapshot,
    entry,
    link,
    /** What Square itself should have, unless someone has changed it there since. */
    was: { ...was, allergens: was.allergens.filter((name) => !lost.includes(name)) },
  };
}

/** Marks an entry as being published while `work` runs. If that fails, a reading of Square may have it at once. */
async function whileBusy<T>(db: Db, id: string, link: Link, work: () => Promise<T>) {
  await writeLink(db, id, { ...link, busy: Date.now() + BUSY_MS });

  return work().catch(async (error) => {
    await writeLink(db, id, link);
    throw error;
  });
}

/**
 * Before an entry is published: saves its draft in Square, on the site. Throws, in words, if Square refuses,
 * doesn't answer, or has changed since; the draft then stays a draft.
 */
export async function publishFlavor(
  db: Db,
  access: SquareAccess,
  id: string,
  readPhoto: (photo: Photo) => Promise<PhotoFile>,
  options?: RefreshOptions,
) {
  const { snapshot, entry, link, was } = await find(db, id);
  const { live, draft } = entry;

  if (inSquare(link)) {
    // A missing list is a mistake, never "contains nothing".
    if (!draft.allergens)
      throw new Error("The allergens didn’t come through. Check Contains and try again.");

    // An old version brought back, say. Taking an allergen off is only ever done by hand.
    const byHand = draft.allergens.at === entry.at ? (draft.allergens.removed ?? []) : [];

    const dropped = listed(live.allergens).filter(
      (name) => !listed(draft.allergens).includes(name) && !byHand.includes(name),
    );

    if (dropped.length)
      throw new Error(
        `This version doesn’t list ${dropped.join(" and ").toLowerCase()}, which the flavor contains now. Tick it under Contains. If it really should go, tick it, then untick it.`,
      );
  }

  await whileBusy(db, id, link, async () => {
    let square = inSquare(link) ? link.square : undefined;
    const gone = link.deleted && snapshot.deleted?.find((flavor) => flavor.id === link.square);

    // Deleted there: made again as it last was, with its photo, and then as the draft has it.
    if (gone) {
      const { flavors } = await settleDeleted(db, access, gone.id, true, options);
      square = flavors.find((flavor) => nameKey(flavor) === nameKey(gone))?.id;
    }

    const photo = () => {
      if (photoKey(draft.photo) === photoKey(square ? live.photo : null)) return undefined;

      return draft.photo ? readPhoto(draft.photo) : null;
    };

    const { flavors } = await saveFlavor(
      db,
      access,
      {
        id: square,
        flavor: toDetails(draft, false),
        was: inSquare(link) ? was : undefined,
        seen: listed(live.allergens),
        photo: await photo(),
      },
      options,
    );

    const saved = flavors.find((flavor) =>
      square ? flavor.id === square : nameKey(flavor) === nameKey(toDetails(draft, false)),
    );

    if (saved)
      await writeLink(db, id, {
        square: saved.id,
        photo: saved.photo?.id,
        busy: Date.now() + BUSY_MS,
      });
  });
}

/** Before an entry is unpublished: takes the flavor off the site in Square ("hidden online"), as it is there. */
export async function hideFlavor(
  db: Db,
  access: SquareAccess,
  id: string,
  options?: RefreshOptions,
) {
  const { link, was } = await find(db, id);
  if (!inSquare(link)) return;

  await whileBusy(db, id, link, () =>
    saveFlavor(db, access, { id: link.square, flavor: { ...was, hidden: true }, was }, options),
  );
}

/** Flavors are never deleted in Square from here, so one that's there can't go to Trash. */
export const canTrash = async (db: Db, id: string) => !inSquare((await readLinks(db)).get(id));

/** After an entry goes to Trash: a flavor deleted in Square is let go of. */
export async function forgetFlavor(
  db: Db,
  access: () => Promise<SquareAccess>,
  id: string,
  options?: RefreshOptions,
) {
  const link = (await readLinks(db)).get(id);
  if (!link) return;

  await removeLink(db, id);
  if (link.square) await settleDeleted(db, await access(), link.square, false, options);
}

/** Notes when an allergen was unticked, so publishing can tell that from an old version without it. */
export async function stampRemoved(db: Db, id: string, allergens: unknown) {
  const value = allergens as Contains | null | undefined;
  if (!value?.removed?.length || value.at) return;

  return { ...value, at: (await lastSettled(db, id)) ?? undefined };
}
