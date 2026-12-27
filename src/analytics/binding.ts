/**
 * Answers the Analytics plugin's questions from Cloudflare's SQL binding.
 *
 * The plugin only knows how to ask Cloudflare's GraphQL API, with an API token. Its three queries are answered here
 * instead, in GraphQL's shape, so the plugin itself is used as published. It is pinned in package.json: a new version
 * may ask something else, which tests/analytics.test.mjs would show.
 */
import type { AnalyticsSQLBinding } from "@cloudflare/workers-types";

/** What the plugin sends along with a query. It never asks for more than 8 days at once, except to list sites. */
interface Variables {
  since: string;
  until: string;
  internal?: string;
  hosts?: string[];
  paths?: string[];
}

type Row = Record<string, string | number>;

// COUNT, countIf and AVG allow for sampling by themselves. A visit is a view that didn't come from the site itself,
// which is how Cloudflare counts them.
const NUMBERS = `COUNT(*) AS views, countIf(refererHost != requestHost) AS visits, AVG(sampleInterval) AS sampled`;

const DAY = "toDate(timestamp)";
const DAY_MS = 24 * 60 * 60 * 1000;

/** The most rows one query returns. The plugin asks for at most 36 paths over 8 days. */
const EVERY = 10_000;

const group = ({ views, visits, sampled, ...dimensions }: Row) => ({
  count: Number(views),
  sum: { visits: Number(visits) },
  avg: { sampleInterval: Number(sampled) },
  dimensions,
});

async function answer(sql: AnalyticsSQLBinding, siteTag: string, query: string, asked: Variables) {
  const params: Record<string, string> = {
    siteTag,
    since: `${asked.since}T00:00:00Z`,
    until: new Date(Date.parse(asked.until) + DAY_MS).toISOString(),
  };

  const where = ["siteTag = $siteTag", "bot = 0", "timestamp >= $since", "timestamp < $until"];

  if (asked.internal) {
    params.internal = asked.internal;
    where.push("requestPath NOT LIKE $internal");
  }

  const oneOf = (column: string, name: string, values: string[] = []) => {
    if (values.length === 0) return;

    for (const [index, value] of values.entries()) params[name + index] = value;
    where.push(`${column} IN (${values.map((_, index) => `$${name}${index}`).join(", ")})`);
  };

  oneOf("requestHost", "host", asked.hosts);
  oneOf("requestPath", "path", asked.paths);

  /** The numbers for each value of some columns, given as `name: column`. */
  const by = async (columns: Record<string, string>, order: string, limit: number) => {
    const names = Object.entries(columns).map(([name, column]) => `${column} AS ${name}`);

    const { data } = await sql.query<Row>({
      query: `SELECT ${names.join(", ")}, ${NUMBERS} FROM events.rumPageloadEvents WHERE ${where.join(" AND ")} GROUP BY ${Object.values(columns).join(", ")} ORDER BY ${order} LIMIT ${limit}`,
      params,
    });

    return data.map(group);
  };

  if (query.includes("query EmDashAnalyticsOverview(")) {
    const [series, pages, refs, geo, devices] = await Promise.all([
      by({ date: DAY }, "date ASC", EVERY),
      by({ requestPath: "requestPath" }, "views DESC", 20),
      by({ refererHost: "refererHost" }, "visits DESC", 20),
      by({ countryName: "clientCountryCode" }, "views DESC", 50),
      by({ deviceType: "deviceType" }, "views DESC", 10),
    ]);

    const total = (read: (day: (typeof series)[number]) => number) =>
      series.reduce((sum, day) => sum + read(day), 0);

    return {
      totals: [
        {
          count: total((day) => day.count),
          sum: { visits: total((day) => day.sum.visits) },
          avg: { sampleInterval: Math.max(1, ...series.map((day) => day.avg.sampleInterval)) },
        },
      ],
      series,
      pages,
      refs,
      geo,
      devices,
    };
  }

  if (query.includes("query EmDashAnalyticsPaths("))
    return {
      rumPageloadEventsAdaptiveGroups: await by(
        { date: DAY, requestPath: "requestPath" },
        "date ASC",
        EVERY,
      ),
    };

  // Every site in the account, for the plugin. This one is all it gets.
  if (query.includes("query EmDashAnalyticsSites("))
    return {
      rumPageloadEventsAdaptiveGroups: await by(
        { siteTag: "siteTag", requestHost: "requestHost" },
        "views DESC",
        EVERY,
      ),
    };

  throw new Error(
    "The Analytics plugin asked something src/analytics/binding.ts has no answer to.",
  );
}

/** Stands in for the plugin's `fetch`, which it only calls with a GraphQL query. */
export const fetchFrom =
  (sql: AnalyticsSQLBinding, siteTag: string) =>
  async (_url: string, init?: RequestInit): Promise<Response> => {
    const { query, variables } = JSON.parse(String(init?.body)) as {
      query: string;
      variables: Variables;
    };

    return Response.json({
      data: { viewer: { accounts: [await answer(sql, siteTag, query, variables)] } },
    });
  };
