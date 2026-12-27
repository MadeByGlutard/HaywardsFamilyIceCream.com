import { Badge, Banner, Button, Checkbox, Input, Select } from "@cloudflare/kumo";
import * as React from "react";
import type { Contains, Copied } from "../square/copy";
import type { FlavorsView } from "./plugin";
import { type FieldProps, fromField } from "./square-field";
import { call } from "./ui";

/** What the Flavors content type adds to EmDash's own list and editor: how each flavor stands in Square. */
const COLLECTIONS = ["flavors"];
const SQUARE_PAGE = "/_emdash/admin/plugins/haywards-admin/square";

let last: { at: number; updated?: string; view: Promise<FlavorsView> } | undefined;

/** One request, however many rows and boxes ask in the same few seconds. `updated`: when the open entry last changed. */
function load(updated = last?.updated) {
  if (!last || Date.now() - last.at > 5000 || updated !== last.updated)
    last = { at: Date.now(), updated, view: call<FlavorsView>("flavors") };

  return last.view;
}

function useFlavors(updated?: string) {
  const [view, setView] = React.useState<FlavorsView>();
  const [failed, setFailed] = React.useState("");

  React.useEffect(() => {
    load(updated).then(setView, (error: Error) => setFailed(error.message));
  }, [updated]);

  return { view, failed };
}

/** EmDash doesn't tell a field which entry it's in, but the page's address does. */
const openEntry = () => window.location.pathname.match(/\/content\/flavors\/([^/]+)/)?.[1] ?? "";

/** Sends a change for the open entry, then shows the entry as it is after it. */
function useSend(entry: string) {
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");

  const send = async (name: string, route: string, body: object) => {
    setBusy(name);
    setError("");

    const result = await call<{ error?: string }>(route, { id: entry, ...body }).catch(
      (problem: Error) => ({ error: problem.message }),
    );

    if (!result.error) return window.location.reload();

    setBusy("");
    setError(result.error);
  };

  const button = (name: string, route: string, body: object) => (
    <Button
      size="sm"
      loading={busy === name}
      disabled={!!busy}
      onClick={() => send(name, route, body)}
    >
      {name}
    </Button>
  );

  return {
    button,
    failed: error && <Banner variant="error" title="That didn’t work" description={error} />,
  };
}

export function FlavorType({ value, onChange, label, required }: FieldProps<string>) {
  const { view, failed } = useFlavors();
  const type = fromFieldText(value);
  const types = [...new Set([...(view?.types ?? []), ...(type ? [type] : [])])];

  return (
    <Select
      label={label}
      required={required}
      className="w-full"
      value={type}
      onValueChange={(next) => onChange(next as string)}
      items={Object.fromEntries(types.map((name) => [name, name]))}
      description="The heading it’s under on the site. Add headings in Store info."
      error={failed || undefined}
    />
  );
}

const fromFieldText = (value: unknown) => (typeof value === "string" ? value : "");

export function FlavorAllergens({ value, onChange, label }: FieldProps<Contains>) {
  const { view, failed } = useFlavors();
  const [other, setOther] = React.useState("");
  const now = fromField<Contains>(value) ?? { contains: [] };
  const choices = [...new Set([...(view?.allergens ?? []), ...now.contains])];

  const flavor = view?.entries[openEntry()];
  const { button, failed: notSent } = useSend(openEntry());

  const isWaiting =
    flavor && flavor.contains.toSorted().join() !== now.contains.toSorted().join();

  /** What's unticked is kept too, so that publishing knows someone meant it. */
  const toggle = (name: string, on: boolean) => {
    const removed = (now.removed ?? []).filter((one) => one !== name);

    onChange({
      contains: on ? [...now.contains, name] : now.contains.filter((one) => one !== name),
      removed: on ? removed : [...removed, name],
    });
  };

  const add = () => {
    const typed = other.trim();
    const known = choices.find((one) => one.toLowerCase() === typed.toLowerCase());
    const name = known ?? typed.charAt(0).toUpperCase() + typed.slice(1);
    if (name && !now.contains.includes(name)) toggle(name, true);
    setOther("");
  };

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-base font-medium">{label}</legend>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        {choices.map((name) => (
          <Checkbox
            key={name}
            label={name}
            checked={now.contains.includes(name)}
            onCheckedChange={(on: boolean) => toggle(name, on)}
          />
        ))}
      </div>
      <Input
        aria-label="Another allergen"
        placeholder="Another allergen"
        value={other}
        maxLength={60}
        onChange={(event) => setOther(event.target.value)}
        onBlur={add}
        error={failed || undefined}
      />
      <p className="text-sm text-kumo-subtle">
        Tick what it’s known to contain. Leaving one empty doesn’t say it’s free of it.
      </p>
      {isWaiting && (
        <Banner title="Not saved in Square or on the site until you press Publish" />
      )}
      {flavor?.lost && (
        <Banner
          variant="error"
          title={`Square no longer lists ${flavor.lost.join(", ").toLowerCase()}`}
          description={
            <div className="grid gap-2 text-kumo-default">
              <p>The site keeps it until someone says which is right.</p>
              {!view.locked && (
                <div className="flex flex-wrap gap-2">
                  {button("Put it back in Square", "flavors-settle", { putBack: true })}
                  {button("It was taken off on purpose", "flavors-settle", { putBack: false })}
                </div>
              )}
            </div>
          }
        />
      )}
      {notSent}
    </fieldset>
  );
}

