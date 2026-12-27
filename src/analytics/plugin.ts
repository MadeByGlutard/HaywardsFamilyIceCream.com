import type { AnalyticsSQLBinding } from "@cloudflare/workers-types";
import { env } from "cloudflare:workers";
import * as site from "./site.mjs";
import { withBinding } from "./wrap.ts";

export default withBinding(
  () => (env as unknown as { ANALYTICS_SQL?: AnalyticsSQLBinding }).ANALYTICS_SQL,
  site,
);
