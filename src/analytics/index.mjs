import published from "@eisbachcode/emdash-plugin-analytics";

/** Settings this site has no use for: it reads through a binding (plugin.ts), for one site (site.mjs). */
const SETTLED = new Set(["cfApiToken", "cfAccountId", "cfSiteTag", "hosts"]);

/** The plugin's page with the numbers of every entry, which is more than anyone here needs. */
export const ENTRIES = "/analytics/content";

/**
 * Visitor numbers on the dashboard: the published Analytics plugin, reading Cloudflare Web Analytics through the
 * ANALYTICS_SQL binding in place of an API token. It has no access to the network.
 *
 * src/analytics and its test are the same in Hayward's, Pizza Academy and Magnusson Farm, apart from site.mjs.
 *
 * @type {import("emdash").PluginDescriptor}
 */
export const analytics = {
  ...published,
  entrypoint: "/src/analytics/plugin.ts",
  capabilities: published.capabilities.filter((capability) => capability !== "network:request"),
  allowedHosts: [],
  adminPages: published.adminPages.filter(({ path }) => path !== ENTRIES),
  settingsSchema: Object.fromEntries(
    Object.entries(published.settingsSchema).filter(([key]) => !SETTLED.has(key)),
  ),
};
