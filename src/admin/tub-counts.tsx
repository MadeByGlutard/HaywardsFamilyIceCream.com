import { Badge, Banner, Button, Input, Loader, Table, Tabs } from "@cloudflare/kumo";
import * as React from "react";
import { Actions, Sheet, sheetCss } from "./sheet";
import {
  applyChange,
  type Change,
  changeText,
  COUNTS,
  MAX_COUNT,
  repeatKey,
  type Tubs,
  UNDO_MS,
  undoChange,
} from "./tub-flow";

/**
 * Tub counts, built around where a tub is. On a phone: pick a place, see the flavors there, and
 * tap the one next move. Each flavor's sheet sets all its counts at once. On a wide screen the
 * A–Z table is the page. Built from EmDash's own components, like the Square page. Every change shows at once and can be undone for a while;
 * repeating the same move adds up under one Undo.
 */
type Place = "hard" | "back" | "front" | "cab";
interface Row extends Tubs {
  id: string;
  name: string;
  type: string;
}
interface LogEntry {
  at: string;
  text: string;
  by: string;
}
interface Reply {
  rows: Row[];
  changes: LogEntry[];
  done?: { text: string; change: Change } | null;
  failed?: string;
}
type Open =
  | { kind: "flavor"; id: string; from: HTMLElement | null }
  | { kind: "batch"; from: HTMLElement | null }
  | null;
interface Snack {
  id: number;
  text: string;
  /** Something else that just went wrong, said above it. */
  also?: string;
  /** A note (nothing to move, couldn't undo) has no Undo. */
  note?: boolean;
}
interface Move {
  text: string;
  aria: string;
  stop?: boolean;
  run: () => void;
}
/** Taps shown under one Undo: what they were, how many, and what the server said went through. */
interface Group {
  flavor: string;
  shown: Change;
  n: number;
  ok: number;
  server: Change | null;
}

const PLACES: Array<[Place, string, string]> = [
  ["hard", "Hardening", "Hardening"],
  ["back", "Back", "Back freezer"],
  ["front", "Front", "Front freezer"],
  ["cab", "Cabinets", "Cabinets"],
];
const HERE: Record<Place, string> = {
  hard: "In Hardening",
  back: "In the back freezer",
  front: "In the front freezer",
  cab: "In the cabinets",
};
const EMPTY_TITLE: Record<Place, string> = {
  hard: "Nothing in Hardening",
  back: "The back freezer is empty",
  front: "The front freezer is empty",
  cab: "Nothing in the cabinets",
};
const EMPTY_HINT: Record<Place, string> = {
  hard: "Tap Made a batch when tubs come off the machine.",
  back: "Move tubs here from Hardening.",
  front: "Move tubs here from the back freezer.",
  cab: "Move one up from the front freezer.",
};
const URL = "/_emdash/api/plugins/haywards-admin/tubs";
const headers = { "Content-Type": "application/json", "X-EmDash-Request": "1" };
const has = (r: Row, p: Place) => (p === "cab" ? r.cab : r[p] > 0);
const whole = (v: string, min: number) =>
  /^\d+$/.test(v.trim()) && +v >= min && +v <= MAX_COUNT ? +v : null;

/** Times in Milford, wherever the phone thinks it is. */
const zone = { timeZone: "America/New_York" } as const;
const when = (at: string) => {
  const d = new Date(at);
  const day = (x: Date) =>
    x.toLocaleDateString("en-US", { ...zone, month: "short", day: "numeric" });
  const time = d.toLocaleTimeString("en-US", { ...zone, hour: "numeric", minute: "2-digit" });
  return day(new Date()) === day(d) ? `Today ${time}` : `${day(d)}, ${time}`;
};

/** Repeated moves add up; a batch already says how many tubs. */
const total = ({ shown, n }: Group) => (n > 1 ? { ...shown, count: n } : shown) as Change;

