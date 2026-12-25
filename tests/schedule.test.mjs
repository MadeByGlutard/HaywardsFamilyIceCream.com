import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  dayName,
  milfordDay,
  pickPeriod,
  scheduleOrder,
  lastDay,
  accentOf,
  isClosed,
  isTrees,
  daysBetween,
  reopeningText,
} from "../src/lib/schedule-dates.ts";
import { byName, sharedOptions } from "../src/lib/catalog-text.ts";

const seed = JSON.parse(await readFile(new URL("../seed/seed.json", import.meta.url), "utf8"));
const square = await readFile(new URL("../seed/square.json", import.meta.url), "utf8");

const periods = seed.content.schedule
  .filter((e) => e.status === "published")
  .map((e) => ({ slug: e.slug, data: e.data, edit: {}, start: milfordDay(e.data.start_date) }))
  .filter((p) => p.start);

const at = (day) => pickPeriod(scheduleOrder(periods), day)?.slug;

test("seeded periods are dated on Milford’s calendar", () => {
  assert.equal(milfordDay("2026-11-27T00:00:00-05:00"), "2026-11-27");

  // 11:30pm on Christmas Eve in Milford is still the 24th, although UTC has moved on.
  assert.equal(milfordDay("2026-12-25T04:30:00Z"), "2026-12-24");
});

test("there is always a period, and each runs until the next one starts", () => {
  assert.equal(at("2025-01-01"), "thanksgiving-2026", "before the first period");
  assert.equal(at("2026-11-22"), "thanksgiving-2026");
  assert.equal(at("2026-11-26"), "thanksgiving-2026");
  assert.equal(at("2026-11-27"), "trees-2026");
  assert.equal(at("2026-12-23"), "trees-2026");
  assert.equal(at("2026-12-24"), "winter-2026");
  assert.equal(at("2027-01-10"), "ice-cream-2026");
  assert.equal(at("2027-06-01"), "ice-cream-2026", "until staff schedule the next one");
  const trees = periods.find((s) => s.slug === "trees-2026");
  assert.equal(lastDay(trees, periods), "2026-12-23");

  assert.equal(
    lastDay(
      periods.find((s) => s.slug === "ice-cream-2026"),
      periods,
    ),
    undefined,
  );

  assert.equal(pickPeriod([], "2026-12-25"), undefined);
});

test("a period is complete: nothing else supplies its hours or headline", () => {
  const fields = seed.collections.find((c) => c.slug === "schedule").fields;
  const required = fields.filter((f) => f.required).map((f) => f.slug);

  // Optional: the home page button, the banner, the Trees & wreaths menu tick, and photos (without them the home page shows the Home page's own).
  assert.deepEqual(
    fields.filter((f) => !f.required).map((f) => f.slug),
    ["button_label", "button_url", "banner_text", "trees_in_menu", "photos"],
  );

  for (const p of seed.content.schedule)
    for (const slug of required)
      assert.ok(
        p.data[slug] || (p.slug === "summer-2027" && slug === "start_date"),
        `${p.slug}.${slug}`,
      );

  assert.ok(
    !seed.collections
      .find((c) => c.slug === "store")
      .fields.some((f) => /hours|banner/.test(f.slug) && !f.slug.endsWith("_label")),
    "Store info holds no hours, only the heading above them",
  );

  assert.ok(!seed.content.site_pages.find((p) => p.slug === "home").data.headline);
});

test("schedule labels and accents", () => {
  const bySlug = Object.fromEntries(periods.map((s) => [s.slug, s]));
  assert.equal(accentOf(bySlug["trees-2026"].data), "green");
  assert.equal(accentOf(bySlug["winter-2026"].data), "red");
  assert.ok(isTrees(bySlug["trees-2026"].data) && isClosed(bySlug["thanksgiving-2026"].data));

  assert.deepEqual(
    scheduleOrder(periods).map((s) => s.slug),
    ["thanksgiving-2026", "trees-2026", "winter-2026", "ice-cream-2026"],
  );

  assert.equal(daysBetween("2026-12-21", "2027-01-02"), 12);
});

test("seed content invents no closing times, prices or dates", () => {
  // Confirmed by the owner: 8pm standard, 9pm in summer. The tree lot's closing
  // time is not confirmed for 2026.
  const text =
    JSON.stringify(seed.content.schedule) + JSON.stringify(seed.content.menu_wording) + square;

  assert.doesNotMatch(text, /\$\s?\d/, "no prices");

  const closings = [...text.matchAll(/\b(1[0-2]|[1-9])(:\d\d)?\s?pm\b/gi)].map((m) =>
    m[0].toLowerCase(),
  );

  assert.deepEqual(
    [...new Set(closings)].filter((t) => !["8pm", "9pm"].includes(t)),
    [],
    "only confirmed closing times (8pm, 9pm); leave others out",
  );

  assert.doesNotMatch(
    text,
    /\[[^\]"]*(confirm|time|date)[^\]"]*\]/,
    "no draft placeholders in public copy",
  );

  assert.equal(
    seed.content.schedule.find((p) => p.slug === "ice-cream-2026").data.status_text,
    "Open daily, 11am to 8pm",
  );

  const summer = seed.content.schedule.find((p) => p.slug === "summer-2027");
  assert.ok(!summer.data.start_date, "summer hours have no set dates until staff give one");
  assert.equal(summer.data.status_text, "Open daily, 11am to 9pm");
});

