/**
 * Previews and `astro dev` with SQUARE_STAND_IN=1 never reach Square. This answers in its place, from a catalog kept in
 * the copy's own database that starts as the menus and flavors last read. Loaded only by such builds (api.ts).
 */
import { env } from "cloudflare:workers";
import { readRecord, readSnapshot, writeRecord } from "./snapshot.ts";
import { catalogOf, fakeCatalog } from "./stand-in-catalog.mjs";

const APP = "stand-in";
export const STAND_IN_ACCESS = { appId: APP, appSecret: "", refreshToken: "" };

const database = () => (env as unknown as { DB: D1Database }).DB;

async function load() {
  const held = await readRecord<object>(database(), "stand-in");
  if (held) return Object.assign(fakeCatalog([], APP), held);

  return fakeCatalog(catalogOf(await readSnapshot(database()), APP), APP);
}

const keep = ({ objects, clock, made, images }: ReturnType<typeof fakeCatalog>) =>
  writeRecord(database(), "stand-in", { objects, clock, made, images });

export async function answer(path: string, body: unknown) {
  if (path === "/oauth2/token")
    return { status: 200, ok: true, json: { access_token: APP, refresh_token: APP } as any };

  const catalog = await load();
  const { status, body: json } = catalog.answer(path, body as any);
  if (path === "/v2/catalog/batch-upsert" || path === "/v2/catalog/images") await keep(catalog);

  return { status, ok: status === 200, json: json as any };
}

/** What someone could do in Square itself, to see how the site takes it. */
export async function pretend(id: string, change: string) {
  const catalog = await load();
  const flavor = catalog.find(id) as any;
  if (!flavor) throw new Error("That flavor isn’t in the stand-in for Square.");

  catalog.edit(flavor, () => {
    if (change === "describe")
      flavor.custom_attribute_values.flavor_description = {
        key: "flavor_description",
        type: "STRING",
        custom_attribute_definition_id: catalog.objects.find(
          (one: any) => one.custom_attribute_definition_data?.key === "flavor_description",
        )?.id,
        string_value: `Changed in Square at ${new Date().toISOString().slice(11, 19)}`,
      };
    else if (change === "allergens") delete flavor.custom_attribute_values.flavor_allergens;
    else if (change === "delete") flavor.is_deleted = true;
    else throw new Error("Nothing to pretend.");
  });

  await keep(catalog);
}
