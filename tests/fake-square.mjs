import { json } from "./database.mjs";

export { emdashDatabase, json } from "./database.mjs";
export { catalogOf, fakeCatalog, others } from "../src/square/stand-in-catalog.mjs";

/** The one content table the Square code reads: which parts of its menus the seed's pages show. */
export async function addMenuPages(db) {
  await db.prepare("CREATE TABLE ec_site_pages (status, deleted_at, square_part)").run();

  for (const { status, data } of json("seed/seed.json").content.site_pages)
    await db
      .prepare("INSERT INTO ec_site_pages (status, square_part) VALUES (?, ?)")
      .bind(status, data.square_part ? JSON.stringify(data.square_part) : null)
      .run();
}

/** Sends every request for Square to the stand-in instead. `asked` lists them; `down` makes Square answer 503; `lose` drops its next answer. */
export function standInFor(catalog) {
  const square = { asked: [], down: false, scopes: ["ITEMS_READ", "ITEMS_WRITE"] };

  globalThis.fetch = async (address, { body }) => {
    const { hostname, pathname } = new URL(address);
    if (hostname !== "connect.squareup.com") throw new Error(`Unexpected request to ${hostname}`);

    const sent = typeof body === "string" ? JSON.parse(body) : body;
    square.asked.push({ path: pathname, scopes: sent.scopes });
    await square.meanwhile?.(pathname, sent);
    if (square.down)
      return Response.json({ errors: [{ code: "SERVICE_UNAVAILABLE" }] }, { status: 503 });
    if (pathname === "/oauth2/token")
      return Response.json({
        access_token: "access",
        refresh_token: "refresh",
        expires_at: new Date(Date.now() + 864e5).toISOString(),
      });
    if (pathname === "/oauth2/token/status") return Response.json({ scopes: square.scopes });

    const { status, body: answer } = catalog.answer(pathname, sent);

    if (square.lose) {
      square.lose = false;
      throw new TypeError("The connection was lost");
    }

    return Response.json(answer, { status });
  };

  return square;
}
