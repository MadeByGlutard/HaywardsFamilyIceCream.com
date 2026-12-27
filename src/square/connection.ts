/**
 * The site's access to Square, set up by an admin in Menu & flavors → Square and kept in EmDash's
 * settings table, encrypted with EMDASH_ENCRYPTION_KEY the way EmDash encrypts plugin secrets.
 * Nothing here is ever sent to a browser except the app ID, which isn't secret.
 */
import { env } from "cloudflare:workers";
import { decodePluginSettingValue, encryptPluginSetting } from "emdash";
import { approvalAddress, connect, STAND_IN, type SquareAccess, type SquareApp } from "./api.ts";
import { copyFlavors, readSquare, type Copied } from "./copy.ts";
import { withEntries } from "./entries.ts";
import { readRecord, readSnapshot, writeRecord } from "./snapshot.ts";

const PLUGIN = "haywards-admin";

/** `square`: the connection. `squarePending`: an approval under way. `squareWebhook`: the signature key. */
type Key = "square" | "squarePending" | "squareWebhook";

interface Pending extends SquareApp {
  state: string;
  user: string;
  until: number;
}

const APPROVAL_MS = 60 * 60_000;

export const database = () => (env as unknown as { DB: D1Database }).DB;

const name = (key: Key) => `plugin:${PLUGIN}:settings:${key}`;

async function read<T>(key: Key): Promise<T | undefined> {
  const row = await database()
    .prepare("SELECT value FROM options WHERE name = ?")
    .bind(name(key))
    .first<{ value: string }>();

  if (!row) return undefined;

  return JSON.parse(
    (await decodePluginSettingValue(PLUGIN, key, JSON.parse(row.value), {
      [key]: { type: "secret", label: key },
    })) as string,
  );
}

async function write(key: Key, value: unknown) {
  const sealed = await encryptPluginSetting(PLUGIN, key, JSON.stringify(value));

  await database()
    .prepare(
      "INSERT INTO options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value",
    )
    .bind(name(key), JSON.stringify(sealed))
    .run();
}

const remove = (key: Key) =>
  database().prepare("DELETE FROM options WHERE name = ?").bind(name(key)).run();

export const webhookKey = () => read<string>("squareWebhook");
export const saveWebhookKey = (key: string) => write("squareWebhook", key);

/** The site's snapshot, for pages and the admin. */
export const snapshot = () => readSnapshot(database());

const square = async () =>
  STAND_IN ? (await import("./stand-in.ts")).STAND_IN_ACCESS : read<SquareAccess>("square");

/** Brings the Flavors entries up to date with the snapshot, and says what isn't yet. Never throws. */
export const copyToEntries = (): Promise<Copied & { error?: string }> =>
  withEntries((entries) => copyFlavors(database(), entries)).catch((error) => {
    console.error("[square] couldn’t copy flavors:", error);

    return { left: 0, failed: [], error: "Couldn’t check Square" };
  });

/** Reads Square again, if it's connected. Never throws. The cron clears pages its own way (src/worker.ts). */
export async function runRefresh(purge?: () => Promise<void>) {
  try {
    const access = await square();
    if (access) await readSquare(database(), access, { purge });
  } catch (error) {
    console.error("[square] couldn’t refresh:", error instanceof Error ? error.message : error);
  }

  await copyToEntries();
}

/** Every copy of the site shares Hayward's one Square account, so none changes it until an admin turns that on there. */
export const canEdit = async () => !!(await readRecord<{ on: boolean }>(database(), "editing"))?.on;
export const setEditing = (on: boolean) => writeRecord(database(), "editing", { on });

/** Access for a write, or why there is none. */
export async function accessToEdit() {
  const access = await square();
  if (!access)
    throw new Error(
      "Square isn’t connected yet. An admin can connect it under Menu & flavors, Square.",
    );
  if (!STAND_IN && !(await canEdit()))
    throw new Error(
      "This copy of the site is set not to change Square. An admin can turn that on under Menu & flavors, Square.",
    );

  return access;
}

/** For the admin page: what is set up, without any secret. */
export async function connection() {
  if (STAND_IN) return { connected: true, editing: true, appId: "stand-in", webhook: false };

  const editing = await canEdit();

  try {
    const [access, key] = await Promise.all([read<SquareAccess>("square"), webhookKey()]);

    return { connected: !!access, editing, appId: access?.appId ?? "", webhook: !!key };
  } catch {
    // The key is missing or changed.
    return {
      connected: false,
      editing,
      appId: "",
      webhook: false,
      problem: "The saved connection can’t be read with this site’s encryption key. Connect again.",
    };
  }
}

export type SquareConnection = Awaited<ReturnType<typeof connection>>;

/** Keeps the app's ID and secret until the approval comes back, and gives Square's approval page. */
export async function startConnecting(input: { appId?: string; appSecret?: string }, user: string) {
  if (STAND_IN)
    throw new Error("This copy of the site has a stand-in for Square, not Square itself.");

  const appId = input.appId?.trim() ?? "";

  // Connecting again with the same app needs no retyping.
  const saved = input.appSecret?.trim()
    ? undefined
    : await read<SquareAccess>("square").catch(() => undefined);

  const appSecret = input.appSecret?.trim() || (saved?.appId === appId ? saved.appSecret : "");
  if (!appId || !appSecret)
    throw new Error("Enter both the application ID and the application secret.");
  if (!appId.startsWith("sq0idp-"))
    throw new Error(
      "That isn’t a production application ID. In Square, switch to Production and copy the one that starts sq0idp-.",
    );

  const state = crypto.randomUUID();

  await write("squarePending", {
    appId,
    appSecret,
    state,
    user,
    until: Date.now() + APPROVAL_MS,
  } satisfies Pending);

  return approvalAddress(appId, state);
}

/** Square sent the admin back. The old connection stays unless every check passes. */
export async function finishConnecting(input: { code?: string; state?: string }, user: string) {
  const pending = await read<Pending>("squarePending").catch(() => undefined);
  if (
    !pending ||
    !input.state ||
    pending.state !== input.state ||
    pending.user !== user ||
    pending.until < Date.now()
  )
    throw new Error("That approval didn’t start here, or it took too long. Connect again.");

  await remove("squarePending");
  if (!input.code) throw new Error("Square wasn’t given permission, so nothing changed.");

  await write("square", await connect(pending, input.code));
  await runRefresh();
}
