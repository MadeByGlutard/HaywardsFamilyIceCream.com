import { getEmDashCollection, getEmDashEntry, getMenu, getSeoMeta, getSiteSettings } from "emdash";
import { storeLists } from "./store-lists";

export const isExternal = (url: string) => /^https?:/.test(url);

/** Social links are saved in Settings as a username; a full address works too. */
const profile = (site: string, value: string | undefined) => {
  const name = value?.trim().replace(/^@/, "");
  if (!name) return undefined;

  return isExternal(name) ? name : `${site}/${name}`;
};

/** Store info, with the site's name and social links from Settings, and its links to Google Maps. */
export async function getLocation() {
  const [{ entry }, settings] = await Promise.all([
    getEmDashEntry("store", "milford"),
    getSiteSettings(),
  ]);

  if (!entry)
    throw new Error("Store info is missing. Complete EmDash setup with the bundled seed.");

  const { address, locality, map_name } = entry.data;
  const name = settings.title ?? "";
  const onMaps = encodeURIComponent([map_name || name, address, locality].join(", "));

  return {
    edit: entry.edit,
    data: {
      ...entry.data,
      ...storeLists(entry.data as unknown as Record<string, unknown>),
      name,
      facebook: profile("https://www.facebook.com", settings.social?.facebook),
      instagram: profile("https://www.instagram.com", settings.social?.instagram),
      directions: `https://www.google.com/maps/dir/?api=1&destination=${onMaps}`,
      /** Google's keyless embed: a pin on the stand, Google Maps a tap away. */
      map: `https://www.google.com/maps?q=${onMaps}&z=15&output=embed`,
    },
  };
}

/** A page's entry in Pages: its headline (or name) and introduction. */
export async function getPage(slug: string) {
  const { entry } = await getEmDashEntry("site_pages", slug, { references: { band_page: true } });
  if (!entry) return undefined;

  const { title, headline } = entry.data;

  return {
    ...entry,
    headline: headline || title,
    headlineEdit: headline ? entry.edit.headline : entry.edit.title,
  };
}

/** The pages that show a part of Square's menu, in the main navigation's order. The tree lot's isn't one of them. */
export async function getMenuPages() {
  const [{ entries }, navigation] = await Promise.all([
    getEmDashCollection("site_pages", { limit: 100 }),
    getMenu("primary"),
  ]);

  const order = (navigation?.items ?? []).map((item) => item.url);

  return entries
    .filter((entry) => entry.data.square_part && entry.id !== "trees")
    .toSorted((a, b) => order.indexOf(`/${a.id}`) - order.indexOf(`/${b.id}`));
}

export type SitePage = NonNullable<Awaited<ReturnType<typeof getPage>>>;
export const telephone = (value: string) => `tel:+1${value.replace(/\D/g, "")}`;

/**
 * The band a page ends on, from its "Band at the bottom" fields. A page without one, or whose band
 * points at an unpublished page, ends on the Hours & directions page's band instead.
 */
export async function endBand(page?: SitePage) {
  const link = (from?: SitePage) => {
    const [target] = from?.references?.band_page?.entries ?? [];

    // Hours & directions' own band leads there unless it's pointed elsewhere: a seed can't link a page to itself.
    if (!target) return from?.id === "visit" ? "/visit" : undefined;

    return target.id === "home" ? "/" : `/${target.id}`;
  };

  const usable = (from?: SitePage) =>
    !!(from?.data.band_headline && from.data.band_button && link(from));

  const chosen = usable(page) ? page : [await getPage("visit")].find(usable);

  return (
    chosen && {
      headline: chosen.data.band_headline!,
      label: chosen.data.band_button!,
      url: link(chosen)!,
      edit: chosen.edit.band_headline,
    }
  );
}

/**
 * Title, description, share image and "hide from search engines" from a page's SEO panel, with the
 * page's own text where the panel is empty.
 */
export function pageSeo(
  entry: any,
  fallback: { description?: string | null; image?: string } = {},
) {
  const meta = getSeoMeta(entry, { defaultDescription: fallback.description ?? undefined });

  return {
    title: meta.title,
    description: meta.description ?? undefined,
    image: meta.ogImage ?? fallback.image,
    robots: meta.robots ?? undefined,
  };
}

/** A summary with its "{flavors}" placeholder (the number of ice cream flavors) filled in. */
export const fillSummary = (text: string | undefined, counts: { flavors?: number } = {}) =>
  (text ?? "").replace(/\{flavors\}/g, String(counts.flavors ?? ""));

/** A Media library photo's address, for share images. */
export const photoUrl = (image: any): string | undefined =>
  image?.meta?.storageKey ? `/_emdash/api/media/file/${image.meta.storageKey}` : image?.src;

/** The photos in a Photos field. */
export const photoList = (rows: any): any[] =>
  Array.isArray(rows) ? rows.map((row) => row?.image).filter(Boolean) : [];