interface Row {
  item: { id: string; data: Record<string, unknown> };
}

function ContainsCell({ item }: Row) {
  return <>{fromField<Contains>(item.data.allergens)?.contains.join(", ")}</>;
}

const COPY_AGAIN_MS = 2000;

/** Brings the list up to date while it's open: the first copy of Square's list takes a few turns. */
function SquareHeader() {
  const [{ left, failed, error }, setCopied] = React.useState<Copied & { error?: string }>({
    left: 0,
    failed: [],
  });

  React.useEffect(() => {
    let closed = false;

    const copy = async (before: number): Promise<void> => {
      const copied = await call<Copied & { error?: string }>("flavors-copy", {});
      if (closed) return;

      setCopied(copied);

      if (copied.left) {
        // The same as before: someone else's copy is under way.
        if (copied.left === before) await new Promise((done) => setTimeout(done, COPY_AGAIN_MS));

        return closed ? undefined : copy(copied.left);
      }

      if (before && !copied.failed.length) window.location.reload();
    };

    copy(0).catch((problem: Error) => setCopied({ left: 0, failed: [], error: problem.message }));

    return () => {
      closed = true;
    };
  }, []);

  if (left) return <>{`Copying ${left} more…`}</>;

  return <>{error ?? (failed.length ? `Couldn’t copy ${failed.join(", ")}` : "In Square")}</>;
}

function SquareCell({ item }: Row) {
  const { view } = useFlavors();
  const flavor = view?.entries[item.id];
  if (!view) return null;
  if (!flavor) return <Badge variant="secondary">Not yet</Badge>;
  if (flavor.deleted) return <Badge variant="warning">Deleted there</Badge>;
  if (flavor.lost) return <Badge variant="error">Allergen missing</Badge>;

  return flavor.soldOut ? <Badge variant="warning">Sold out</Badge> : <>Yes</>;
}

export const flavorColumns = [
  { id: "contains", label: "Contains", collections: COLLECTIONS, cell: ContainsCell },
  {
    id: "square",
    label: "In Square",
    collections: COLLECTIONS,
    cell: SquareCell,
    header: SquareHeader,
  },
];

interface Entry {
  entry: { id: string; updatedAt: string; status: string };
}

function SquarePanel({ entry }: Entry) {
  const { view, failed } = useFlavors(entry.updatedAt);
  const { button, failed: notSent } = useSend(entry.id);
  if (!view) return <p className="text-sm text-kumo-subtle">{failed || "Loading…"}</p>;

  const flavor = view.entries[entry.id];

  const standing = () => {
    if (!flavor) return "Not in Square yet. Publish adds it there and to the site.";
    if (flavor.deleted)
      return "Deleted in Square, so it’s off the site. Publish puts it back in both. Move it to Trash if it’s gone for good.";
    if (entry.status !== "published") return "In Square, and not on the site.";

    return `In Square and on the site.${flavor.soldOut ? " Square has it as sold out." : ""}`;
  };

  return (
    <div className="grid gap-3 text-sm">
      <p>{standing()}</p>
      {view.locked && (
        <p className="text-kumo-subtle">
          {view.locked}{" "}
          <a className="underline" href={SQUARE_PAGE}>
            Open Square
          </a>
        </p>
      )}
      {notSent}
      {view.standIn && flavor && !flavor.deleted && (
        <div className="grid gap-2 border-t border-kumo-line pt-3">
          <p className="text-kumo-subtle">
            Preview only. This copy has a stand-in for Square, so nothing here reaches the real one.
            Pretend someone in Square:
          </p>
          <div className="flex flex-wrap gap-2">
            {button("Changes the description", "stand-in", { change: "describe" })}
            {button("Clears the allergens", "stand-in", { change: "allergens" })}
            {button("Deletes it", "stand-in", { change: "delete" })}
          </div>
        </div>
      )}
    </div>
  );
}

export const flavorPanel = {
  id: "square",
  title: "Square",
  collections: COLLECTIONS,
  order: 0,
  component: SquarePanel,
};
