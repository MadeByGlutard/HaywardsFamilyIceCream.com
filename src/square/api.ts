/**
 * Square's API: reading the catalog, writing flavors and nothing else, and the check that a webhook
 * really came from Square. Nothing from EmDash, so tests can use it.
 */
import { onlyFlavors, pickFlavorList, toFlavors, type FlavorList } from "./flavors.ts";
import { buildMenus, type CatalogObject } from "./menus.ts";

export interface SquareApp {
  appId: string;
  appSecret: string;
}

export interface SquareAccess extends SquareApp {
  /** Square's code-flow refresh tokens don't expire and can be reused. */
  refreshToken: string;
}

const READ = ["ITEMS_READ"];

/** Covers every item and price in Square: see onlyFlavors(). Asked for only at the moment of a write. */
const EDIT = ["ITEMS_READ", "ITEMS_WRITE"];

const SQUARE = "https://connect.squareup.com";
const VERSION = "2026-11-18";
const TIMEOUT_MS = 20_000;
const MAX_PAGES = 20;

/** Down, or too slow to answer. */
export class SquareUnreachable extends Error {
  constructor() {
    super("Square isn’t answering right now.");
  }
}

/** Set when the site is built (astro.config.mjs): on for previews, so they can't reach Square whatever they're given. */
export const STAND_IN = typeof __SQUARE_STAND_IN__ !== "undefined" && __SQUARE_STAND_IN__;

async function post(path: string, body: unknown, token?: string) {
  if (STAND_IN) return (await import("./stand-in.ts")).answer(path, body);

  const response = await fetch(`${SQUARE}${path}`, {
    method: "POST",
    headers: {
      ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      "Square-Version": VERSION,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body instanceof FormData ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => {
    throw new SquareUnreachable();
  });

  if (response.status >= 500) throw new SquareUnreachable();

  const json = (await response.json().catch(() => ({}))) as any;

  return { status: response.status, ok: response.ok && !json.errors?.length, json };
}

/** Square's own words for a failure, never what was sent. */
const reason = (what: string, { status, json }: { status: number; json: any }) =>
  new Error(
    status === 401
      ? "Square no longer accepts this connection. Reconnect it under Menu & flavors, Square."
      : `${what}: ${status} ${json.errors?.map((error: any) => error.detail || error.code).join("; ") || json.message || ""}`.trim(),
  );

/**
 * Access tokens are kept in memory only, never in the database (or in a backup). They last a day
 * and a new one costs one request, so there is nothing to renew on a schedule.
 */
const cached = new Map<string, { from: string; token: string; until: number }>();

async function accessToken(access: SquareAccess, scopes: string[], fresh = false) {
  const from = `${access.appId} ${access.refreshToken}`;
  const last = cached.get(scopes.join());
  if (!fresh && last?.from === from && last.until > Date.now()) return last.token;

  cached.delete(scopes.join());

  const result = await post("/oauth2/token", {
    grant_type: "refresh_token",
    client_id: access.appId,
    client_secret: access.appSecret,
    refresh_token: access.refreshToken,
    scopes,
    short_lived: true,
  });

  if (!result.ok || !result.json.access_token)
    throw reason("Square didn’t renew the site’s access", result);

  const until = Date.parse(result.json.expires_at) || Date.now() + 3_600_000;
  cached.set(scopes.join(), { from, token: result.json.access_token, until: until - 300_000 });

  return result.json.access_token as string;
}

/** A request with the site's access. A token revoked early is replaced once. */
async function ask(access: SquareAccess, path: string, body: unknown, scopes = READ) {
  const result = await post(path, body, await accessToken(access, scopes));

  return result.status === 401 ? post(path, body, await accessToken(access, scopes, true)) : result;
}

/** Everything of these types. All or nothing: a failed page fails the read. */
async function search(access: SquareAccess, types: string[]): Promise<CatalogObject[]> {
  const objects: CatalogObject[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await ask(access, "/v2/catalog/search", {
      object_types: types,
      limit: 1000,
      ...(cursor ? { cursor } : {}),
    });

    if (!result.ok) throw reason("Square didn’t send its items", result);

    objects.push(...(result.json.objects ?? []));
    cursor = result.json.cursor;
    if (!cursor) return objects;
  }

  throw new Error("Square’s item list didn’t end.");
}

export const readCatalog = (access: SquareAccess) => search(access, ["ITEM", "CATEGORY"]);

/** Where the Flavors list was last found. */
export interface ListPlace {
  list: string;
  definitions: string[];
}

/**
 * The Flavors list, with its attributes. By their IDs where they were last found, because Square's
 * search can run a little behind its own changes; by name if any of it isn't there any more.
 */
export async function readFlavorList(access: SquareAccess, place?: ListPlace): Promise<FlavorList> {
  if (place) {
    const result = await ask(access, "/v2/catalog/batch-retrieve", {
      object_ids: [place.list, ...place.definitions],
    });

    if (!result.ok) throw reason("Square didn’t send its flavors", result);

    const found = pickFlavorList(result.json.objects ?? [], access.appId, place.list);
    if (found?.definitions.length === place.definitions.length) return found;
  }

  const found = pickFlavorList(
    await search(access, ["MODIFIER_LIST", "CUSTOM_ATTRIBUTE_DEFINITION"]),
    access.appId,
  );

  if (!found) throw new Error("Square has no modifier list called “Flavors”.");

  return found;
}

/** Where these photos are, by ID. */
export async function readPhotos(access: SquareAccess, ids: string[]) {
  if (!ids.length) return new Map<string, string>();

  const result = await ask(access, "/v2/catalog/batch-retrieve", { object_ids: ids });
  if (!result.ok) throw reason("Square didn’t send its photos", result);

  return new Map<string, string>(
    (result.json.objects ?? []).flatMap((object: CatalogObject) =>
      object.image_data?.url ? [[object.id, object.image_data.url]] : [],
    ),
  );
}

export class SquareConflict extends Error {}

const refusal = ({ status, json }: { status: number; json: any }) => {
  const why = json.errors?.map((error: any) => error.detail || error.code).join(" ");

  return new Error(why ? `Square said: ${why}` : `Square answered with an error (${status}).`);
};

const MAX_PHOTO = 15_000_000;

export interface PhotoFile {
  bytes: ArrayBuffer;
  type: string;
}

/** Puts a photo in Square, on nothing yet, and gives its ID. The same file twice is one photo there. */
export async function uploadPhoto(access: SquareAccess, name: string, { bytes, type }: PhotoFile) {
  if (bytes.byteLength > MAX_PHOTO) throw new Error("The photo is too big for Square (15 MB).");

  const form = new FormData();

  form.set(
    "request",
    new Blob(
      [
        JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          image: { type: "IMAGE", id: "#photo", image_data: { name } },
        }),
      ],
      { type: "application/json" },
    ),
  );

  form.set(
    "file",
    new Blob([bytes], { type }),
    `flavor.${type.split("/")[1].replace(/p?jpeg/, "jpg")}`,
  );

  const result = await ask(access, "/v2/catalog/images", form, EDIT);
  if (!result.ok || !result.json.image?.id) throw refusal(result);

  return result.json.image.id as string;
}

