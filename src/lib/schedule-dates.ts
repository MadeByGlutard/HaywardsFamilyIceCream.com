/**
 * Pure period/date helpers (no EmDash imports) so they can be unit-tested
 * with plain Node: see tests/schedule.test.mjs.
 */

/** Every date decision is made on Milford's calendar, not the server's. */
export const TIME_ZONE = "America/New_York";

/** The period fields these helpers read. */
export interface PeriodFields {
  title: string;
  /** What's happening: 'Closed', 'Trees & wreaths' or 'Open'. */
  kind?: string;
}

export const isTrees = (period?: PeriodFields) => period?.kind === "Trees & wreaths";
export const isClosed = (period?: PeriodFields) => period?.kind === "Closed";

/** Calendar day (YYYY-MM-DD) in Milford for a Date or an ISO string. */
export function milfordDay(value: Date | string | undefined | null): string | undefined {
  if (!value) return undefined;

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;

  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export interface PeriodEntry<T extends PeriodFields = PeriodFields> {
  slug: string;
  data: T;
  edit: Record<string, Record<string, string> | undefined>;
  /** First day, on Milford's calendar. */
  start: string;
}

/** Green while the tree lot is open, otherwise red (`[data-accent=…]` in theme.css). */
export type Accent = "red" | "green";
export const accentOf = (period?: PeriodFields): Accent => (isTrees(period) ? "green" : "red");

/** The period in force on a day: the last one to have started, or the first one if none has. */
export const pickPeriod = <E extends PeriodEntry<any>>(
  periods: E[],
  day: string,
): E | undefined => {
  const ordered = scheduleOrder(periods);

  return ordered.filter((period) => period.start <= day).at(-1) ?? ordered[0];
};

/** Periods by first day. */
export const scheduleOrder = <E extends PeriodEntry<any>>(periods: E[]): E[] =>
  periods.toSorted((a, b) => a.start.localeCompare(b.start) || a.slug.localeCompare(b.slug));

/** A period's last day: the day before the next one starts. Undefined for the last period. */
export function lastDay(period: PeriodEntry<any>, all: PeriodEntry<any>[]): string | undefined {
  const next = scheduleOrder(all).find((other) => other.start > period.start)?.start;
  if (!next) return undefined;

  const d = new Date(`${next}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);

  return d.toISOString().slice(0, 10);
}

const ordinals = new Intl.PluralRules("en-US", { type: "ordinal" });
const SUFFIX: Record<string, string> = { one: "st", two: "nd", few: "rd", other: "th" };

/** "Sunday, January 10th", or "Sun, Jan 10th" where there isn't room. Never a mix of the two. */
export function dayName(day: string, width: "long" | "short" = "long") {
  const date = new Date(`${day}T12:00:00Z`);

  const text = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: width,
    month: width,
    day: "numeric",
  }).format(date);

  return text + SUFFIX[ordinals.select(date.getUTCDate())];
}

/** Staff's wording with its "{date}" filled in. */
export const withDay = (text: string, day: string, width?: "long" | "short") =>
  text.replaceAll("{date}", dayName(day, width));

/**
 * What a closed period says once a later, open one has a date: that day, in place of its hours
 * line and of any "we'll post our reopening day" in its banner. Text with a number in it already
 * gives a day or time (Thanksgiving's), so it stays as staff wrote it. `wording` is Store info's,
 * with "{date}" for the day; without it, the period's own text stays.
 */
export function reopeningText(
  period: PeriodEntry<any>,
  all: PeriodEntry<any>[],
  today: string,
  wording: { line?: string; banner?: string },
): { line?: string; shortLine?: string; banner?: string } {
  const opens =
    isClosed(period.data) &&
    scheduleOrder(all).find((other) => other.start > today && !isClosed(other.data))?.start;

  if (!opens) return {};

  const { status_text: line = "", banner_text: banner = "" } = period.data;

  const kept = banner
    .split(/(?<=[.!?])\s+/)
    .filter((part: string) => part.trim() && !/reopen/i.test(part));

  return {
    ...(!wording.line || /\d/.test(line)
      ? {}
      : { line: withDay(wording.line, opens), shortLine: withDay(wording.line, opens, "short") }),
    ...(!wording.banner || !banner.trim() || /\d/.test(banner)
      ? {}
      : { banner: [...kept, withDay(wording.banner, opens)].join(" ") }),
  };
}

/** Whole days from one calendar day to another (negative if `to` is earlier). */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
