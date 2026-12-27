import { definePlugin, getEmDashCollection } from "emdash";
import { changeText, parseChange } from "./tub-flow";
import { typesIn } from "../lib/catalog-text";
import { neededBySite } from "../lib/needed.ts";
import {
  accessToEdit,
  connection,
  database,
  finishConnecting,
  runRefresh,
  saveWebhookKey,
  setEditing,
  snapshot,
  startConnecting,
} from "../square/connection.ts";
import { saveFlavor, settleAllergens, settleDeleted, type FlavorEdit } from "../square/edit.ts";
import type { FlavorDetails } from "../square/flavors.ts";
import { allItems, changedSince, type SquareItem } from "../square/menus.ts";
import { getLocation } from "../lib/site";
import { changeTubs, readTubs } from "./tubs";

const reason = (error: unknown) => (error instanceof Error ? error.message : "That didn’t work.");
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

async function flavorsView() {
  const [{ flavors, deleted = [], at, errors }, { data: place }, locked] = await Promise.all([
    snapshot(),
    getLocation(),
    accessToEdit().then(() => "", reason),
  ]);

  return {
    flavors,
    deleted,
    at,
    errors,
    types: typesIn(place.flavorHeadings, flavors),
    allergens: [
      ...new Set([...place.allergenChoices, ...flavors.flatMap((flavor) => flavor.allergens)]),
    ],
    locked,
  };
}

export type FlavorsView = Awaited<ReturnType<typeof flavorsView>> & { error?: string };

/** Only what the form can set, whatever was sent. */
function parseFlavor(input: unknown): FlavorDetails {
  const flavor = (input ?? {}) as Record<string, unknown>;

  const allergens = Array.isArray(flavor.allergens)
    ? flavor.allergens.map(text).filter(Boolean)
    : undefined;

  // A missing list is a mistake, never "contains nothing".
  if (!allergens) throw new Error("The allergens didn’t come through. Try again.");

  return {
    name: text(flavor.name).replace(/'/g, "’"),
    type: text(flavor.type),
    description: text(flavor.description),
    allergens: [...new Set(allergens)],
    halfGallon: !!flavor.halfGallon,
    hidden: !!flavor.hidden,
  };
}

const names = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

function parsePhoto(input: unknown): FlavorEdit["photo"] {
  if (input === null || input === undefined) return input;

  const [, type, data] =
    text(input).match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/) ?? [];

  if (!data) throw new Error("That photo can’t be used. Choose a JPEG or PNG.");

  return { type, bytes: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer };
}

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

export const createPlugin = () =>
  definePlugin({
    id: "haywards-admin",
    displayName: "Hayward's admin",
    description:
      "Made for this site (src/admin): flavors, tub counts and the connection to Square.",
    version: "2.0.0",
    storage: {
      square: { indexes: [] },
      tubs: { indexes: ["hard", "back", "front", "cab"] },
      tubLog: { indexes: ["at"] },
    },
    capabilities: ["hooks.content-policy:register", "content:read"],
    hooks: {
      // Every page needs these two; without them the whole site is down.
      "content:beforeUnpublish": {
        handler: async (event) => {
          const needed = await neededBySite(event.collection, String(event.content.id));
          if (needed) return { cancel: true, reason: needed };
        },
      },
      "content:beforeDelete": {
        handler: async (event) => !(await neededBySite(event.collection, event.id)),
      },
    },
    admin: {
      pages: [
        { path: "/flavors", label: "Flavors", icon: "ice-cream", group: "Menu & flavors" },
        { path: "/tubs", label: "Tub counts", icon: "snowflake", group: "Menu & flavors" },
        { path: "/square", label: "Square", icon: "list", group: "Menu & flavors" },
      ],
      fieldWidgets: [
        { name: "square-items", label: "Square items", fieldTypes: ["json"] },
        { name: "square-menu", label: "Square menu", fieldTypes: ["json"] },
        { name: "square-part", label: "Part of a Square menu", fieldTypes: ["json"] },
      ],
    },
    routes: {
      // The Flavors list in Square, as the site last read it.
      flavors: { permission: "content:read", handler: flavorsView },
      // { id?, flavor, was, photo? } saves one in Square; { settle, putBack } settles allergens
      // that went missing there, and { deleted, putBack } a flavor deleted there.
      "flavors-save": {
        permission: "content:publish_any",
        handler: async (ctx): Promise<FlavorsView> => {
          if (ctx.request.method !== "POST") throw new Error("Nothing to do.");

          const input = (ctx.input ?? {}) as Record<string, unknown>;
          let error: string | undefined;

          try {
            const access = await accessToEdit();
            if (Array.isArray(input.settle))
              await settleAllergens(
                database(),
                access,
                input.settle.map((one) => ({
                  id: text(one?.id),
                  allergens: names(one?.allergens),
                })),
                !!input.putBack,
              );
            else if (input.deleted)
              await settleDeleted(database(), access, text(input.deleted), !!input.putBack);
            else
              await saveFlavor(database(), access, {
                id: text(input.id) || undefined,
                flavor: parseFlavor(input.flavor),
                was: input.was ? parseFlavor(input.was) : undefined,
                seen: names(input.seen),
                photo: parsePhoto(input.photo),
              });
          } catch (failed) {
            error = reason(failed);
          }

          return { ...(await flavorsView()), error };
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
