import { Badge, Banner, Button, ClipboardText, Input, Loader } from "@cloudflare/kumo";
import * as React from "react";
import type { SquareConnection } from "../square/connection";
import type { SquareView } from "./plugin";
import { call, FAILED, List, Row, Section, Title, when } from "./ui";

/** How the site and Square stand: what went wrong first, then the connection. */
const LIVE = "https://haywardsfamilyicecream.com";
type Said = { error?: string; done?: string };
type Connected = SquareConnection & { error?: string; go?: string };

function Standing({ connected, failed }: { connected: boolean; failed: boolean }) {
  if (!connected) return <Badge variant="secondary">Not connected</Badge>;
  if (failed) return <Badge variant="warning">Needs a look</Badge>;

  return <Badge variant="success">Following Square</Badge>;
}

function Webhook({ live, on }: { live: boolean; on: boolean }) {
  if (!live) return <Badge variant="secondary">Live site only</Badge>;

  return on ? <Badge variant="success">On</Badge> : <Badge variant="warning">Not set up</Badge>;
}

export function SquarePage() {
  const [view, setView] = React.useState<SquareView>();

  /** Only admins get this; for everyone else it stays empty and the controls don't show. */
  const [app, setApp] = React.useState<Connected>();
  const [busy, setBusy] = React.useState("load");
  const [said, setSaid] = React.useState<Said>({});
  const [open, setOpen] = React.useState(false);
  const top = React.useRef<HTMLDivElement>(null);

  /** Runs one action at a time and says how it went, at the top of the page. */
  const run = async (name: string, action: () => Promise<Said | void>) => {
    setBusy(name);
    setSaid({});

    const result = (await action().catch((error: Error) => ({ error: error.message }))) ?? {};

    setSaid(result);
    setBusy("");

    if (result.error || ("done" in result && result.done))
      requestAnimationFrame(() => {
        top.current?.focus({ preventScroll: true });
        top.current?.scrollIntoView({ block: "center" });
      });
  };

  const load = async () => setView(await call<SquareView>("square"));

  const check = () =>
    run("check", async () => {
      const next = await call<SquareView>("square", {});
      setView(next);

      return next.errors.length ? {} : { done: "The site has the latest from Square." };
    });

  const change = async (body: object): Promise<Said | void> => {
    const next = await call<Connected>("square-connect", body);

    // Off to Square's approval page: keep the button busy until the browser leaves.
    if (next.go) return new Promise(() => location.assign(next.go!));

    setApp(next);
    if (next.error) return { error: next.error };

    setOpen(false);
    await load();

    return { done: "Saved." };
  };

  React.useEffect(() => {
    // Square comes back here with ?code&state, or ?error&state. Take them out of the address first.
    const back = new URLSearchParams(location.search);
    const returned = back.has("state") && (back.has("code") || back.has("error"));
    if (returned) history.replaceState(history.state, "", location.pathname);

    void run("load", async () => {
      const [, mine] = await Promise.all([
        load(),
        call<Connected>("square-connect").catch(() => undefined),
      ]);

      setApp(mine);
      if (!returned || !mine) return;

      const result = await change({
        action: "finish",
        code: back.get("code") ?? "",
        state: back.get("state"),
      });

      return result?.error ? result : { done: "Connected to Square." };
    });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once, when the page opens
  }, []);

  const submit = (action: string) => (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));

    void run(action, () => change({ action, ...values })).then(() =>
      form
        .querySelectorAll<HTMLInputElement>("input[type=password]")
        .forEach((input) => (input.value = "")),
    );
  };

  const live = location.origin === LIVE;

  const onSite = [...(view?.choices.menus ?? []).map(({ name }) => name), "the Flavors list"]
    .join(", ")
    .replace(/, ([^,]+)$/, " and $1");

  const failed = !!view?.errors.length;

  return (
    <div className="max-w-4xl pb-6">
      <Title
        name="Square"
        about="The menu and the flavors on the site come from Square"
        action={
          view?.connected && (
            <Button variant="primary" loading={busy === "check"} disabled={!!busy} onClick={check}>
              Check Square now
            </Button>
          )
        }
      />
      <div className="mt-6 grid gap-8">
        <div
          ref={top}
          tabIndex={-1}
          role="status"
          aria-live="polite"
          className={
            said.error ||
            said.done ||
            app?.problem ||
            failed ||
            view?.notes.length ||
            view?.lost ||
            view?.deleted.length ||
            view?.changed.length ||
            !view
              ? "grid gap-3 outline-none"
              : "sr-only"
          }
        >
          {!view && busy && (
            <div className="flex items-center gap-2 text-sm text-kumo-subtle">
              <Loader />
              Loading…
            </div>
          )}
          {said.error && (
            <Banner
              variant="error"
              title="That didn’t work"
              description={said.error === FAILED ? "Reload the page and try again." : said.error}
            />
          )}
          {said.done && <Banner title={said.done} />}
          {app?.problem && (
            <Banner
              variant="error"
              title="The Square connection needs setting up again"
              description={app.problem}
            />
          )}
          {failed && (
            <Banner
              variant="error"
              title="The site couldn’t read everything from Square"
              description={`${view!.errors.join(" ")} The site keeps what it had${live ? ", and tries again every hour" : ""}.`}
            />
          )}
          {!!view?.lost && (
            <Banner
              variant="error"
              title={`${view.lost === 1 ? "A flavor is" : `${view.lost} flavors are`} missing allergens in Square`}
              description={
                <a className="underline" href="/_emdash/admin/plugins/haywards-admin/flavors">
                  Check under Flavors
                </a>
              }
            />
          )}
          {!!view?.deleted.length && (
            <Banner
              variant="alert"
              title={`Deleted in Square: ${view.deleted.join(", ")}`}
              description={
                <a className="underline" href="/_emdash/admin/plugins/haywards-admin/flavors">
                  Put back or confirm under Flavors
                </a>
              }
            />
          )}
          {!!view?.notes.length && (
            <Banner
              variant="secondary"
              title="Worth a look in Square"
              description={<List names={view.notes} />}
            />
          )}
          {!!view?.changed.length && (
            <Banner
              variant="secondary"
              title="Changed in Square, but worded here"
              description={
                <div className="grid gap-2">
                  <p>
                    The site has its own wording for these. Open one to see what Square says now.
                  </p>
                  <List
                    names={view.changed.map(({ id, name }) => (
                      <a
                        key={id}
                        className="underline"
                        href={`/_emdash/admin/content/menu_wording/${id}`}
                      >
                        {name}
                      </a>
                    ))}
                  />
                </div>
              }
            />
          )}
        </div>

        {view && (
          <Section title="On the site">
            <Row
              name="Menu and flavors"
              badge={<Standing connected={view.connected} failed={failed} />}
            >
              {view.connected || view.read
                ? `${onSite}, as of ${when(view.at)}.`
                : `${onSite} as they were on ${when(view.at)}. Connect Square to keep them up to date.`}{" "}
              Change items, headings and their order in Square. To word an item differently here,
              add it under Menu wording.
            </Row>
          </Section>
        )}

        {app && (
          <Section title="Connection">
            <Row
              name="Square account"
              badge={
                app.connected ? (
                  <Badge variant="success">Connected</Badge>
                ) : (
                  <Badge variant="secondary">Not connected</Badge>
                )
              }
              action={
                app.connected &&
                !open && (
                  <Button disabled={!!busy} onClick={() => setOpen(true)}>
                    Reconnect
                  </Button>
                )
              }
              below={
                (open || !app.connected) && (
                  <form className="mt-4 grid gap-4 max-w-xl" onSubmit={submit("start")}>
                    <div className="grid gap-2 text-sm leading-5">
                      <p>
                        1. Open the app in{" "}
                        <a
                          className="underline"
                          href="https://developer.squareup.com/apps"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Square’s Developer Console
                        </a>
                        , choose Production, then OAuth, and set the redirect URL to:
                      </p>
                      <ClipboardText size="base" text={location.origin + location.pathname} />
                      <p>
                        2. Copy the production Application ID and Application secret from there into
                        these boxes.
                      </p>
                      <p>
                        3. Press {app.connected ? "Reconnect" : "Connect Square"}, then approve
                        reading and editing items on Square’s page.
                      </p>
                    </div>
                    <Input
                      name="appId"
                      label="Application ID"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="sq0idp-…"
                      defaultValue={app.appId}
                    />
                    <Input
                      name="appSecret"
                      label="Application secret"
                      type="password"
                      autoComplete="new-password"
                      required={!app.connected}
                      description={app.connected ? "Saved. Leave it empty to keep it." : undefined}
                    />
                    <div className="flex gap-2">
                      <Button
                        type="submit"
                        variant="primary"
                        loading={busy === "start"}
                        disabled={!!busy}
                      >
                        {app.connected ? "Reconnect" : "Connect Square"}
                      </Button>
                      {app.connected && (
                        <Button disabled={!!busy} onClick={() => setOpen(false)}>
                          Cancel
                        </Button>
                      )}
                    </div>
                  </form>
                )
              }
            >
              Connecting changes nothing in Square.
              {!live &&
                " This connects this copy of the site. The live one is connected from its own admin."}
            </Row>
            <Row
              name="Change flavors in Square"
              badge={
                app.editing ? (
                  <Badge variant="success">On</Badge>
                ) : (
                  <Badge variant="secondary">Off</Badge>
                )
              }
              action={
                <Button
                  loading={busy === "editing"}
                  disabled={!!busy}
                  onClick={() =>
                    run("editing", () => change({ action: "editing", on: !app.editing }))
                  }
                >
                  {app.editing ? "Turn off" : "Turn on"}
                </Button>
              }
            >
              {app.editing
                ? "Saving a flavor here changes it in Hayward’s Square account. Nothing else there can be changed, prices included."
                : "Flavors can be read here, but not changed."}
              {!live && " This is a copy of the site, but Square is the real account."}
            </Row>
            {app.connected && (
              <Row
                name="Instant updates"
                badge={<Webhook live={live} on={app.webhook} />}
                below={
                  live &&
                  (open || !app.webhook) && (
                    <form className="mt-4 grid gap-4 max-w-xl" onSubmit={submit("webhook")}>
                      <div className="grid gap-2 text-sm leading-5">
                        <p>
                          In Square’s Developer Console, under Webhooks, subscribe this address to
                          catalog.version.updated, then save its signature key here.
                        </p>
                        <ClipboardText size="base" text={`${LIVE}/api/square-webhook`} />
                      </div>
                      <Input
                        name="webhookKey"
                        label="Signature key"
                        type="password"
                        autoComplete="new-password"
                        required
                        description={
                          app.webhook ? "Saved. Enter a new one to replace it." : undefined
                        }
                      />
                      <div>
                        <Button type="submit" loading={busy === "webhook"} disabled={!!busy}>
                          Save key
                        </Button>
                      </div>
                    </form>
                  )
                }
              >
                {live
                  ? "Square tells the site when something changes. Without it, the site checks once an hour."
                  : "Square can’t reach this copy of the site. Use “Check Square now”."}
              </Row>
            )}
          </Section>
        )}
      </div>
    </div>
  );
}
