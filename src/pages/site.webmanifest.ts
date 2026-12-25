import type { APIRoute } from "astro";
import { getSiteSettings } from "emdash";
import { cachePage, CONTENT_TAGS, secondsUntilMidnight } from "../lib/cache";

const icon = (file: string, sizes: string, purpose?: string) => ({
  src: `/brand/icons/${file}`,
  sizes,
  type: "image/png",
  purpose,
});

/** What a phone calls the site on its home screen. The name is the one in Settings. */
export const GET: APIRoute = async ({ cache }) => {
  const { title } = await getSiteSettings();
  const headers = new Headers({ "Content-Type": "application/manifest+json" });

  cachePage(cache, headers, [{ tags: CONTENT_TAGS }], secondsUntilMidnight());

  const manifest = {
    name: title,
    start_url: "/",
    display: "browser",
    background_color: "#fffdf8",
    theme_color: "#a71d2a",
    icons: [
      icon("icon-192.png", "192x192"),
      icon("icon-512.png", "512x512"),
      icon("icon-512-maskable.png", "512x512", "maskable"),
    ],
  };

  return new Response(JSON.stringify(manifest), { headers });
};
