// What scripts/preview.mjs and scripts/clone.mjs need to know about this site. Those files, their tests, the
// workflow and src/lib/new-fields.ts are the same in every site that has these previews.
import { PRODUCTION_D1, PRODUCTION_R2 } from "./cloudflare.config.ts";

export default {
  /** Production's Worker. A preview's database, bucket and sessions are named `<worker>-<branch>`. */
  worker: "haywardsfamilyicecream-com",
  /** Production's D1 database and R2 bucket, by name. They are only read. */
  database: PRODUCTION_D1.name,
  bucket: PRODUCTION_R2,
  /**
   * What to copy from plugins' storage: `true` for a whole collection, or a list of IDs. The rest stays behind.
   * Here, what was last read from Square, which flavor there each entry in Flavors is, and the tub counts, and not the switch that lets a copy change
   * Square or the log of who moved a tub.
   */
  pluginData: { "haywards-admin": { square: ["snapshot"], links: true, tubs: true } },
};
