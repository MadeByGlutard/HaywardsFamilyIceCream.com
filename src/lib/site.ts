import { getEmDashEntry, getSeoMeta, getSiteSettings } from "emdash";

/** Social links are saved in Settings as a username; a full address works too. */
const profile = (site: string, value: string | undefined) => {
  const name = value?.trim().replace(/^@/, "");
  return name ? (/^https?:/.test(name) ? name : `${site}/${name}`) : undefined;
};

/** Store info, with the directions link and the social links from Settings. */
export async function getLocation() {
  const [{ entry }, settings] = await Promise.all([
    getEmDashEntry("store", "milford"),
    getSiteSettings(),
  ]);
  if (!entry)
    throw new Error("Store info is missing. Complete EmDash setup with the bundled seed.");
  const { address, locality } = entry.data;
  return {
    edit: entry.edit,
    data: {
      ...entry.data,
      facebook: profile("https://www.facebook.com", settings.social?.facebook),
      instagram: profile("https://www.instagram.com", settings.social?.instagram),
      directions: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`Hayward's Ice Cream of Milford, ${address}, ${locality}`)}`,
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
  fallback: { title: string; description?: string | null; image?: string },
) {
  const meta = entry
    ? getSeoMeta(entry, {
        defaultTitle: fallback.title,
        defaultDescription: fallback.description ?? undefined,
      })
    : undefined;
  return {
    title: meta?.title || fallback.title,
    description: meta?.description ?? fallback.description ?? undefined,
    image: meta?.ogImage ?? fallback.image,
    robots: meta?.robots ?? undefined,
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
