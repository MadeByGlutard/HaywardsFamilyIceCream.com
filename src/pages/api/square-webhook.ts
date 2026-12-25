import type { APIRoute } from "astro";
import { waitUntil } from "cloudflare:workers";
import { isFromSquare } from "../../square/api.ts";
import { runRefresh, webhookKey } from "../../square/connection.ts";

const reply = (status: number, text: string) =>
  new Response(text, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Square calls this when anything in its item library changes (`catalog.version.updated`). The
 * message says only that something changed, so it starts the same full reading as the hourly check.
 * Square wants an answer within ten seconds, so the reading carries on after it.
 */
export const POST: APIRoute = async ({ request, url }) => {
  const key = await webhookKey().catch(() => undefined);
  if (!key) return reply(503, "Not set up");

  const body = await request.text();

  // Signed for the address given to Square, which is the one it called.
  if (
    !(await isFromSquare(
      key,
      url.origin + url.pathname,
      body,
      request.headers.get("x-square-hmacsha256-signature"),
    ))
  )
    return reply(403, "Bad signature");

  let type: unknown;

  try {
    type = JSON.parse(body).type;
  } catch {
    return reply(400, "Not JSON");
  }

  if (type === "catalog.version.updated") waitUntil(runRefresh());

  return reply(200, "OK");
};
