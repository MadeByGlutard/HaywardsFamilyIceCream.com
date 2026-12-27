/**
 * The Flavors content type in EmDash: a copy of Square's list for staff to edit, and nothing else reads
 * it. Square wins. Its changes are copied here, over anything staff have typed in the same box, and
 * an entry is published only once Square has saved it. Pages read the snapshot, never this.
 */
import { byName } from "../lib/catalog-text.ts";
import type { PhotoFile, SquareAccess } from "./api.ts";
import { saveFlavor, settleDeleted } from "./edit.ts";
import { nameKey, PLAIN, squareName, tidy, type Flavor, type FlavorDetails } from "./flavors.ts";
import { readSnapshot, refresh, type Db, type RefreshOptions } from "./snapshot.ts";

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
  /** EmDash's mark of this exact state, drafts included: a write that carries it fails if anyone saved since. */
  rev: string;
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
  /** Staff's draft, while Square's changes go in under it: what was `live` then, and `at`. Kept until it's back on top. */
  held?: { draft: FlavorData; live: FlavorData; at: string };
}

/** Writing entries, through EmDash (entries.ts). With a `rev`, a write fails if someone saved the entry since. */
export interface Entries {
  create(data: FlavorData): Promise<string>;
  /** Makes these the entry's fields, published or not, with no changes waiting. Gives the new `rev`. */
  settle(
    id: string,
    live: FlavorData,
    published: boolean,
    rev?: string,
  ): Promise<string | undefined>;
  /** Unpublished changes on top. */
  stage(id: string, draft: FlavorData, rev?: string): Promise<void>;
}

/** Longer than a publish may take (SQUARE_MS in src/admin/plugin.ts). */
const BUSY_MS = 150_000;

/** A first copy of the whole list takes a few turns. */
const MOST_AT_ONCE = 20;

/** One copy at a time, or two would each make an entry for the same flavor. A copy that dies lets go after this. */
const LOCK_MS = 60_000;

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

export async function readEntries(db: Db, id?: string): Promise<FlavorEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.status, e.version, e.updated_at, ${FIELDS.map((field) => `e.${field}`).join(", ")}, r.data AS draft
       FROM ec_${COLLECTION} e LEFT JOIN revisions r ON r.id = e.draft_revision_id
       WHERE e.deleted_at IS NULL AND e.id = COALESCE(?, e.id) ORDER BY e.id`,
    )
    .bind(id ?? null)
    .all<Record<string, unknown>>();

  return results.map((row) => {
    const live = toData(row);

    return {
      id: row.id as string,
      published: row.status === "published",
      at: row.updated_at as string,
      rev: btoa(`${row.version}:${row.updated_at}`),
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

/** Staff's changes to an entry, on top of what Square has now. In a box both changed, Square wins. */
function onTop(live: FlavorData, { draft, live: was }: Pick<FlavorEntry, "draft" | "live">) {
  const theirs = changes(live, was);
  const ours = changes(draft, was).filter((field) => !theirs.includes(field));

  const merged: FlavorData = {
    ...live,
    ...Object.fromEntries(ours.map((field) => [field, draft[field]])),
  };

  // Square's list is newer, but an allergen someone has just ticked here is never dropped for it.
  if (theirs.includes("allergens")) {
    const ticked = listed(draft.allergens).filter((name) => !listed(was.allergens).includes(name));
    merged.allergens = { contains: [...new Set([...listed(live.allergens), ...ticked])] };
  }

  return merged;
}

/** An entry that was never linked to a flavor: all it says is staff's, but an empty box says nothing. */
function adopted(live: FlavorData, { draft }: FlavorEntry): FlavorData {
  const ours = FIELDS.filter((field) => said(field, draft));

  return {
    ...live,
    ...Object.fromEntries(ours.map((field) => [field, draft[field]])),
    allergens: { contains: [...new Set([...listed(live.allergens), ...listed(draft.allergens)])] },
  };
}

/** Makes an entry say what Square does, with staff's changes back on top, whatever interrupts it. */
async function settle(
  db: Db,
  entries: Entries,
  entry: FlavorEntry,
  live: FlavorData,
  isPublished: boolean,
  link: Link,
  draft: FlavorData,
) {
  const { id, at, rev } = entry;
  const waiting = !!changes(draft, live).length;
  if (waiting) await writeLink(db, id, { ...link, held: { draft, live, at } });

  const settled = await entries.settle(id, live, isPublished, rev);

  if (waiting) {
    const { allergens } = draft;

    // Unticked by hand before, so still by hand.
    const byHand = allergens?.at === at && {
      allergens: { ...allergens, at: (await lastSettled(db, id)) ?? undefined },
    };

    await entries.stage(id, { ...draft, ...byHand }, settled);
  }

  await writeLink(db, id, link);
}

/** An entry as staff left it, also when the last copy stopped before it put their draft back. */
function asLeft(entry: FlavorEntry, link?: Link): FlavorEntry {
  const { held } = link ?? {};
  if (!held) return entry;

  // Someone has saved it since: theirs is the newer one, and has the rest of the form in it.
  const isOurs =
    !changes(entry.draft, entry.live).length || !changes(entry.draft, held.live).length;

  return isOurs ? { ...entry, draft: held.draft, live: held.live, at: held.at } : entry;
}

type Work = { name: string; run: () => Promise<void> };

/** What there is to do for the entries to match Square's list, as last read. */
async function plan(db: Db, entries: Entries): Promise<Work[]> {
  const [{ flavors }, rows, links] = await Promise.all([
    readSnapshot(db),
    readEntries(db),
    readLinks(db),
  ]);

  const ids = new Set(flavors.map(({ id }) => id));
  const seen = new Set<string>();
  const todo: Work[] = [];

  /** The entry again, just before it's written: someone may have saved it, or be publishing it, by now. */
  const now = async (id: string) => {
    const [[entry], link] = [await readEntries(db, id), (await readLinks(db)).get(id)];

    return entry && !isBusy(link) ? { entry, link } : undefined;
  };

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
    const row = entryOf(flavor);
    const link = row && links.get(row.id);
    if (row) seen.add(row.id);
    if (isBusy(link)) continue;

    const isKnown = (held?: Link) => inSquare(held) && held.square === flavor.id;

    const isSame =
      row &&
      isKnown(link) &&
      !link?.held &&
      row.published === !flavor.hidden &&
      !changes(fromSquare(flavor, link, row.live), row.live).length;

    if (isSame) continue;

    todo.push({
      name: squareName(flavor),
      run: async () => {
        const next = { square: flavor.id, photo: flavor.photo?.id };

        if (!row) {
          const id = await entries.create(fromSquare(flavor));
          const [made] = await readEntries(db, id);
          const live = fromSquare(flavor);

          return settle(db, entries, made, live, !flavor.hidden, next, live);
        }

        const held = await now(row.id);
        if (!held) return;

        const known = isKnown(held.link) ? held.link : undefined;
        const live = fromSquare(flavor, known, held.entry.live);
        const left = asLeft(held.entry, held.link);
        const draft = held.link?.square ? onTop(live, left) : adopted(live, left);
        await settle(db, entries, held.entry, live, !flavor.hidden, next, draft);
      },
    });
  }

  // Deleted in Square: off the site there and then, and a draft here until someone puts it back or bins it.
  for (const row of rows) {
    if (seen.has(row.id) || !inSquare(links.get(row.id)) || isBusy(links.get(row.id))) continue;

    todo.push({
      name: row.live.name,
      run: async () => {
        const held = await now(row.id);
        if (!held?.link) return;

        const { held: _, ...link } = held.link;
        const { draft } = asLeft(held.entry, held.link);
        const next = { ...link, deleted: true };
        await settle(db, entries, held.entry, held.entry.live, false, next, draft);
      },
    });
  }

  return todo;
}

const LOCK = "plugin_id = 'haywards-admin' AND collection = 'square' AND id = 'copying'";

/** Runs `work` unless another copy is under way. */
async function alone<T>(db: Db, work: () => Promise<T>): Promise<T | undefined> {
  const until = JSON.stringify({ until: Date.now() + LOCK_MS, by: crypto.randomUUID() });

  const { meta } = await db
    .prepare(`
  INSERT INTO _plugin_storage (plugin_id, collection, id, data) VALUES ('haywards-admin', 'square', 'copying', ?)
  ON CONFLICT (plugin_id, collection, id) DO UPDATE SET data = excluded.data
  WHERE json_extract(data, '$.until') < ?
