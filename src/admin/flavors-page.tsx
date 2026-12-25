import {
  Badge,
  Banner,
  Button,
  Checkbox,
  Input,
  InputArea,
  Loader,
  Select,
  Switch,
} from "@cloudflare/kumo";
import * as React from "react";
import { groupFlavors } from "../lib/catalog-text";
import type { Flavor, FlavorDetails } from "../square/flavors";
import type { FlavorsView } from "./plugin";
import { Actions, Sheet, sheetCss } from "./sheet";
import { call, FAILED, List, Title } from "./ui";

/**
 * The Flavors list in Square, laid out like the site's Flavors page. Saving writes to Square, and
 * the site follows. Nothing about a flavor is kept in EmDash.
 */
const css = `
.fl-row { display: flex; width: 100%; min-height: 64px; align-items: center; gap: 12px; padding: 10px 16px; text-align: left; }
button.fl-row { cursor: pointer; }
button.fl-row:hover { background: var(--tc-raised); }
button.fl-row:focus-visible { outline: 3px solid var(--tc-go); outline-offset: -3px; }
.fl-photo { flex: none; width: 44px; height: 44px; border-radius: 8px; object-fit: cover; }
.fl-check > * { min-height: 44px; align-items: center; }
`;

const SQUARE_PAGE = "/_emdash/admin/plugins/haywards-admin/square";
const MAX_TEXT = 255;

/** Long side of a photo sent to Square, in pixels. The register shows it far smaller. */
const PHOTO_SIZE = 1600;

const detailsOf = ({
  name,
  type,
  description,
  allergens,
  halfGallon,
  hidden,
}: FlavorDetails): FlavorDetails => ({ name, type, description, allergens, halfGallon, hidden });

/** A phone's photo is far bigger than Square needs, and often in a format it won't take. */
async function shrink(file: File) {
  const picture = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(
    () => undefined,
  );

  if (!picture) throw new Error("This browser can’t open that photo. Choose a JPEG or PNG.");

  const scale = Math.min(1, PHOTO_SIZE / Math.max(picture.width, picture.height));

  const canvas = Object.assign(document.createElement("canvas"), {
    width: Math.round(picture.width * scale),
    height: Math.round(picture.height * scale),
  });

  const context = canvas.getContext("2d")!;

  // A clear background would turn black in a JPEG.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);

  return canvas.toDataURL("image/jpeg", 0.85);
}

