import { definePlugin, getEmDashCollection, type PluginContext } from "emdash";
import { changeText, parseChange } from "./tub-flow";
import { typesIn } from "../lib/catalog-text";
import { neededBySite } from "../lib/needed.ts";
import { STAND_IN } from "../square/api.ts";
import {
  accessToEdit,
  connection,
  copyToEntries,
  database,
  finishConnecting,
  runRefresh,
  saveWebhookKey,
  setEditing,
  snapshot,
  startConnecting,
} from "../square/connection.ts";
import {
  canTrash,
  COLLECTION,
  hideFlavor,
  published,
  publishFlavor,
  readEntries,
  readLinks,
  stampRemoved,
  type Photo,
} from "../square/copy.ts";
import { settleAllergens } from "../square/edit.ts";
import { OURS } from "../square/entries.ts";
import { allItems, changedSince, type SquareItem } from "../square/menus.ts";
import { getLocation } from "../lib/site";
import { CAPABILITIES } from "./capabilities.mjs";
import { changeTubs, readTubs } from "./tubs";

const reason = (error: unknown) => (error instanceof Error ? error.message : "That didn’t work.");

/** What the Flavors screens can't tell from an entry alone: how it stands in Square, and the lists to choose from. */
async function flavorsView() {
  const [{ flavors, errors }, { data: place }, links, rows, locked] = await Promise.all([
    snapshot(),
    getLocation(),
    readLinks(database()),
    readEntries(database()),
    accessToEdit().then(() => "", reason),
  ]);

  const standing = [...links].map(([entry, { square, deleted }]) => {
    const flavor = flavors.find(({ id }) => id === square);

    return [
      entry,
      {
        deleted: !!deleted,
        lost: flavor?.lost,
        soldOut: !!flavor?.soldOut,
        /** What the site says it contains, whatever the draft says. */
        contains: rows.find(({ id }) => id === entry)?.live.allergens?.contains ?? [],
      },
    ] as const;
  });

  return {
    entries: Object.fromEntries(standing) as Record<string, (typeof standing)[number][1]>,
    errors,
    types: typesIn(place.flavorHeadings, flavors),
    allergens: [
      ...new Set([...place.allergenChoices, ...flavors.flatMap((flavor) => flavor.allergens)]),
    ],
    locked,
    standIn: STAND_IN,
  };
}

export type FlavorsView = Awaited<ReturnType<typeof flavorsView>>;

/** Runs a change to Square for an entry. If it fails, the entries catch up with Square first, then the reason is given. */
async function inSquare(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    await copyToEntries();

    return { cancel: true as const, reason: reason(error).slice(0, 500) };
  }
}

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/gif"];
const MAX_PHOTO = 15_000_000;

/** A photo from the Media library, for Square. */
const photoFrom = (media: PluginContext["media"]) => async (photo: Photo) => {
  const file =
    photo.id && photo.provider !== "external"
      ? await media?.readBytes?.(photo.id, { maxBytes: MAX_PHOTO }).catch(() => {
          throw new Error("The photo is missing, or too big for Square (15 MB).");
        })
      : undefined;

  if (!file) throw new Error("Choose the photo from the Media library, or upload it there.");
  if (!PHOTO_TYPES.includes(file.mimeType))
    throw new Error("Square only takes JPEG, PNG and GIF photos. Choose another.");

  return { type: file.mimeType, bytes: file.bytes.slice().buffer };
};

async function squareView() {
  const [
    { menus, choices, at, errors, notes, read, flavors, deleted = [] },
    { entries },
    { connected, editing },
  ] = await Promise.all([
    snapshot(),
    getEmDashCollection("menu_wording", { limit: 500 }),
    connection(),
  ]);

  const items = allItems(menus);

  return {
    connected,
    editing,
    read,
    at,
    errors,
    notes,
    items,
    choices,
    lost: flavors.filter((flavor) => flavor.lost).length,
    deleted: deleted.map(({ name }) => name),
    /** Items the site words itself, whose name or choices have changed in Square since. */
    changed: entries.flatMap((entry) => {
      const now = changedSince((entry.data.square_items ?? []) as SquareItem[], items);

      return now.length
        ? [{ id: entry.data.id as string, name: entry.data.name as string, now }]
        : [];
    }),
  };
}

