/** The published plugin, given this site's settings and a stand-in for the network. See index.mjs. */
import type { AnalyticsSQLBinding } from "@cloudflare/workers-types";
import plugin from "@eisbachcode/emdash-plugin-analytics/sandbox";
import type { PluginContext } from "emdash";
import { fetchFrom } from "./binding.ts";
import { ENTRIES } from "./index.mjs";

interface Site {
  siteTag: string;
  hosts: string;
}
type Handler = (event: unknown, ctx: PluginContext) => Promise<unknown>;
type Entry = Handler | { handler: Handler };

/**
 * Buttons left out. Refresh: opening the page reads new numbers anyway. Check setup and Open in Cloudflare: for whoever
 * sets a site up, and a failing sync says so on the page. Per entry: index.mjs leaves that page out.
 */
const isExtra = (item: unknown) => {
  const { action_id, target } = (item ?? {}) as {
    action_id?: string;
    target?: { path?: string; url?: string };
  };

  return (
    action_id === "analytics:page:refresh" ||
    action_id === "analytics:setup" ||
    target?.path === ENTRIES ||
    target?.url?.startsWith("https://dash.cloudflare.com/")
  );
};

// Cloudflare adds its script by itself, so there is nothing to check on the site.
const BEACON = " Check that the beacon is on the site.";

/** What the plugin shows, without those. */
const tidy = (shown: unknown) =>
  JSON.parse(JSON.stringify(shown), (_key, value) => {
    if (Array.isArray(value)) return value.filter((item) => !isExtra(item));

    return typeof value === "string" ? value.replace(BEACON, "") : value;
  });

export function withBinding(sql: () => AnalyticsSQLBinding | undefined, { siteTag, hosts }: Site) {
  const given = Object.entries({
    // The plugin wants these two filled in, but a binding has no use for them.
    cfApiToken: "none",
    cfAccountId: "none",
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

  return { hooks: all(plugin.hooks), routes: all(plugin.routes, tidy) };
}
