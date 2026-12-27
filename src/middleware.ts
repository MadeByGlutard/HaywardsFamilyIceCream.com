import { defineMiddleware } from "astro:middleware";
import { sayWhyNotDeleted, withSharedAdmin } from "./admin/shared";
import { firstRun, isSetup } from "./lib/first-run";

// Previews are already signed in by Cloudflare Access, so the sign-in page leads to the admin.
const SIGN_IN_PAGES: Record<string, string> = __ACCESS_SIGN_IN__
  ? { "/login": "/_emdash/admin", "/_emdash/admin/login": "/_emdash/admin" }
  : { "/login": "/_emdash/admin/login" };

/** Where a short or built-in address leads, or undefined to serve the request as it is. */
export function destination(pathname: string): string | undefined {
  const path = pathname.replace(/\/+$/, "");

  // EmDash's admin lives at /_emdash/admin and can't be moved; /admin is the one to remember.
  const admin = path.match(/^\/admin(\/.*)?$/);

  return admin ? `/_emdash/admin${admin[1] ?? ""}` : SIGN_IN_PAGES[path];
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { url, request, redirect } = context;
  const to = request.method === "GET" ? destination(url.pathname) : undefined;
  if (to) return redirect(to + url.search);

  const response = isSetup(request, url) ? await firstRun(url.origin, next) : await next();

  if (__ACCESS_SIGN_IN__) {
    const { onPreviewSetup } = await import("./lib/new-fields");
    await onPreviewSetup(request, response, (context.locals as any).emdash?.db);
    // Previews on the custom domain don't get workers.dev's automatic no-index header.
    response.headers.set("X-Robots-Tag", "noindex");
  }

  if (request.method === "DELETE") return sayWhyNotDeleted(url.pathname, response);

  return request.method === "GET" ? withSharedAdmin(context, response) : response;
});
