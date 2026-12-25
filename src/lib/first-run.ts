/**
 * What seed/seed.json can't hold, done around EmDash's own setup: the photos it points to, the pages'
 * SEO panels (seed/seo.json), and EmDash's stock categories and tags taken out. Safe to run more
 * than once, because setup on D1 takes several requests.
 */
import { env } from "cloudflare:workers";
import photos from "../../seed/photos.json";
import seo from "../../seed/seo.json";

const { DB, MEDIA, ASSETS } = env as unknown as {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS?: Fetcher;
};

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

/** The site's starting photos, from public/images into the Media library, under the IDs the seed uses. */
async function addPhotos(origin: string) {
  const { results } = await DB.prepare("SELECT id FROM media").all<{ id: string }>();
  const missing = photos.filter(({ id }) => !results.some((row) => row.id === id));

  await Promise.all(
    missing.map(async (photo) => {
      const address = new URL(`/images/${photo.filename}`, origin);

      // `astro dev` has no static files binding, so it asks its own server.
      const file = await (ASSETS ? ASSETS.fetch(new Request(address)) : fetch(address));
      if (!file.ok) throw new Error(`Couldn’t read ${address.pathname} (${file.status}).`);

      await MEDIA.put(photo.storage_key, await file.arrayBuffer(), {
        httpMetadata: { contentType: "image/jpeg" },
      });
    }),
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
}

export async function firstRun(origin: string, setUp: () => Promise<Response>): Promise<Response> {
  if (!(await isComplete())) await addPhotos(origin);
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

  return response;
}
