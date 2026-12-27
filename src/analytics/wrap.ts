/** The published plugin, given this site's settings and a stand-in for the network. See index.mjs. */
import type { AnalyticsSQLBinding } from "@cloudflare/workers-types";
import plugin from "@eisbachcode/emdash-plugin-analytics/sandbox";
import type { PluginContext } from "emdash";
import { fetchFrom } from "./binding.ts";

interface Site {
  siteTag: string;
  hosts: string;
}
type Handler = (event: unknown, ctx: PluginContext) => Promise<unknown>;
type Entry = Handler | { handler: Handler };

// Cloudflare's dashboard fills in the account by itself after `?to=/`.
const ACCOUNT = ":account";
const DASHBOARD = "https://dash.cloudflare.com/?to=/:account/web-analytics";

/** What the plugin says about a token, as it is here. */
const WORDS: Record<string, string> = {
  "API token and account": "Cloudflare binding",
  "Saved.": "ANALYTICS_SQL",
  "The token can read this account's Web Analytics.": "The binding can read Web Analytics.",
};

// Cloudflare adds its script by itself, so there is nothing to check on the site.
const BEACON = " Check that the beacon is on the site.";

const reword = (said: unknown) =>
  JSON.parse(JSON.stringify(said), (_key, value) => {
    if (typeof value !== "string") return value;
    if (value.startsWith("https://dash.cloudflare.com/")) return DASHBOARD;

    return WORDS[value] ?? value.replace(BEACON, "");
  });

export function withBinding(sql: () => AnalyticsSQLBinding | undefined, { siteTag, hosts }: Site) {
  const given = Object.entries({
    // The plugin wants these two filled in. Nothing reads the first, and the second only goes in links.
    cfApiToken: "none",
    cfAccountId: ACCOUNT,
    cfSiteTag: siteTag,
    hosts,
  }).map(([key, value]) => ({ key, value }));

  const adapt = (ctx: PluginContext) => ({
    ...ctx,
    settings: {
      ...ctx.settings,
      list: async (prefix?: string) => [...(await ctx.settings.list(prefix)), ...given],
    },
    http: {
      fetch: async (url: string, init?: RequestInit) => {
        const binding = sql();

        if (!binding) throw new Error("ANALYTICS_SQL is only bound on Cloudflare.");

        return fetchFrom(binding, siteTag)(url, init);
      },
    },
  });

  const wrap = (entry: Entry, edit = (result: unknown) => result) => {
    const { handler, ...rest } = typeof entry === "function" ? { handler: entry } : entry;

    return {
      ...rest,
      handler: async (event: unknown, ctx: PluginContext) => edit(await handler(event, adapt(ctx))),
    };
  };

  const all = (entries: object = {}, edit?: (result: unknown) => unknown) =>
    Object.fromEntries(
      Object.entries(entries).map(([name, entry]) => [name, wrap(entry as Entry, edit)]),
    );

  return { hooks: all(plugin.hooks), routes: all(plugin.routes, reword) };
}