// EmDash's own components (Kumo) do the page's frame: header, search, table, messages. What people
// tap at the freezer is drawn here: the place picker, one-tap moves, counters, sheets that come up
// from the bottom on a phone, and the Undo bar. Colors are the admin's, or 4.5:1 in light and dark.
const css = `
.tc-wide { display: none; }
@media (min-width: 1024px) { .tc-narrow { display: none; } .tc-wide { display: grid; } }
.tc button { cursor: pointer; touch-action: manipulation; }
.tc button:disabled { cursor: default; }
.tc button:focus-visible { outline: 3px solid var(--tc-go); outline-offset: 2px; }
.tc input::placeholder { color: var(--tc-muted); opacity: 1; }
.tc input[type="search"] { min-height: 44px; }
.tc-view .kumo-tabs-list { height: 48px; }
.tc-view [role="tab"] { color: var(--text-color-kumo-default); }
.tc-stick { position: sticky; top: var(--tc-sticky, 0px); z-index: 2; margin-block: -8px; padding-block: 8px; background: var(--color-kumo-elevated); }
.tc-places { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 3px; border-radius: 12px; background: var(--tc-raised); border: 1px solid var(--tc-line); }
.tc-places button { min-height: 56px; border-radius: 9px; color: var(--tc-muted); display: grid; place-content: center; gap: 1px; text-align: center; }
.tc-places b { font-size: 1.25rem; line-height: 1.15; font-weight: 600; font-variant-numeric: tabular-nums; }
.tc-places span { font-size: .75rem; font-weight: 600; line-height: 1.2; }
.tc-places button[aria-selected="true"] { background: var(--tc-lift); color: var(--text-color-kumo-default); box-shadow: 0 1px 2px rgba(0, 0, 0, .12), 0 1px 6px rgba(0, 0, 0, .08), 0 0 0 1px var(--tc-edge); }
.tc-places button[aria-selected="true"] b { font-weight: 700; }
.tc-places button:not([aria-selected="true"]):active { background: var(--tc-line); }
.tc-view { justify-self: start; }
.tc-group, .tc-all-head { border-bottom: 1px solid var(--tc-line); color: var(--tc-muted); }
.tc-all-head { position: sticky; top: var(--tc-sticky, 0px); z-index: 1; background: var(--color-kumo-elevated); }
.tc-group { padding: 10px 0 8px; font-size: .8125rem; font-weight: 600; }
.tc-row { display: grid; grid-template-columns: 3rem minmax(0, 1fr) auto; align-items: center; column-gap: 8px; min-height: 76px; padding-block: 8px; }
.tc-row + .tc-row { border-top: 1px solid var(--tc-line); }
.tc-row.cab { grid-template-columns: minmax(0, 1fr) auto; }
.tc-row.left b { color: var(--tc-muted); font-weight: 500; }
.tc-count { font-size: 1.75rem; line-height: 1; font-weight: 700; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.tc-count.none { color: var(--tc-muted); font-weight: 500; }
.tc-who { min-height: 48px; min-width: 0; text-align: left; border-radius: 8px; }
.tc-who b { display: block; font-size: 1rem; font-weight: 600; line-height: 1.25; overflow-wrap: anywhere; }
.tc-who span { display: block; margin-top: 2px; font-size: .8125rem; color: var(--tc-muted); }
.tc-pill { min-height: 44px; padding-inline: 16px; border-radius: 22px; background: var(--tc-go-tint); color: var(--tc-go); font-size: .9375rem; font-weight: 650; white-space: nowrap; }
.tc-pill:disabled { opacity: .45; }
.tc-pill:active:not(:disabled) { background: var(--tc-go-press); }
.tc-pill.stop { background: var(--tc-stop-tint); color: var(--tc-stop); }
.tc-pill.stop:active { background: var(--tc-stop-press); }
@media (hover: hover) { .tc-pill:hover { background: var(--tc-go-press); } .tc-pill.stop:hover { background: var(--tc-stop-press); } }
.tc-all, .tc-all-head { display: grid; grid-template-columns: minmax(0, 1fr) repeat(3, 2.25rem) 2.75rem; column-gap: 4px; align-items: center; text-align: center; }
.tc-all-head { padding-block: 10px 8px; font-size: .75rem; font-weight: 600; }
.tc-all { width: 100%; min-height: 56px; padding-block: 6px; border-bottom: 1px solid var(--tc-line); font-variant-numeric: tabular-nums; }
.tc-all:active { background: var(--tc-raised); }
.tc-scroll { max-height: max(360px, calc(100dvh - 260px)); overflow: auto; scroll-padding-block: 52px 8px; }
.tc-scroll thead th { position: sticky; top: 0; z-index: 1; }
.tc-snack { position: fixed; z-index: 60; inset-inline: calc(12px + var(--tc-left, 0px)) 12px; bottom: max(12px, env(safe-area-inset-bottom, 0px)); max-width: 456px; min-height: 56px; margin-inline: auto; padding: 4px 4px 4px 16px; border-radius: 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px; background: light-dark(#1d2024, #f2f4f6); color: light-dark(#f2f4f6, #111316); font-size: .875rem; font-weight: 500; box-shadow: 0 8px 24px rgba(0, 0, 0, .3); }
.tc-snack em { display: block; font-style: normal; font-weight: 400; }
.tc-snack button { min-height: 48px; padding-inline: 14px; border-radius: 9px; color: light-dark(#8fb8ff, #1a5fd0); font-weight: 700; }
/* The last row can always scroll clear of the Undo bar. */
.tc.has-snack { padding-bottom: 88px; }

.tc-label { font-size: .8125rem; font-weight: 600; color: var(--tc-muted); }
.tc-field { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 68px; font-size: 1rem; font-weight: 600; }
.tc-field + .tc-field { border-top: 1px solid var(--tc-line); }
.tc-step { display: grid; grid-template-columns: 52px 60px 52px; gap: 8px; align-items: center; }
.tc-round { width: 52px; height: 52px; border-radius: 50%; border: 1px solid var(--tc-line); background: var(--tc-raised); font-size: 1.5rem; line-height: 1; }
.tc-round:active:not(:disabled) { background: var(--tc-line); }
.tc-round:disabled { opacity: .4; }
.tc-step input { width: 100%; min-width: 0; height: 48px; text-align: center; background: transparent; border: 0; border-bottom: 2px solid var(--tc-edge); border-radius: 0; font-size: 1.75rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.tc-step input:focus-visible { outline: 0; border-bottom-color: var(--tc-go); box-shadow: 0 1px 0 var(--tc-go); }
.tc-step input[aria-invalid="true"] { border-bottom-color: var(--tc-stop); }
.tc-step.big { grid-template-columns: 60px minmax(0, 1fr) 60px; }
.tc-step.big .tc-round { width: 60px; height: 60px; }
.tc-step.big input { height: 64px; font-size: 2.5rem; }
.tc-cab { position: relative; width: 64px; height: 36px; border-radius: 18px; background: var(--tc-edge); }
.tc-cab::before { content: ""; position: absolute; inset: -6px; }
.tc-cab::after { content: ""; position: absolute; top: 4px; left: 4px; width: 28px; height: 28px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, .3); transition: translate .15s; }
.tc-cab[aria-checked="true"] { background: var(--tc-in); }
.tc-cab[aria-checked="true"]::after { translate: 28px; }
.tc-picks { display: grid; gap: 4px; max-height: 220px; overflow-y: auto; overscroll-behavior: contain; padding: 3px; margin: -3px; }
.tc-pick { min-height: 48px; padding-inline: 12px; border-radius: 10px; border: 1px solid transparent; background: var(--tc-raised); text-align: left; font-weight: 500; }
.tc-pick[aria-pressed="true"] { border-color: var(--tc-go); background: var(--tc-go-tint); color: var(--tc-go); font-weight: 650; }
@media (max-width: 359px) {
  .tc-row { grid-template-columns: 2.5rem minmax(0, 1fr) auto; }
  .tc-count { font-size: 1.5rem; }
  .tc-pill { padding-inline: 12px; }
  .tc-step { grid-template-columns: 44px 56px 44px; }
  .tc-step:not(.big) .tc-round { width: 44px; height: 44px; }
}
@media (prefers-reduced-motion: reduce) { .tc-cab::after { transition: none; } }
`;
const CARD = "overflow-hidden rounded-xl border border-kumo-line bg-kumo-base";
const TAP = "min-h-11";
const Count = ({ n }: { n: number }) =>
  n ? <span className="font-semibold">{n}</span> : <Dash said="None" />;