test("the forms stay short, with no prices", () => {
  // Store info, Pages and periods also hold the text and photos that used to be in the templates (Nov 2026).
  const most = { schedule: 12, menu_wording: 4, store: 23, jobs: 3, site_pages: 17, posts: 5 };

  assert.deepEqual(
    seed.collections.map((c) => c.slug),
    Object.keys(most),
  );

  for (const c of seed.collections) {
    assert.ok(c.fields.length <= most[c.slug], `${c.slug} has ${c.fields.length} fields`);
    assert.ok(!c.fields.some((f) => /price/.test(f.slug)));
  }
});

test("days have the right suffix", () => {
  const days = Array.from({ length: 31 }, (_, i) =>
    dayName(`2027-01-${String(i + 1).padStart(2, "0")}`)
      .split(" ")
      .at(-1),
  );

  const special = { 1: "st", 2: "nd", 3: "rd", 21: "st", 22: "nd", 23: "rd", 31: "st" };

  assert.deepEqual(
    days,
    days.map((_, i) => `${i + 1}${special[i + 1] ?? "th"}`),
  );

  assert.equal(dayName("2026-11-27"), "Friday, November 27th");
  assert.equal(dayName("2027-01-10", "short"), "Sun, Jan 10th");
});

test("a break names its reopening day once the next open period has a date", () => {
  const winter = periods.find((p) => p.slug === "winter-2026");

  const next = (start, kind = "Open", slug = "next") => ({
    slug,
    data: { title: slug, kind },
    edit: {},
    start,
  });

  const store = seed.content.store[0].data;
  const wording = { line: store.reopening_line, banner: store.reopening_note };
  const breaks = periods.filter((p) => p.slug !== "ice-cream-2026");

  const says = (extra, period = winter, today = "2026-12-26") =>
    reopeningText(period, [...breaks, ...extra], today, wording);

  assert.equal(
    reopeningText(winter, periods, "2026-12-26", wording).line,
    "Reopening Sunday, January 10th",
    "as seeded",
  );

  assert.deepEqual(says([next("2027-01-10")]), {
    line: "Reopening Sunday, January 10th",
    shortLine: "Reopening Sun, Jan 10th",
    banner: "We’re on winter break. We reopen Sunday, January 10th.",
  });

  assert.equal(
    says([next("2027-01-15")]).line,
    "Reopening Friday, January 15th",
    "follows the date",
  );

  assert.deepEqual(says([]), {}, "no dated period: the text as written");

  assert.equal(
    says([next("2027-01-04", "Closed", "longer"), next("2027-01-10")]).line,
    "Reopening Sunday, January 10th",
    "another closed period isn’t reopening",
  );

  assert.deepEqual(says([next("2027-01-04", "Closed")]), {});

  // Thanksgiving's own text already gives the day; open periods never change.
  assert.deepEqual(
    says(
      [],
      periods.find((p) => p.slug === "thanksgiving-2026"),
      "2026-11-23",
    ),
    {},
  );

  assert.deepEqual(
    says(
      [next("2027-01-10")],
      periods.find((p) => p.slug === "trees-2026"),
      "2026-12-01",
    ),
    {},
  );

  const quiet = { ...winter, data: { ...winter.data, banner_text: "" } };

  assert.deepEqual(
    says([next("2027-01-10")], quiet),
    { line: "Reopening Sunday, January 10th", shortLine: "Reopening Sun, Jan 10th" },
    "no banner stays no banner",
  );

  const reworded = { line: "Back {date}", banner: "See you {date}!" };
  assert.deepEqual(
    reopeningText(winter, periods, "2026-12-26", reworded),
    {
      line: "Back Sunday, January 10th",
      shortLine: "Back Sun, Jan 10th",
      banner: "We’re on winter break. See you Sunday, January 10th!",
    },
    "staff choose the words",
  );
  assert.deepEqual(
    reopeningText(winter, periods, "2026-12-26", {}),
    {},
    "without wording, the text as written",
  );
});

test("the navigation links to every page", () => {
  const primary = seed.menus.find((menu) => menu.name === "primary");

  assert.deepEqual(
    primary.items.map((item) => item.ref).toSorted(),
    seed.content.site_pages
      .filter((p) => p.slug !== "not-found")
      .map((p) => p.id)
      .toSorted(),
    "every page but Page not found is in Main navigation",
  );

  const footerOnly = seed.content.site_pages
    .filter((p) => !p.data.top_menu && p.slug !== "not-found")
    .map((p) => p.slug)
    .toSorted();

  assert.deepEqual(footerOnly, ["blog", "jobs"], "Join our team and Blog are in the footer only");
  for (const item of primary.items) assert.equal(item.collection, "site_pages");
});

test("jobs make no claims about pay, ages or hours", () => {
  const text = JSON.stringify(seed.content.jobs);
  assert.doesNotMatch(text, /\$|\bper hour\b|\bage\b|\b1[4-8]\b|\b\d{1,2}(am|pm)\b/i);

  for (const job of seed.content.jobs)
    assert.equal(job.data.hiring, false, `${job.slug}: only staff say when they're hiring`);
});

test("menu helpers", () => {
  assert.equal(sharedOptions(["24-inch", "24-inch", "24-inch", undefined]), "24-inch");

  assert.deepEqual(
    byName(["Snickers", "S’mores", "Strawberry"].map((name) => ({ name }))).map((e) => e.name),
    ["S’mores", "Snickers", "Strawberry"],
  );
});
