/**
 * What seed/seed.json can't hold, done around EmDash's own setup: the photos it points to, the pages'
 * SEO panels (seed/seo.json), and EmDash's stock categories and tags taken out. Safe to run more
 * than once, because setup on D1 takes several requests.
 */
import { env } from "cloudflare:workers";
import photos from "../../seed/photos.json";
import seo from "../../seed/seo.json";

const { DB, MEDIA } = env as unknown as { DB: D1Database; MEDIA: R2Bucket };

/** EmDash's own setup requests: the wizard's, and the shortcut `astro dev` has. */
export const isSetup = ({ method }: Request, { pathname }: URL) =>
  (method === "POST" && pathname === "/_emdash/api/setup") ||
  (import.meta.env.DEV && pathname === "/_emdash/api/setup/dev-bypass");

const isComplete = async () =>
  /true/.test(
    (await DB.prepare(
      "SELECT value FROM options WHERE name = 'emdash:setup_complete'",
    ).first<string>("value")) ?? "",
  );

/**
 * The site's starting photos, added to the Media library under the IDs the seed uses. The files are only
 * in production's bucket: a preview has been given them by now (scripts/preview.mjs), and `astro dev` takes
 * what `npm run photos` downloaded. Returns the names of any that aren't there.
 */
async function addPhotos(origin: string): Promise<string[]> {
  const { results } = await DB.prepare("SELECT id FROM media").all<{ id: string }>();
  const missing = photos.filter(({ id }) => !results.some((row) => row.id === id));

  const absent = (
    await Promise.all(
      photos.map(async ({ filename, storage_key }) => {
        if (await MEDIA.head(storage_key)) return [];
        if (!import.meta.env?.DEV) return [filename];
        const file = await fetch(new URL(`/seed/images/${filename}`, origin));
        if (!file.headers.get("Content-Type")?.startsWith("image/")) return [filename];

        await MEDIA.put(storage_key, await file.arrayBuffer(), {
          httpMetadata: { contentType: "image/jpeg" },
        });

        return [];
      }),
    )
  ).flat();

  // Locally the site works without them: the library lists them, and they don't show.
  if (absent.length && !import.meta.env?.DEV) return absent;

  if (absent.length)
    console.warn(
      `[setup] Going on without ${absent.length} of the starting photos. To add them, run “npm run photos” (it needs a Cloudflare sign-in), then open the setup address again.`,
    );

  if (missing.length)
    await DB.batch(
      missing.map((p) =>
        DB.prepare(`INSERT INTO media
    (id, filename, mime_type, size, width, height, storage_key, content_hash, blurhash, dominant_color, status, created_at)
    VALUES (?, ?, 'image/jpeg', ?, ?, ?, ?, ?, ?, ?, 'ready', ?) ON CONFLICT (id) DO NOTHING`).bind(
          p.id,
          p.filename,
          p.size,
          p.width,
          p.height,
          p.storage_key,
          p.content_hash,
          p.blurhash,
          p.dominant_color,
          new Date().toISOString(),
        ),
      ),
    );

  return [];
}

/** `kysely`, EmDash's database, only on previews: they also get what their branch added to the seed. */
export async function firstRun(
  origin: string,
  setUp: () => Promise<Response>,
  kysely?: any,
): Promise<Response> {
  const absent = import.meta.env?.DEV || !(await isComplete()) ? await addPhotos(origin) : [];

  if (absent.length)
    return Response.json(
      {
        error: {
          code: "PHOTOS_MISSING",
          message: `These starting photos aren’t in the site’s photo storage: ${absent.join(", ")}.`,
        },
      },
      { status: 503 },
    );

  const response = await setUp();

  // 409 is "already set up": behind Access that can be true before these have run, so they get another go.
  if (response.status < 400 || response.status === 409)
    await DB.batch([
      ...(seo as { slug: string; title?: string; hidden?: boolean }[]).map((page) =>
        DB.prepare(
          `INSERT INTO _emdash_seo (collection, content_id, seo_title, seo_no_index)
          SELECT 'site_pages', id, ?, ? FROM ec_site_pages WHERE slug = ?
          ON CONFLICT (collection, content_id) DO NOTHING`,
        ).bind(page.title ?? null, page.hidden ? 1 : 0, page.slug),
      ),
      DB.prepare(
        "DELETE FROM _emdash_taxonomy_defs WHERE id IN ('taxdef_category', 'taxdef_tag') AND name NOT IN (SELECT name FROM taxonomies)",
      ),
    ]);

  if (kysely && response.status === 409) {
    const { addNewFields } = await import("./new-fields.ts");
    const added = await addNewFields(DB, kysely);
    // Always there, so scripts/preview.mjs knows this ran.
    response.headers.set("X-Added", added.join(", ") || "nothing");
  }

  return response;
}