const Dash = ({ said }: { said: string }) => (
  <span className="text-kumo-subtle">
    <span aria-hidden="true">–</span>
    <span className="sr-only">{said}</span>
  </span>
);
const InOut = ({ cab }: { cab: boolean }) =>
  cab ? <Badge variant="success">In</Badge> : <Dash said="Out" />;
const Note = ({ title, children }: { title?: string; children: React.ReactNode }) => (
  <div className="grid gap-1 px-4 py-6 text-center">
    {title && <b className="text-base font-medium">{title}</b>}
    <span className="text-sm text-kumo-subtle">{children}</span>
  </div>
);

export function TubCounts() {
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [log, setLog] = React.useState<LogEntry[]>([]);
  const [error, setError] = React.useState("");
  const [place, setPlace] = React.useState<Place>("back");
  const [query, setQuery] = React.useState("");
  const [showAll, setShowAll] = React.useState(false);
  const [view, setView] = React.useState<"places" | "all">("places");
  const [deskQuery, setDeskQuery] = React.useState("");
  const [sheet, setSheet] = React.useState<Open>(null);
  const [snack, setSnack] = React.useState<Snack | null>(null);
  // Changes go to the server one after another, so quick taps are never lost or out of order.
  // Each shows at once; the server's counts replace them once nothing is waiting.
  const queue = React.useRef<Promise<unknown>>(Promise.resolve());
  const waiting = React.useRef(0);
  const snackId = React.useRef(0);
  const timer = React.useRef<number | undefined>(undefined);
  const groups = React.useRef(new Map<number, Group>());
  const last = React.useRef<{ key: string; id: number; at: number } | null>(null);
  // Rows stay put after their last tub leaves, until you switch places or search.
  const pinned = React.useRef(new Set<string>());
  const focusRow = React.useRef<string | null>(null);
  const root = React.useRef<HTMLDivElement>(null);
  /** The counts the server last gave, to go back to when a change doesn't save. */
  const saved = React.useRef<Row[] | null>(null);
  const taps = React.useRef(0);
  const bar = React.useRef<Snack | null>(null);
  const isOpen = React.useRef(false);
  isOpen.current = !!sheet;
  /** A flavor's button where it is now, or the place it was in. */
  const spot = (id: string) => {
    const seen = [
      ...(root.current?.querySelectorAll<HTMLElement>(`[data-row="${CSS.escape(id)}"]`) ?? []),
    ].find((el) => el.offsetParent);
    const inside = seen?.matches("button")
      ? seen
      : seen?.querySelector<HTMLElement>("[data-move], [data-who]");
    return inside ?? root.current?.querySelector<HTMLElement>('[aria-selected="true"]');
  };

  const read = async (response: Response) => {
    const body = (await response.json()) as { data?: Reply; error?: { message?: string } };
    if (!response.ok || !body.data)
      throw new Error(body.error?.message || "Couldn’t load the counts.");
    return body.data;
  };
  const reload = () => {
    const at = taps.current;
    return fetch(URL, { headers })
      .then(read)
      .then((data) => {
        // Someone tapped while this was on its way, so it's already old.
        if (at !== taps.current) return;
        saved.current = data.rows;
        setRows(data.rows);
        setLog(data.changes);
        setError("");
      })
      .catch(() => !saved.current && setError("Check the signal and try again."));
  };
  React.useEffect(() => {
    reload();
    // Headings stick to the very top of the admin's scrolling area, not below its padding.
    const scroller = root.current?.closest("main");
    if (scroller)
      root.current!.style.setProperty("--tc-sticky", `-${getComputedStyle(scroller).paddingTop}`);
    // Other people move tubs too: look again when this phone is picked back up or has signal.
    const refresh = () =>
      document.visibilityState === "visible" && !waiting.current && !isOpen.current && reload();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, []);
  // After a tap, keep focus on that row even if its button went away.
  React.useLayoutEffect(() => {
    const id = focusRow.current;
    if (!id || root.current?.contains(document.activeElement)) return;
    focusRow.current = null;
    spot(id)?.focus();
  }, [rows]);

  const setBar = (s: Snack | null) => setSnack((bar.current = s));
  const showSnack = (s: Snack) => {
    // Centered on the page, beside the admin's sidebar.
    root.current?.style.setProperty(
      "--tc-left",
      `${root.current.closest("main")?.getBoundingClientRect().left ?? 0}px`,
    );
    setBar(s);
    window.clearTimeout(timer.current);
    const close = () => {
      // Not while someone has tabbed to Undo.
      if (document.activeElement?.closest(".tc-snack"))
        return void (timer.current = window.setTimeout(close, 2000));
      setBar(null);
      last.current = null;
    };
    timer.current = window.setTimeout(close, UNDO_MS);
  };
  const note = (text: string) => showSnack({ id: ++snackId.current, text, note: true });
  /** Says a change didn't happen, without taking away Undo for a different one made since. */
  const failed = (text: string, id?: number) =>
    bar.current && !bar.current.note && bar.current.id !== id
      ? showSnack({ ...bar.current, also: text })
      : note(text);
  const local = (flavor: string, next: (r: Row) => Tubs | null) =>
    setRows((all) => all && all.map((r) => (r.id === flavor ? { ...r, ...(next(r) ?? r) } : r)));
  /** Queues one request; `body` is read when its turn comes, so an undo can use what the changes before it returned. */
  const post = (body: () => object | null, after: (data: Reply) => void, id?: number) => {
    waiting.current++;
    taps.current++;
    queue.current = queue.current
      .then(() => {
        const b = body();
        return b && fetch(URL, { method: "POST", headers, body: JSON.stringify(b) }).then(read);
      })
      .then((data) => {
        waiting.current--;
        if (!data) return void (waiting.current === 0 && reload());
        saved.current = data.rows;
        if (waiting.current === 0) setRows(data.rows);
        setLog(data.changes);
        after(data);
      })
      .catch(() => {
        waiting.current--;
        failed("Not saved. Check the signal and try again.", id);
        if (waiting.current > 0) return;
        setRows(saved.current);
        reload();
      });
  };

  const all = rows ?? [];
  const twin = (r: Row) => !!r.type && all.filter((o) => o.name === r.name).length > 1;
  const label = (r: Row) => (twin(r) ? `${r.name} (${r.type})` : r.name);
  const byId = (id: string) => all.find((r) => r.id === id);

  const change = (r: Row, c: Change) => {
    // From a sheet, focus goes back to what opened it; from a row, it stays on that row.
    const from = sheet?.from;
    setSheet(null);
    if (from) window.setTimeout(() => (from.isConnected ? from : spot(r.id))?.focus(), 0);
    const shown: Change = c.action === "into" ? { ...c, swap: r.cab } : c;
    const repeat = repeatKey(shown);
    const key = repeat && `${r.id}:${repeat}`;
    const now = Date.now();
    let id: number;
    let group: Group;
    if (
      key &&
      last.current?.key === key &&
      now - last.current.at < UNDO_MS &&
      snack?.id === last.current.id &&
      groups.current.has(last.current.id)
    ) {
      id = last.current.id;
      group = groups.current.get(id)!;
      group.n++;
    } else {
      id = ++snackId.current;
      group = { flavor: r.id, shown, n: 1, ok: 0, server: null };
      groups.current.set(id, group);
    }
    last.current = key ? { key, id, at: now } : null;
    if (!from) focusRow.current = r.id;
    local(r.id, (t) => applyChange(t, c));
    showSnack({ id, text: changeText(total(group), label(r)) });
    post(
      () => ({ flavor: r.id, change: c }),
      (data) => {
        if (data.done) {
          group.ok++;
          // The first says what was there before; repeats only add to it.
          group.server ??= data.done.change;
        } else if (data.failed) failed(data.failed, id);
      },
      id,
    );
  };
  // Undo works straight away: it waits in the queue behind its changes, then takes back the ones that went through.
  const undo = () => {
    const group = snack && !snack.note && groups.current.get(snack.id);
    if (!group) return;
    setBar(null);
    last.current = null;
    focusRow.current = group.flavor;
    local(group.flavor, (t) => undoChange(t, total(group)));
    post(
      () =>
        group.ok && group.server
          ? {
              flavor: group.flavor,
              undo: { ...group.server, ...(group.ok > 1 && { count: group.ok }) },
            }
          : null,
      (data) => data.failed && failed(data.failed),
    );
  };
  const open = (s: { kind: "flavor"; id: string } | { kind: "batch" }, from?: HTMLElement | null) =>
    setSheet({ ...s, from: from ?? (document.activeElement as HTMLElement | null) });
  const closeSheet = (restore: boolean) => {
    const from = sheet?.from;
    setSheet(null);
    if (restore) window.setTimeout(() => from?.focus(), 0);
  };
  const pickPlace = (p: Place) => {
    setPlace(p);
    setShowAll(false);
    setQuery("");
    pinned.current = new Set();
  };

  /** Left and right move between places, as in any set of tabs. */
  const arrows = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    const tabs = [...e.currentTarget.parentElement!.querySelectorAll<HTMLElement>("button")];
    const next = tabs[(tabs.indexOf(e.currentTarget) + by + tabs.length) % tabs.length];
    next.focus();
    next.click();
  };
  const where = (r: Row) => {
    const bits: string[] = [];
    if (twin(r)) bits.push(r.type);
    if (place !== "hard" && r.hard) bits.push(`Hardening ${r.hard}`);
    if (place !== "back" && r.back) bits.push(`Back ${r.back}`);
    if (place !== "front" && r.front) bits.push(`Front ${r.front}`);
    if (place !== "cab" && r.cab) bits.push("In cabinets");
    if (place === "cab" && !r.cab && pinned.current.has(r.id)) bits.unshift("Out now");
    return bits.join(" · ") || "None anywhere else";
  };
  const pill = (text: string, aria: string, run: () => void, stop = false) => (
    <button
      type="button"
      data-move
      className={stop ? "tc-pill stop" : "tc-pill"}
      aria-label={aria}
      onClick={run}
    >
      {text}
    </button>
  );
  const toCabinets = (r: Row) =>
    r.cab
      ? pill("Swap tub", `Swap tub: a fresh ${label(r)} into the cabinets`, () =>
          change(r, { action: "into" }),
        )
      : pill("Into cabinets", `Into cabinets: ${label(r)}`, () => change(r, { action: "into" }));
  const actionFor = (r: Row) => {
    if (place === "hard" || place === "back") {
      if (!r[place]) return null;
      return pill(
        place === "hard" ? "To back" : "To front",
        `${place === "hard" ? "To back" : "To front"}: move 1 ${label(r)}`,
        () => change(r, { action: "move", from: place }),
      );
    }
    if (r.front) return toCabinets(r);
    if (place === "cab" && r.cab)
      return pill(
        "Used up",
        `Used up: ${label(r)}, empty its slot`,
        () => change(r, { action: "usedUp" }),
        true,
      );
    return null;
  };
  /** Every move a flavor can make right now, for the top of its sheet. */
  const movesFor = (r: Row): Move[] => [
    ...(r.hard
      ? [
          {
            text: "To back",
            aria: `To back: move 1 ${label(r)}`,
            run: () => change(r, { action: "move", from: "hard" }),
          },
        ]
      : []),
    ...(r.back
      ? [
          {
            text: "To front",
            aria: `To front: move 1 ${label(r)}`,
            run: () => change(r, { action: "move", from: "back" }),
          },
        ]
      : []),
    ...(r.front
      ? [
          {
            text: r.cab ? "Swap tub" : "Into cabinets",
            aria: r.cab
              ? `Swap tub: a fresh ${label(r)} into the cabinets`
              : `Into cabinets: ${label(r)}`,
            run: () => change(r, { action: "into" }),
          },
        ]
      : []),
    ...(r.cab
      ? [
          {
            text: "Used up",
            aria: `Used up: ${label(r)}, empty its slot`,
            stop: true,
            run: () => change(r, { action: "usedUp" }),
          },
        ]
      : []),
  ];
  const row = (r: Row) => (
    <div
      key={r.id}
      data-row={r.id}
      className={`tc-row${place === "cab" ? " cab" : ""}${!has(r, place) && pinned.current.has(r.id) ? " left" : ""}`}
    >
      {place !== "cab" && (
        <span className={r[place] ? "tc-count" : "tc-count none"}>
          {r[place] || <Dash said="None" />}
        </span>
      )}
      <button
        type="button"
        data-who
        className="tc-who"
        onClick={(e) => open({ kind: "flavor", id: r.id }, e.currentTarget)}
      >
        <b>{r.name}</b>
        <span>{where(r)}</span>
      </button>
      {actionFor(r) ?? <span />}
    </div>
  );
  const group = (title: string, list: Row[], quiet = false) =>
    list.length > 0 && (
      <section>
        {/* The place that's picked already says it, right above. */}
        <h2 className={quiet ? "sr-only" : "tc-group"}>{title}</h2>
        {list.map(row)}
      </section>
    );

  const q = query.trim().toLowerCase();
  const match = all.filter((r) => `${r.name} ${r.type}`.toLowerCase().includes(q));
  const here = match.filter((r) => has(r, place) || pinned.current.has(r.id));
  for (const r of here) pinned.current.add(r.id);
  const ready = place === "cab" ? match.filter((r) => !here.includes(r) && r.front) : [];
  const rest = match.filter((r) => !here.includes(r) && !ready.includes(r));

  const deskQ = deskQuery.trim().toLowerCase();
  const deskRows = all.filter((r) => `${r.name} ${r.type}`.toLowerCase().includes(deskQ));
  const counts = (r: Row) => COUNTS.map((k) => (r[k] ? String(r[k]) : "none"));
  const pickView = (v: "places" | "all") => {
    setView(v);
    setQuery("");
    pinned.current = new Set();
  };

  const problem = error && (
    <div role="alert">
      <Banner
        variant="error"
        title="Couldn’t load the counts"
        description={error}
        action={
          <Button size="sm" onClick={reload}>
            Try again
          </Button>
        }
      />
    </div>
  );
  const noMatch = (text: string) => (
    <Note title={`No flavor matches “${text.trim()}”`}>
      Check the spelling, or clear the search.
    </Note>
  );

  return (
    <div className={`tc max-w-4xl pb-6${snack ? " has-snack" : ""}`} ref={root}>
      <style>{sheetCss + css}</style>
      <div className="flex flex-wrap items-center justify-between gap-y-2 gap-x-4">
        <div className="min-w-0">
          <h1 id="tc-title" className="text-2xl font-semibold leading-tight text-balance">
            Tub counts
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
            Tubs of each flavor, by place
          </p>
        </div>
        <Button
          variant="primary"
          className={TAP}
          onClick={(e: React.MouseEvent<HTMLElement>) => open({ kind: "batch" }, e.currentTarget)}
        >
          Made a batch
        </Button>
      </div>
      {rows === null && !error && (
        <div className="mt-6 flex items-center gap-2 text-sm text-kumo-subtle">
          <Loader />
          Loading…
        </div>
      )}

      {/* Phones and tablets: where you're standing, or every flavor. */}
      <section className="tc-narrow mt-6" aria-labelledby="tc-title">
        <div className="grid gap-4">
          {problem}
          <Tabs
            className="tc-view"
            value={view}
            onValueChange={(v) => pickView(v as "places" | "all")}
            tabs={[
              { value: "places", label: "By place" },
              { value: "all", label: "All flavors" },
            ]}
          />
          {view === "places" && rows !== null && (
            <div className="tc-stick">
              <div className="tc-places" role="tablist" aria-label="Place">
                {PLACES.map(([p, name, full]) => {
                  // Each place shows how many tubs are there; Cabinets counts flavors in.
                  const n = all.reduce((t, r) => t + (p === "cab" ? (r.cab ? 1 : 0) : r[p]), 0);
                  const said =
                    p === "cab"
                      ? `${full}, ${n} ${n === 1 ? "flavor" : "flavors"} in`
                      : `${full}, ${n} ${n === 1 ? "tub" : "tubs"}`;
                  return (
                    <button
                      key={p}
                      type="button"
                      role="tab"
                      id={`tc-tab-${p}`}
                      aria-selected={p === place}
                      aria-controls="tc-list"
                      aria-label={said}
                      tabIndex={p === place ? 0 : -1}
                      onKeyDown={arrows}
                      onClick={() => pickPlace(p)}
                    >
                      <b>{n || "–"}</b>
                      <span>{name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <Input
            size="lg"
            type="search"
            className="w-full"
            placeholder="Find a flavor"
            aria-label="Find a flavor"
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              pinned.current = new Set();
            }}
          />
          {rows !== null && view === "places" && (
            <div
              id="tc-list"
              role="tabpanel"
              aria-labelledby={`tc-tab-${place}`}
              className="grid gap-4"
            >
              {group(HERE[place], here, true)}
              {here.length === 0 && !q && (
                <div className={CARD}>
                  <Note title={EMPTY_TITLE[place]}>{EMPTY_HINT[place]}</Note>
                </div>
              )}
              {group("Ready from the front freezer", ready)}
              {rest.length > 0 &&
                (showAll || q ? (
                  group(place === "cab" ? "Out, nothing up front" : "None here", rest)
                ) : (
                  <Button
                    className={`${TAP} w-full justify-center`}
                    onClick={() => setShowAll(true)}
                  >
                    Show {rest.length} flavors with none here
                  </Button>
                ))}
            </div>
          )}
          {rows !== null && view === "all" && match.length > 0 && (
            <div>
              <div className="tc-all-head" aria-hidden="true">
                <span className="text-left">Flavor</span>
                <span>Hard.</span>
                <span>Back</span>
                <span>Front</span>
                <span>Cab.</span>
              </div>
              {match.map((r) => {
                const [h, b, f] = counts(r);
                return (
                  <button
                    key={r.id}
                    type="button"
                    data-row={r.id}
                    className="tc-all text-base"
                    aria-label={`${label(r)}: Hardening ${h}, back freezer ${b}, front freezer ${f}, ${r.cab ? "in" : "out of"} the cabinets. Open ${label(r)}`}
                    onClick={(e) => open({ kind: "flavor", id: r.id }, e.currentTarget)}
                  >
                    <span className="text-left font-medium">
                      {r.name}
                      {twin(r) && (
                        <small className="block text-xs text-kumo-subtle">{r.type}</small>
                      )}
                    </span>
                    {COUNTS.map((k) => (
                      <Count key={k} n={r[k]} />
                    ))}
                    <span>
                      <InOut cab={r.cab} />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {rows !== null && q && match.length === 0 && <div className={CARD}>{noMatch(query)}</div>}
        </div>
      </section>

      {/* Wide screens: the table is the page; a row opens that flavor. */}
      <section className="tc-wide mt-6 gap-8" aria-labelledby="tc-title">
        <div className="grid gap-4">
          {problem}
          <Input
            type="search"
            className="sm:w-72"
            placeholder="Find a flavor"
            aria-label="Find a flavor"
            autoComplete="off"
            value={deskQuery}
            onChange={(e) => setDeskQuery(e.target.value)}
          />
          {rows !== null && (
            <div className={CARD}>
              {deskRows.length === 0 ? (
                noMatch(deskQuery)
              ) : (
                <div className="tc-scroll">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.Head>Flavor</Table.Head>
                        {["Hardening", "Back freezer", "Front freezer", "Cabinets"].map((name) => (
                          <Table.Head key={name} className="text-end">
                            {name}
                          </Table.Head>
                        ))}
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {deskRows.map((r) => (
                        <Table.Row
                          key={r.id}
                          data-row={r.id}
                          className="cursor-pointer hover:bg-kumo-tint"
                          onClick={(e: React.MouseEvent<HTMLElement>) =>
                            open(
                              { kind: "flavor", id: r.id },
                              e.currentTarget.querySelector("button"),
                            )
                          }
                        >
                          <Table.Cell>
                            <button type="button" data-who className="text-left font-medium">
                              {r.name}
                              {twin(r) && (
                                <small className="block text-sm text-kumo-subtle">{r.type}</small>
                              )}
                            </button>
                          </Table.Cell>
                          {COUNTS.map((k) => (
                            <Table.Cell key={k} className="text-end tabular-nums">
                              <Count n={r[k]} />
                            </Table.Cell>
                          ))}
                          <Table.Cell className="text-end">
                            <InOut cab={r.cab} />
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
              )}
            </div>
          )}
        </div>
        <section>
          <h2 className="text-lg font-semibold leading-6">Recent changes</h2>
          <ul className={`mt-3 divide-y divide-kumo-line ${CARD}`}>
            {log.length === 0 ? (
              <li className="px-4 py-3 text-sm text-kumo-subtle">No changes yet.</li>
            ) : (
              log.map((c) => (
                <li
                  key={c.at + c.text}
                  className="flex flex-wrap justify-between gap-x-4 px-4 py-3 text-sm"
                >
                  <span>{c.text}</span>
                  <span className="text-kumo-subtle">
                    {when(c.at)}
                    {c.by && `, ${c.by}`}
                  </span>
                </li>
              ))
            )}
          </ul>
        </section>
      </section>

      {snack && (
        <div className="tc-snack">
          <span>
            {snack.also && <em>{snack.also}</em>}
            {snack.text}
          </span>
          {!snack.note && (
            <button type="button" onClick={undo}>
              Undo
            </button>
          )}
        </div>
      )}
      <p className="sr-only" role="status">
        {snack && [snack.also, snack.text].filter(Boolean).join(" ")}
      </p>
      {sheet?.kind === "flavor" && byId(sheet.id) && (
        <FlavorSheet
          row={byId(sheet.id)!}
          title={label(byId(sheet.id)!)}
          moves={movesFor(byId(sheet.id)!)}
          onClose={closeSheet}
          onSave={(to, before) => change(byId(sheet.id)!, { action: "save", to, before })}
        />
      )}
      {sheet?.kind === "batch" && (
        <BatchSheet
          rows={all}
          label={label}
          onClose={closeSheet}
          onAdd={(r, count) => change(r, { action: "batch", count })}
        />
      )}
    </div>
  );
}

/** Kumo's dialog (focus, Escape, screen readers) in this page's sheet. A tap outside closes it only when nothing has been changed. */
const Wrong = ({ min }: { min: number }) => (
  <p id="tc-wrong" role="alert" className="text-sm font-medium text-kumo-danger">
    Use a whole number from {min} to {MAX_COUNT}.
  </p>
);

/** − typed number + ; the number keeps what was typed so a mistake can be seen and fixed. */
function Stepper({
  name,
  value,
  min,
  big,
  onChange,
}: {
  name: string;
  value: string;
  min: number;
  big?: boolean;
  onChange: (v: string) => void;
}) {
  const n = whole(value, min);
  const step = (by: number) =>
    onChange(String(Math.min(MAX_COUNT, Math.max(min, (n ?? (parseInt(value, 10) || 0)) + by))));
  return (
    <div className={big ? "tc-step big" : "tc-step"}>
      <button
        type="button"
        className="tc-round"
        aria-label={`One fewer, ${name}`}
        disabled={n === min}
        onClick={() => step(-1)}
      >
        −
      </button>
      <input
        inputMode="numeric"
        autoComplete="off"
        aria-label={name}
        aria-invalid={n === null}
        aria-describedby={n === null ? "tc-wrong" : undefined}
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="tc-round"
        aria-label={`One more, ${name}`}
        disabled={n === MAX_COUNT}
        onClick={() => step(1)}
      >
        +
      </button>
    </div>
  );
}

function FlavorSheet({
  row,
  title,
  moves,
  onClose,
  onSave,
}: {
  row: Row;
  title: string;
  moves: Move[];
  onClose: (restore: boolean) => void;
  onSave: (to: Tubs, before: Tubs) => void;
}) {
  // What was there when it opened. If that has changed by the time this saves, it isn't saved.
  const [before] = React.useState<Tubs>({
    hard: row.hard,
    back: row.back,
    front: row.front,
    cab: row.cab,
  });
  const [draft, setDraft] = React.useState({
    hard: String(row.hard),
    back: String(row.back),
    front: String(row.front),
  });
  const [cab, setCab] = React.useState(row.cab);
  const [dirty, setDirty] = React.useState(false);
  const fields: Array<[keyof typeof draft, string]> = [
    ["hard", "Hardening"],
    ["back", "Back freezer"],
    ["front", "Front freezer"],
  ];
  const values = {
    hard: whole(draft.hard, 0),
    back: whole(draft.back, 0),
    front: whole(draft.front, 0),
  };
  const bad = Object.values(values).includes(null);
  const save = () => {
    if (bad) return;
    const to = { ...(values as Omit<Tubs, "cab">), cab };
    if ((["hard", "back", "front", "cab"] as const).every((k) => to[k] === before[k]))
      onClose(true);
    else onSave(to, before);
  };
  return (
    <Sheet title={title} dirty={dirty} onClose={onClose}>
      {/* A move would throw away counts typed below, so it's one or the other. */}
      {moves.length > 0 && (
        <div className="grid gap-2">
          <p className="tc-label">Move a tub</p>
          <div className="flex flex-wrap gap-2">
            {moves.map((m) => (
              <button
                key={m.text}
                type="button"
                className={m.stop ? "tc-pill stop" : "tc-pill"}
                aria-label={m.aria}
                disabled={dirty}
                onClick={m.run}
              >
                {m.text}
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <p className="tc-label">{moves.length > 0 ? "Or set the counts" : "Set the counts"}</p>
        <div>
          {fields.map(([k, name]) => (
            <div key={k} className="tc-field">
              <span>{name}</span>
              <Stepper
                name={name}
                value={draft[k]}
                min={0}
                onChange={(v) => {
                  setDraft((d) => ({ ...d, [k]: v }));
                  setDirty(true);
                }}
              />
            </div>
          ))}
          <div className="tc-field">
            <span aria-hidden="true">Cabinets</span>
            <span className="flex items-center gap-3">
              <span aria-hidden="true">{cab ? "In" : "Out"}</span>
              <button
                type="button"
                className="tc-cab"
                role="switch"
                aria-checked={cab}
                aria-label="In the cabinets"
                onClick={() => {
                  setCab(!cab);
                  setDirty(true);
                }}
              />
            </span>
          </div>
        </div>
      </div>
      {bad && <Wrong min={0} />}
      <Actions save="Save" disabled={bad} onSave={save} onClose={onClose} />
    </Sheet>
  );
}

function BatchSheet({
  rows,
  label,
  onClose,
  onAdd,
}: {
  rows: Row[];
  label: (r: Row) => string;
  onClose: (restore: boolean) => void;
  onAdd: (r: Row, count: number) => void;
}) {
  const [find, setFind] = React.useState("");
  const [pick, setPick] = React.useState<string | null>(null);
  const [count, setCount] = React.useState("1");
  const q = find.trim().toLowerCase();
  const picks = rows.filter((r) => `${r.name} ${r.type}`.toLowerCase().includes(q));
  const chosen = rows.find((r) => r.id === pick);
  const n = whole(count, 1);
  return (
    <Sheet title="Made a batch" dirty={!!pick || count !== "1"} onClose={onClose}>
      <Input
        size="lg"
        type="search"
        className="w-full"
        placeholder="Which flavor?"
        aria-label="Which flavor?"
        autoComplete="off"
        value={find}
        onChange={(e) => setFind(e.target.value)}
      />
      <div className="tc-picks">
        {picks.length === 0 && (
          <Note title="No matching flavors">Clear the search to see them all.</Note>
        )}
        {picks.map((r) => (
          <button
            key={r.id}
            type="button"
            className="tc-pick"
            aria-pressed={pick === r.id}
            onClick={() => setPick(r.id)}
          >
            {label(r)}
          </button>
        ))}
      </div>
      <p className="text-base" aria-live="polite">
        {chosen ? (
          <>
            Tubs of <b className="font-semibold">{label(chosen)}</b>
          </>
        ) : (
          <span className="text-kumo-subtle">Pick a flavor, then how many tubs.</span>
        )}
      </p>
      <Stepper name="Tubs" value={count} min={1} big onChange={setCount} />
      {n === null && <Wrong min={1} />}
      <Actions
        save="Add to Hardening"
        disabled={!chosen || n === null}
        onSave={() => chosen && n !== null && onAdd(chosen, n)}
        onClose={onClose}
      />
    </Sheet>
  );
}