/** The only way anything but a photo's file is written to Square. All of it or none; gives what Square then holds. */
export async function writeFlavors(
  access: SquareAccess,
  objects: CatalogObject[],
  held: FlavorList,
  photos: string[] = [],
) {
  onlyFlavors(objects, held, photos);

  const result = await ask(
    access,
    "/v2/catalog/batch-upsert",
    { idempotency_key: crypto.randomUUID(), batches: [{ objects }] },
    EDIT,
  ).catch((error) => {
    throw error instanceof SquareUnreachable
      ? new Error(
          "Square stopped answering part way, so this may or may not have been saved. Check it before trying again.",
        )
      : error;
  });

  if (
    result.json.errors?.some(
      (error: any) => error.code === "VERSION_MISMATCH" || error.code === "CONFLICT",
    )
  )
    throw new SquareConflict("Someone changed this in Square at the same moment. Try again.");
  if (!result.ok) throw refusal(result);

  return (result.json.objects ?? []) as CatalogObject[];
}

/** Where a person signs in to Square and approves reading and editing items, and nothing else. */
export const approvalAddress = (appId: string, state: string) =>
  `${SQUARE}/oauth2/authorize?${new URLSearchParams({ client_id: appId, scope: EDIT.join(" "), session: "false", state })}`;

/** Trades the approval for lasting access, and refuses any that can do more than read and edit items or can't see both menus and the flavors. */
export async function connect(
  { appId, appSecret }: SquareApp,
  code: string,
): Promise<SquareAccess> {
  const granted = await post("/oauth2/token", {
    grant_type: "authorization_code",
    client_id: appId,
    client_secret: appSecret,
    code,
  });

  if (!granted.ok || !granted.json.refresh_token)
    throw reason("Square didn’t accept the application ID, secret or approval", granted);

  const status = await post("/oauth2/token/status", {}, granted.json.access_token);
  if (!status.ok) throw reason("Square didn’t say what this access can do", status);

  const scopes: string[] = status.json.scopes ?? [];
  if (scopes.toSorted().join() !== EDIT.join())
    throw new Error(
      `This access isn’t just for reading and editing items (${scopes.join(", ") || "unknown"}), so it wasn’t saved.`,
    );

  const access = { appId, appSecret, refreshToken: granted.json.refresh_token };

  // Throws, in words, if this isn't Hayward's account.
  buildMenus(await readCatalog(access));
  toFlavors(await readFlavorList(access));

  return access;
}

/** Square signs the subscription's address followed by the raw body (HMAC-SHA256, base64). */
export async function isFromSquare(
  key: string,
  address: string,
  body: string,
  signature: string | null,
) {
  if (!signature) return false;

  const encoder = new TextEncoder();
  let bytes: Uint8Array<ArrayBuffer>;

  try {
    bytes = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
  } catch {
    return false;
  }

  const secret = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );

  // Compares in constant time.
  return crypto.subtle.verify("HMAC", secret, bytes, encoder.encode(address + body));
}
