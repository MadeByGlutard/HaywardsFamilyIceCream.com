import assert from "node:assert/strict";
import test from "node:test";
import { analytics } from "../src/analytics/index.mjs";
import { withBinding } from "../src/analytics/wrap.ts";

const today = new Date().toISOString().slice(0, 10);

/** What each column holds in the one row the pretend binding has. */
const ROW = {
  "toDate(timestamp)": today,
  requestPath: "/visit",
  refererHost: "www.google.com",
  clientCountryCode: "US",
  deviceType: "mobile",
  siteTag: "this-site",
  requestHost: "example.com",
};

/** Opens the plugin's own page, with a pretend ANALYTICS_SQL that has 193 views and 190 visits for today. */
async function open(input = {}, { fails = false } = {}) {
  const asked = [];

  const sql = {
    query: async (question) => {
      if (fails) throw new Error("no such dataset");

      asked.push(question);

      const [, columns] = /^SELECT (.+?), COUNT/.exec(question.query);

      const row = Object.fromEntries(
        columns.split(", ").map((column) => {
          const [from, to] = column.split(" AS ");

          return [to, ROW[from]];
        }),
      );

      return { data: [{ ...row, views: 193, visits: 190, sampled: 1 }] };
    },
  };

  const plugin = withBinding(() => sql, { siteTag: "this-site", hosts: "example.com" });
  const kept = new Map();

  const ctx = {
    settings: { list: async () => [] },
    kv: {
      get: async (key) => kept.get(key) ?? null,
      set: async (key, value) => void kept.set(key, value),
    },
    site: { url: "https://preview.example.net", trailingSlash: "ignore" },
    log: console,
    storage: {},
  };

  const page = await plugin.routes.admin.handler(
    { input: { type: "page_load", page: "/analytics", ...input }, ui: { locale: "en" } },
    ctx,
  );

  return { asked, page: JSON.stringify(page) };
}

test("the plugin shows what the binding answers", async () => {
  const { asked, page } = await open();

  assert.match(page, /"label":"Visits, last 30 days","value":"190"/);
  assert.match(page, /"label":"Page views, last 30 days","value":"193"/);
  assert.match(page, /"path":"\/visit\/?","views":193,"visits":190/);
  for (const label of ["www.google.com", "United States", "Mobile"])
    assert.ok(page.includes(`{"label":"${label}","visits":190}`), label);

  for (const { query, params } of asked) {
    assert.match(query, /siteTag = \$siteTag AND bot = 0/);
    assert.match(query, /requestPath NOT LIKE \$internal AND requestHost IN \(\$host0\)/);
    assert.equal(params.siteTag, "this-site");
    assert.equal(params.host0, "example.com");

    // Longer windows come back sampled, so far too low.
    const days = (Date.parse(params.until) - Date.parse(params.since)) / 86_400_000;

    assert.ok(days <= 8, `${days} days`);
  }
});

test("nothing asks for a token or an account", async () => {
  const { page } = await open({ type: "block_action", action_id: "analytics:setup", value: "30" });

  assert.match(page, /"check":"Cloudflare access","status":"OK"/);
  assert.match(page, /"check":"Site tag","status":"OK"/);
  assert.doesNotMatch(page, /token|account/i);
  assert.deepEqual(Object.keys(analytics.settingsSchema), [
    "provider",
    "syncInterval",
    "retentionDays",
    "chunkSize",
  ]);
  assert.ok(!analytics.capabilities.includes("network:request"));
});

test("links go to Cloudflare's dashboard without an account ID", async () => {
  const { page } = await open();
  const links = page.match(/https:\/\/dash\.cloudflare\.com[^"]*/g);

  assert.deepEqual(
    [...new Set(links)],
    ["https://dash.cloudflare.com/?to=/:account/web-analytics"],
  );
});

test("a failing binding says so instead of showing nothing", async () => {
  const { page } = await open(
    { type: "block_action", action_id: "analytics:setup", value: "30" },
    { fails: true },
  );

  assert.match(page, /no such dataset/);
});
