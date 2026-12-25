/**
 * What the site last read from Square: both menus and every flavor, in one record. Pages, the admin
 * and Tub counts all read this and never call Square. It has two halves, menus and flavors. Each is
 * replaced only by a complete, valid reading, so a mistake or an outage in Square leaves the last
 * good one on the site.
 *
 * seed/square.json is the first one, read when the site was built. It stands until Square is connected.
 */
import starting from "../../seed/square.json" with { type: "json" };
import { SQUARE_TAG } from "../lib/cache.ts";
import {
  readCatalog,
  readFlavorList,
  readPhotos,
  type ListPlace,
  type SquareAccess,
} from "./api.ts";
import {
  deletedFlavors,
  keepAllergens,
  toFlavors,
  type Flavor,
  type KnownAllergens,
  type Settled,
} from "./flavors.ts";
import { buildMenus, partsOf, type MenuPick, type PartPick, type SquareMenu } from "./menus.ts";

export interface Snapshot {
  /** When the reading began. One that began earlier never replaces one that began later. */
  at: string;
  menus: SquareMenu[];
  /** What Schedule and Pages can choose from: Square's latest, even while the site keeps older menus. */
  choices: { menus: MenuPick[]; parts: ReturnType<typeof partsOf> };
  flavors: Flavor[];
  known: KnownAllergens[];
  /** Deleted in Square, and nobody here has said that's right yet. Not on the site. */
  deleted?: Flavor[];
  place: ListPlace;
  /** What went wrong the last time, if anything. */
  errors: string[];
  /** What staff may want to put right in Square. */
  notes: string[];
}

export type Db = Pick<D1Database, "prepare">;

const STORE = "plugin_id = 'haywards-admin' AND collection = 'square'";

/** Records in the plugin's storage in EmDash's database. No form or route writes here directly. */
export async function readRecord<T>(db: Db, id: string): Promise<T | undefined> {
  const data = await db
    .prepare(`SELECT data FROM _plugin_storage WHERE ${STORE} AND id = ?`)
    .bind(id)
    .first<string>("data");

  return data ? JSON.parse(data) : undefined;
}

export const writeRecord = (db: Db, id: string, data: object) =>
  db
    .prepare(`
  INSERT INTO _plugin_storage (plugin_id, collection, id, data) VALUES ('haywards-admin', 'square', ?, ?)
  ON CONFLICT (plugin_id, collection, id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')
`)
    .bind(id, JSON.stringify(data))
    .run();

/** `read` is false while this is still the one the site was built with. */
export async function readSnapshot(db: Db): Promise<Snapshot & { read: boolean }> {
  const stored = await readRecord<Snapshot>(db, "snapshot");

  return { ...(stored ?? (starting as unknown as Snapshot)), read: !!stored };
}

/** The parts of Square's menus that published pages show. */
async function readPicks(db: Db): Promise<PartPick[]> {
  const { results } = await db
    .prepare(
      "SELECT square_part FROM ec_site_pages WHERE status = 'published' AND deleted_at IS NULL AND square_part IS NOT NULL",
    )
    .all<{ square_part: string }>();

  return results
    .map(({ square_part }) => JSON.parse(square_part) as PartPick | null)
    .filter((pick) => pick !== null);
}

/** Saves over the snapshot `next` was worked out from. False if another run has replaced that one since. */
async function replace(db: Db, before: { at: string; read: boolean }, next: Snapshot) {
  if (!before.read)
    await db
      .prepare(
        "INSERT INTO _plugin_storage (plugin_id, collection, id, data) VALUES ('haywards-admin', 'square', 'snapshot', ?) ON CONFLICT DO NOTHING",
      )
      .bind(JSON.stringify(before))
      .run();

  const { meta } = await db
    .prepare(
      `UPDATE _plugin_storage SET data = ?, updated_at = datetime('now') WHERE ${STORE} AND id = 'snapshot' AND json_extract(data, '$.at') = ?`,
    )
    .bind(JSON.stringify(next), before.at)
    .run();

  return meta.changes > 0;
}

/** Drops cached pages that show anything from Square. Local workerd has no purge(). */
export async function purgePages() {
  const { cache } = (await import("cloudflare:workers")) as any;
  const result = await cache?.purge?.({ tags: [SQUARE_TAG] });
  if (result?.success === false)
    throw new Error(
      "Cloudflare didn’t clear the saved pages, so some may show the old menu until the next check.",
    );
}

/** A promise's value, or what went wrong in words. */
const outcome = <T>(
  work: () => T | Promise<T>,
): Promise<{ value: T; error?: undefined } | { value?: undefined; error: string }> =>
  (async () => ({ value: await work() }))().catch((error) => ({
    error: error instanceof Error ? error.message : String(error),
  }));

export interface RefreshOptions {
  purge?: () => Promise<void>;
  /** What someone here has just decided. Given at all, even empty, Square is read again whoever else is reading it. */
  settled?: Settled[];
}

/** One reading of Square, start to finish. Never throws for Square's sake: what went wrong is in `errors`. */
export async function refresh(
  db: Db,
  access: SquareAccess,
  { purge = purgePages, settled }: RefreshOptions = {},
): Promise<Snapshot> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const at = new Date().toISOString();
    const { place } = await readSnapshot(db);

    const [catalog, flavors] = await Promise.all([
      outcome(() => readCatalog(access)),
      outcome(async () => {
        const held = await readFlavorList(access, place);
        const list = toFlavors(held);

        const photos = await readPhotos(
          access,
          list.flatMap(({ photo }) => photo?.id ?? []),
        );

        return {
          held,
          list: list.map((flavor) =>
            flavor.photo
              ? { ...flavor, photo: { id: flavor.photo.id, url: photos.get(flavor.photo.id) } }
              : flavor,
          ),
        };
      }),
    ]);

    // Worked out from the snapshot as it is now: another run, or a change made here, may have finished meanwhile.
    const before = await readSnapshot(db);

    if (before.read && before.at >= at) {
      if (!settled) return before;

      continue;
    }

    const built =
      catalog.error === undefined
        ? await outcome(async () => buildMenus(catalog.value!, await readPicks(db)))
        : catalog;

    const menuErrors = built.value ? built.value.missing : [built.error];
    const { read: _, ...last } = before;

    const next: Snapshot = {
      ...last,
      at,
      notes: [],
      errors: [...new Set([...menuErrors, flavors.error].filter((error) => error !== undefined))],
    };

    if (built.value) {
      const { menus, notes } = built.value;

      next.choices = {
        menus: menus.map(({ id, name }) => ({ id, name })),
        parts: partsOf(menus),
      };

      if (!menuErrors.length) Object.assign(next, { menus, notes });
    }

    if (flavors.value) {
      const { held, list } = flavors.value;

      Object.assign(next, keepAllergens(list, before.known, settled), {
        deleted: deletedFlavors(before.flavors, before.deleted ?? [], list, settled),
        place: { list: held.list.id, definitions: held.definitions.map(({ id }) => id) },
      });
    }

    if (!(await replace(db, before, next))) continue;

    // After trouble, clear the pages even if nothing changed since: that may be what failed.
    if (
      before.errors.length ||
      JSON.stringify([before.menus, before.flavors]) !== JSON.stringify([next.menus, next.flavors])
    ) {
      const { error } = await outcome(purge);

      if (error) {
        next.errors.push(error);
        await replace(db, { at, read: true }, next);
      }
    }

    for (const error of next.errors) console.error("[square]", error);

    return next;
  }

  throw new Error("Others were changing this at the same moment. Try again.");
}