`)
    .bind(until, Date.now())
    .run();

  if (!meta.changes) return undefined;

  try {
    return await work();
  } finally {
    await db.prepare(`DELETE FROM _plugin_storage WHERE ${LOCK} AND data = ?`).bind(until).run();
  }
}

export interface Copied {
  /** How many are left for next time. */
  left: number;
  /** Flavors EmDash wouldn't take, or that someone was saving just then. The rest are copied all the same. */
  failed: string[];
}

/**
 * Copies Square's list, as last read, to the entries. A box that changed in Square changes here, in the
 * entry and in its draft; what else staff have typed in the draft stays.
 */
export async function copyFlavors(db: Db, entries: Entries, most = MOST_AT_ONCE): Promise<Copied> {
  const copied = await alone(db, async () => {
    const stop = Date.now() + LOCK_MS / 2;
    const failed = new Set<string>();
    let done = 0;

    // Looks again when it's through: Square may have been read again meanwhile, by someone who found this at work.
    for (;;) {
      const todo = (await plan(db, entries)).filter(({ name }) => !failed.has(name));
      if (!todo.length) return { left: 0, failed: [...failed] };

      for (const { name, run } of todo) {
        if (done >= most || Date.now() > stop)
          return {
            left: todo.length - todo.findIndex((one) => one.name === name),
            failed: [...failed],
          };

        done++;

        await run().catch((error) => {
          failed.add(name);
          console.error(`[square] couldn’t copy ${name}:`, error);
        });
      }
    }
  });

  return copied ?? { left: 1, failed: [] };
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

  if (link.held)
    throw new Error("This flavor was just being brought up to date with Square. Try again.");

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

/** Reads Square again, and lets go of flavors deleted there whose entries are in Trash here. */
export async function readSquare(db: Db, access: SquareAccess, options: RefreshOptions = {}) {
  const [rows, links] = await Promise.all([readEntries(db), readLinks(db)]).catch(
    // No Flavors content type yet.
    () => [[], new Map<string, Link>()] as const,
  );

  const here = new Set(rows.map(({ id }) => id));
  const binned = [...links].filter(([id, link]) => link.deleted && !here.has(id));
  const settled = binned.map(([, { square }]) => ({ id: square!, allergens: [] }));
  const snapshot = await refresh(db, access, settled.length ? { ...options, settled } : options);

  for (const [id, { square }] of binned)
    if (!snapshot.deleted?.some((flavor) => flavor.id === square)) await removeLink(db, id);

  return snapshot;
}

/** Notes when an allergen was unticked, so publishing can tell that from an old version without it. */
export async function stampRemoved(db: Db, id: string, allergens: unknown) {
  const value = allergens as Contains | null | undefined;
  if (!value?.removed?.length || value.at) return;

  return { ...value, at: (await lastSettled(db, id)) ?? undefined };
}
