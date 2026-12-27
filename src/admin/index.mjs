// The site's own admin pages, and what Flavors adds to EmDash's: tub counts and the connection to Square.
import { CAPABILITIES } from "./capabilities.mjs";

/** @returns {import("emdash").PluginDescriptor} */
export function haywardsAdmin() {
  return {
    id: "haywards-admin",
    displayName: "Hayward's admin",
    description:
      "Made for this site (src/admin): flavors, tub counts and the connection to Square.",
    version: "2.0.0",
    format: "native",
    entrypoint: "/src/admin/plugin.ts",
    adminEntry: "/src/admin/admin.tsx",
    capabilities: CAPABILITIES,
    adminPages: [
      { path: "/tubs", label: "Tub counts", icon: "snowflake", group: "Menu & flavors" },
      { path: "/square", label: "Square", icon: "list", group: "Menu & flavors" },
    ],
  };
}