export type SquareView = Awaited<ReturnType<typeof squareView>>;

/** Longer than Square may take over every request in a save. */
const SQUARE_MS = 120_000;

const isOurs = (origin: { source: string; pluginId?: string }) =>
  origin.source === OURS.source && origin.pluginId === OURS.pluginId;

export const createPlugin = () =>
  definePlugin({
    id: "haywards-admin",
    displayName: "Hayward's admin",
    description:
      "Made for this site (src/admin): flavors, tub counts and the connection to Square.",
    version: "2.0.0",
    storage: {
      square: { indexes: [] },
      links: { indexes: [] },
      tubs: { indexes: ["hard", "back", "front", "cab"] },
      tubLog: { indexes: ["at"] },
    },
    capabilities: CAPABILITIES,
    hooks: {
      "content:beforeSave": {
        handler: async (event) => {
          if (event.collection !== COLLECTION || !event.id) return;
          const allergens = await stampRemoved(database(), event.id, event.content.allergens);
          if (allergens) return { ...event.content, allergens };
        },
      },
      // A flavor is published once Square has saved it. Not when it's the site catching up with Square.
      "content:beforePublish": {
        timeout: SQUARE_MS,
        handler: async (event, ctx) => {
          if (event.collection !== COLLECTION || isOurs(event.origin)) return;

          return inSquare(async () =>
            publishFlavor(
              database(),
              await accessToEdit(),
              String(event.content.id),
              photoFrom(ctx.media),
            ),
          );
        },
      },
      "content:afterPublish": {
        handler: async ({ collection, content }) => {
          if (collection === COLLECTION) await published(database(), String(content.id));
        },
      },
      "content:beforeUnpublish": {
        timeout: SQUARE_MS,
        handler: async (event) => {
          const id = String(event.content.id);

          if (event.collection === COLLECTION && !isOurs(event.origin))
            return inSquare(async () => hideFlavor(database(), await accessToEdit(), id));

          // Every page needs these two; without them the whole site is down.
          const needed = await neededBySite(event.collection, id);
          if (needed) return { cancel: true, reason: needed };
        },
      },
      "content:afterUnpublish": {
        handler: async ({ collection, content }) => {
          if (collection === COLLECTION) await published(database(), String(content.id));
        },
      },
      "content:beforeDelete": {
        handler: async (event) =>
          event.collection === COLLECTION
            ? canTrash(database(), event.id)
            : !(await neededBySite(event.collection, event.id)),
      },
      "content:afterDelete": {
        timeout: SQUARE_MS,
        handler: async (event) => {
          if (event.collection === COLLECTION)
            await runRefresh();
        },
      },
    },
    admin: {
      pages: [
        { path: "/tubs", label: "Tub counts", icon: "snowflake", group: "Menu & flavors" },
        { path: "/square", label: "Square", icon: "list", group: "Menu & flavors" },
      ],
      fieldWidgets: [
        { name: "square-items", label: "Square items", fieldTypes: ["json"] },
        { name: "square-menu", label: "Square menu", fieldTypes: ["json"] },
        { name: "square-part", label: "Part of a Square menu", fieldTypes: ["json"] },
        { name: "flavor-type", label: "Type of flavor", fieldTypes: ["string"] },
        { name: "flavor-allergens", label: "Allergens in a flavor", fieldTypes: ["json"] },
      ],
    },
    routes: {
      // How each entry in Flavors stands in Square.
      flavors: { permission: "content:read", handler: flavorsView },
      // Catches the entries up with Square's list, as last read, and says how many are left.
      "flavors-copy": {
        permission: "content:read",
        handler: async (ctx) => {
          if (ctx.request.method !== "POST") throw new Error("Nothing to do.");

          return copyToEntries();
        },
      },
      // { id, putBack } settles allergens that went missing in Square.
      "flavors-settle": {
        permission: "content:publish_any",
        handler: async (ctx) => {
          const { id, putBack } = (ctx.input ?? {}) as { id?: string; putBack?: boolean };
          const { square } = (await readLinks(database())).get(id ?? "") ?? {};
          const lost = (await snapshot()).flavors.find((flavor) => flavor.id === square)?.lost;
          if (ctx.request.method !== "POST" || !square || !lost) throw new Error("Nothing to do.");

          const failed = await inSquare(async () =>
            settleAllergens(
              database(),
              await accessToEdit(),
              [{ id: square, allergens: lost }],
              !!putBack,
            ),
          );

          if (!failed) await copyToEntries();

          return { error: failed?.reason };
        },
      },
      // Previews only: { id, change } changes the stand-in for Square, as someone there might.
      "stand-in": {
        permission: "content:publish_any",
        handler: async (ctx) => {
          const { id, change } = (ctx.input ?? {}) as { id?: string; change?: string };
          const { square } = (await readLinks(database())).get(id ?? "") ?? {};
          if (!STAND_IN || ctx.request.method !== "POST" || !square)
            throw new Error("Nothing to do.");

          await (await import("../square/stand-in.ts")).pretend(square, change ?? "");
          await runRefresh();

          return {};
        },
      },
      // Tub counts: staff only (contributors and up), never shown on the site.
      tubs: {
        permission: "content:create",
        handler: async (ctx) => {
          const storage = ctx.storage as any;

          if (ctx.request.method === "POST") {
            // { flavor, change } makes a change; { flavor, undo } takes back one the page was told about.
            const input = (ctx.input ?? {}) as {
              flavor?: string;
              change?: unknown;
              undo?: unknown;
            };

            const change = parseChange(input.undo ?? input.change);
            const { rows } = await readTubs(storage);
            const row = rows.find((r) => r.id === input.flavor);
            if (!row || !change) throw new Error("Unknown flavor or change");

            const name =
              row.type && rows.filter((r) => r.name === row.name).length > 1
                ? `${row.name} (${row.type})`
                : row.name;

            const isUndo = input.undo !== undefined;

            const done = await changeTubs(
              storage,
              { id: row.id, name },
              change,
              ctx.user?.name || ctx.user?.email || "",
              isUndo,
            );

            const whyNot = () => {
              if (isUndo) return "Couldn’t undo. Those tubs have moved on since.";

              return change.action === "save"
                ? `${name} changed while you had it open, so nothing was saved. Check the counts and set them again.`
                : `No ${name} there to move. Someone may have just done it.`;
            };

            const result = done
              ? { done: isUndo ? null : { text: changeText(done, name), change: done } }
              : { failed: whyNot() };

            return { ...(await readTubs(storage)), ...result };
          }

          return readTubs(storage);
        },
      },
      // How the last reading of Square went, and what's on its menus. POST reads it again now.
      square: {
        permission: "content:read",
        handler: async (ctx) => {
          if (ctx.request.method === "POST") await runRefresh();

          return squareView();
        },
      },
      // Connecting to Square: admins only. Secrets come in and never go back out.
      "square-connect": {
        permission: "settings:manage",
        handler: async (ctx) => {
          if (ctx.request.method !== "POST") return connection();

          const input = (ctx.input ?? {}) as {
            action?: string;
            appId?: string;
            appSecret?: string;
            code?: string;
            state?: string;
            webhookKey?: string;
            on?: boolean;
          };

          const user = ctx.user?.id;
          if (!user) throw new Error("Sign in first");

          try {
            if (input.action === "start") return { go: await startConnecting(input, user) };

            if (input.action === "finish") await finishConnecting(input, user);
            else if (input.action === "webhook" && input.webhookKey?.trim())
              await saveWebhookKey(input.webhookKey.trim());
            else if (input.action === "editing") await setEditing(input.on === true);
            else throw new Error("Nothing to save.");

            return connection();
          } catch (error) {
            return { ...(await connection()), error: reason(error) };
          }
        },
      },
    },
  });

export default createPlugin;