export function FlavorsPage() {
  const [view, setView] = React.useState<FlavorsView>();
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState("");
  const [busy, setBusy] = React.useState("");
  const [find, setFind] = React.useState("");
  const [open, setOpen] = React.useState<Flavor | "new">();
  const from = React.useRef<HTMLElement | null>(null);

  const load = () =>
    call<FlavorsView>("flavors").then(
      (next) => {
        setView(next);
        setError("");
      },
      (failed) => setError(failed.message),
    );

  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once, when the page opens
  React.useEffect(() => void load(), []);

  /** Sends a change. The answer has the list as Square has it now, even when the change didn't go through. */
  const send = async (name: string, body: object): Promise<string> => {
    setBusy(name);

    const next = await call<FlavorsView>("flavors-save", body).catch(
      (failed: Error) => failed.message,
    );

    setBusy("");
    if (typeof next === "string") return next;

    setView(next);

    return next.error ?? "";
  };

  const settle = async (name: string, body: object, said: string) => {
    setDone("");
    const failed = await send(name, body);
    setError(failed);
    if (!failed) setDone(said);
  };

  const settleLost = (putBack: boolean) =>
    settle(
      `lost ${putBack}`,
      { settle: lost.map((flavor) => ({ id: flavor.id, allergens: flavor.lost })), putBack },
      putBack ? "The allergens are back in Square." : "Noted. The site follows Square again.",
    );

  const settleDeleted = ({ id, name }: Flavor, putBack: boolean) =>
    settle(
      `${id} ${putBack}`,
      { deleted: id, putBack },
      putBack ? `${name} is back in Square and on the site’s list.` : `Noted. ${name} is gone.`,
    );

  const close = () => {
    setOpen(undefined);
    from.current?.focus();
  };

  const flavors = view?.flavors ?? [];
  const lost = flavors.filter((flavor) => flavor.lost);
  const q = find.trim().toLowerCase();

  // The site's order, but with the ones it leaves out.
  const groups = groupFlavors(
    flavors
      .filter((flavor) => `${flavor.name} ${flavor.type}`.toLowerCase().includes(q))
      .map((flavor) => ({ ...flavor, hidden: false })),
    view?.types.join("\n"),
  ).filter((group) => group.flavors.length || !q);

  const flavorOf = (id: string) => flavors.find((flavor) => flavor.id === id)!;

  return (
    <div className="tc max-w-4xl pb-6">
      <style>{sheetCss + css}</style>
      <Title
        name="Flavors"
        about="This is the Flavors list in Square. What you save here changes there, and on the site."
        action={
          view &&
          !view.locked && (
            <Button
              variant="primary"
              className="min-h-11"
              onClick={(event: React.MouseEvent<HTMLElement>) => {
                from.current = event.currentTarget;
                setDone("");
                setOpen("new");
              }}
            >
              Add a flavor
            </Button>
          )
        }
      />
      <div className="mt-6 grid gap-6">
        <div
          role="status"
          aria-live="polite"
          className={
            !view ||
            error ||
            done ||
            view.locked ||
            view.errors.length ||
            lost.length ||
            view.deleted.length
              ? "grid gap-3"
              : "sr-only"
          }
        >
          {!view && !error && (
            <div className="flex items-center gap-2 text-sm text-kumo-subtle">
              <Loader />
              Loading…
            </div>
          )}
          {error && (
            <Banner
              variant="error"
              title="That didn’t work"
              description={error === FAILED ? "Reload the page and try again." : error}
            />
          )}
          {done && <Banner title={done} />}
          {view?.locked && (
            <Banner
              variant="secondary"
              title="You can look, but not change anything here"
              description={
                <>
                  {view.locked}{" "}
                  <a className="underline" href={SQUARE_PAGE}>
                    Open Square
                  </a>
                </>
              }
            />
          )}
          {!!view?.errors.length && (
            <Banner
              variant="alert"
              title="This may be out of date"
              description={`The site couldn’t read everything from Square. ${view.errors.join(" ")}`}
            />
          )}
          {!!lost.length && (
            <Banner
              variant="error"
              title={
                lost.length === 1
                  ? "An allergen is missing in Square"
                  : "Allergens are missing in Square"
              }
              description={
                <div className="grid gap-3 text-kumo-default">
                  <List
                    names={lost.map((flavor) => (
                      <>
                        <strong>{flavor.name}</strong>: {flavor.lost!.join(", ")}
                      </>
                    ))}
                  />
                  <p>
                    They were listed before. The site keeps them until someone says which is right.
                  </p>
                  {!view?.locked && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="primary"
                        loading={busy === "lost true"}
                        disabled={!!busy}
                        onClick={() => settleLost(true)}
                      >
                        Put {lost.length === 1 ? "it" : "them"} back in Square
                      </Button>
                      <Button
                        loading={busy === "lost false"}
                        disabled={!!busy}
                        onClick={() => settleLost(false)}
                      >
                        They were taken off on purpose
                      </Button>
                    </div>
                  )}
                </div>
              }
            />
          )}
          {view?.deleted.map((flavor) => (
            <Banner
              key={flavor.id}
              variant="alert"
              title={`${flavor.name} was deleted in Square`}
              description={
                <div className="grid gap-3 text-kumo-default">
                  <p>
                    So it’s off the site. Its details
                    {flavor.allergens.length
                      ? `, with its allergens (${flavor.allergens.join(", ").toLowerCase()}),`
                      : ""}{" "}
                    are still kept here, and nowhere else.
                  </p>
                  {!view.locked && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="primary"
                        loading={busy === `${flavor.id} true`}
                        disabled={!!busy}
                        onClick={() => settleDeleted(flavor, true)}
                      >
                        Put it back in Square
                      </Button>
                      <Button
                        loading={busy === `${flavor.id} false`}
                        disabled={!!busy}
                        onClick={() => settleDeleted(flavor, false)}
                      >
                        It’s gone for good
                      </Button>
                    </div>
                  )}
                </div>
              }
            />
          ))}
        </div>
        {view && (
          <Input
            size="lg"
            type="search"
            className="w-full"
            placeholder="Find a flavor"
            aria-label="Find a flavor"
            autoComplete="off"
            value={find}
            onChange={(event) => setFind(event.target.value)}
          />
        )}
        {view && q && !groups.length && (
          <p className="text-sm text-kumo-subtle">No flavor matches “{find.trim()}”.</p>
        )}
        {groups.map((group) => (
          <section key={group.name}>
            <h2 className="flex items-center gap-2 text-lg font-semibold leading-6">
              {group.name}
              <Badge variant="secondary">{group.flavors.length}</Badge>
            </h2>
            <div className="mt-3 divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
              {!group.flavors.length && (
                <p className="px-4 py-4 text-sm text-kumo-subtle">
                  None yet. The site shows this heading with the note from Store info.
                </p>
              )}
              {group.flavors.map(({ id }) => {
                const flavor = flavorOf(id);

                const inside = (
                  <>
                    {flavor.photo?.url && (
                      <img className="fl-photo" src={flavor.photo.url} alt="" loading="lazy" />
                    )}
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="text-base font-medium">{flavor.name}</span>
                      {flavor.description && (
                        <span className="text-sm text-kumo-subtle">{flavor.description}</span>
                      )}
                      {!!flavor.allergens.length && (
                        <span className="text-sm text-kumo-subtle">
                          Contains {flavor.allergens.join(", ").toLowerCase()}
                        </span>
                      )}
                    </span>
                    <span className="flex flex-wrap justify-end gap-1.5">
                      {flavor.halfGallon && <Badge variant="secondary">Half gallons</Badge>}
                      {flavor.soldOut && <Badge variant="warning">Sold out in Square</Badge>}
                      {flavor.hidden && <Badge variant="warning">Not on the site</Badge>}
                    </span>
                  </>
                );

                return view!.locked ? (
                  <div key={id} className="fl-row">
                    {inside}
                  </div>
                ) : (
                  <button
                    key={id}
                    type="button"
                    className="fl-row"
                    onClick={(event) => {
                      from.current = event.currentTarget;
                      setDone("");
                      setOpen(flavor);
                    }}
                  >
                    {inside}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      {open && view && (
        <Editor
          key={open === "new" ? "new" : open.id}
          flavor={open === "new" ? undefined : open}
          view={view}
          busy={!!busy}
          onClose={close}
          onSave={async (body, name) => {
            const failed = await send("save", body);
            if (failed) return failed;

            setError("");
            setDone(`${name} is saved in Square.`);
            close();

            return "";
          }}
        />
      )}
    </div>
  );
}

function Editor({
  flavor,
  view,
  busy,
  onClose,
  onSave,
}: {
  flavor?: Flavor;
  view: FlavorsView;
  busy: boolean;
  onClose: () => void;
  onSave: (body: object, name: string) => Promise<string>;
}) {
  const [draft, setDraft] = React.useState<FlavorDetails>(() =>
    flavor
      ? detailsOf(flavor)
      : {
          name: "",
          type: view.types[0] ?? "",
          description: "",
          allergens: [],
          halfGallon: false,
          hidden: false,
        },
  );

  /** A new photo, null to take it off, or undefined to leave it. */
  const [photo, setPhoto] = React.useState<string | null>();
  const [other, setOther] = React.useState("");
  const [failed, setFailed] = React.useState("");
  const [touched, setTouched] = React.useState(false);
  const file = React.useRef<HTMLInputElement>(null);

  const set = (change: Partial<FlavorDetails>) => {
    setDraft((now) => ({ ...now, ...change }));
    setTouched(true);
  };

  const has = (name: string) => draft.allergens.includes(name);

  const toggle = (name: string, on: boolean) =>
    set({
      allergens: on ? [...draft.allergens, name] : draft.allergens.filter((one) => one !== name),
    });

  const choices = [...new Set([...view.allergens, ...draft.allergens])];
  const shown = photo === undefined ? flavor?.photo?.url : photo;
  const typed = other.trim();

  const allergens =
    typed && !draft.allergens.some((one) => one.toLowerCase() === typed.toLowerCase())
      ? [...draft.allergens, typed[0].toUpperCase() + typed.slice(1)]
      : draft.allergens;

  const left = MAX_TEXT - [...draft.description.trim()].length;

  const save = async () => {
    setFailed("");

    const was = flavor && {
      ...detailsOf(flavor),
      allergens: flavor.allergens.filter((name) => !flavor.lost?.includes(name)),
    };

    const problem = await onSave(
      { id: flavor?.id, flavor: { ...draft, allergens }, was, seen: flavor?.allergens, photo },
      draft.name.trim(),
    );

    if (problem) setFailed(problem);
  };

  return (
    <Sheet
      title={flavor ? flavor.name : "Add a flavor"}
      dirty={touched || busy}
      onClose={() => !busy && onClose()}
    >
      <Input
        label="Name"
        size="lg"
        value={draft.name}
        maxLength={200}
        autoComplete="off"
        onChange={(event) => set({ name: event.target.value })}
      />
      <Select
        label="Type"
        className="w-full"
        size="lg"
        value={draft.type}
        onValueChange={(type) => set({ type: type as string })}
        items={Object.fromEntries(view.types.map((type) => [type, type]))}
        description="The heading it’s under on the site."
      />
      <InputArea
        label="Description"
        rows={2}
        value={draft.description}
        onValueChange={(description) => set({ description })}
        description={left < 0 ? undefined : "Optional. Shown under the name on the site."}
        error={left < 0 ? `Too long for Square by ${-left} characters.` : undefined}
      />
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-base font-medium">Contains</legend>
        <div className="fl-check grid grid-cols-2 gap-x-4">
          {choices.map((name) => (
            <Checkbox
              key={name}
              label={name}
              checked={has(name)}
              onCheckedChange={(on: boolean) => toggle(name, on)}
            />
          ))}
        </div>
        <Input
          aria-label="Another allergen"
          placeholder="Another allergen"
          value={other}
          maxLength={60}
          onChange={(event) => {
            setOther(event.target.value);
            setTouched(true);
          }}
        />
        <p className="text-sm text-kumo-subtle">
          Tick what it’s known to contain. Leaving one empty doesn’t say it’s free of it.
        </p>
      </fieldset>
      <Switch
        label="Sold in half gallons"
        checked={draft.halfGallon}
        onCheckedChange={(halfGallon: boolean) => set({ halfGallon })}
      />
      <Switch
        label="On the website"
        checked={!draft.hidden}
        onCheckedChange={(on: boolean) => set({ hidden: !on })}
      />
      <div className="grid gap-2">
        <span className="text-base font-medium">Photo in Square</span>
        {shown && <img src={shown} alt="" className="max-h-48 w-full rounded-lg object-cover" />}
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" onClick={() => file.current?.click()}>
            {shown ? "Change photo" : "Add a photo"}
          </Button>
          {(shown || (photo === undefined && flavor?.photo)) && (
            <Button
              className="min-h-11"
              variant="ghost"
              onClick={() => {
                setPhoto(flavor?.photo ? null : undefined);
                setTouched(true);
              }}
            >
              Take it off
            </Button>
          )}
        </div>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={async (event) => {
            const [picked] = event.target.files ?? [];
            event.target.value = "";
            if (!picked) return;

            await shrink(picked).then(
              (data) => {
                setPhoto(data);
                setTouched(true);
                setFailed("");
              },
              (error) => setFailed(error.message),
            );
          }}
        />
      </div>
      {failed && (
        <div role="alert">
          <Banner variant="error" title="That didn’t go through" description={failed} />
        </div>
      )}
      <Actions
        save="Save"
        busy={busy}
        disabled={!draft.name.trim() || left < 0 || (!!flavor && !touched)}
        onSave={save}
        onClose={onClose}
      />
    </Sheet>
  );
}
