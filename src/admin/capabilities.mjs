/**
 * What the site's own plugin may do in EmDash. Declared twice: to Astro (index.mjs) and to EmDash (plugin.ts).
 *
 * @type {import("emdash").PluginCapability[]}
 */
export const CAPABILITIES = [
  "hooks.content-policy:register",
  "content:read",
  // Only to note when an allergen was unticked. Flavors are written through EmDash itself (src/square/entries.ts).
  "content:write",
  "media:bytes:read",
];
