import { Button, Dialog } from "@cloudflare/kumo";
import * as React from "react";

/** The sheet people edit in: from the bottom of a phone, a centered panel from 768px. A page that uses it renders this once. */
export const sheetCss = `
.tc { --tc-go: light-dark(#1a5fd0, #7fb0ff); --tc-go-tint: light-dark(#e6eefb, rgba(127, 176, 255, .16)); --tc-go-press: light-dark(#d3e1f8, rgba(127, 176, 255, .28));
  --tc-stop: light-dark(#b3261e, #ff9a90); --tc-stop-tint: light-dark(#fbe9e7, rgba(255, 154, 144, .15)); --tc-stop-press: light-dark(#f6d5d1, rgba(255, 154, 144, .27));
  --tc-in: light-dark(#1f7a46, #2f9e62); --tc-raised: light-dark(#f1f3f5, #1a1d21); --tc-lift: light-dark(#ffffff, #2c3036); --tc-edge: light-dark(#8a929c, #7a828c);
  --tc-line: var(--color-kumo-line); --tc-muted: var(--text-color-kumo-subtle); }
/* Kumo's dialog (its own size limits need !important): a sheet from the bottom on a phone, a centered panel from 768px. */
.tc-sheet.tc-sheet { inset: auto 0 var(--tc-keys, 0px); translate: none; transform: none; width: 100%; min-width: 0; max-width: 480px !important; max-height: calc(92dvh - var(--tc-keys, 0px)) !important; margin-inline: auto; padding: 8px 16px 0; border-radius: 20px 20px 0 0; overflow-y: auto; overscroll-behavior: contain; opacity: 1; scale: none; transition: translate .22s cubic-bezier(.2, .8, .2, 1); }
.tc-sheet.tc-sheet:is([data-starting-style], [data-ending-style]) { translate: 0 100%; }
.tc-grip { width: 36px; height: 5px; margin: 0 auto 10px; border-radius: 3px; background: var(--tc-edge); opacity: .6; }
/* Always in reach, however little of the sheet shows above the keyboard. */
.tc-acts { position: sticky; bottom: 0; z-index: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: -4px; padding-block: 8px max(16px, env(safe-area-inset-bottom, 0px)); background: var(--color-kumo-base); }
.tc-acts button { width: 100%; min-height: 48px; justify-content: center; }
@media (min-width: 768px) {
  .tc-sheet.tc-sheet { inset: 0 0 var(--tc-keys, 0px); margin: auto; height: fit-content; max-width: 420px !important; max-height: calc(100dvh - 48px - var(--tc-keys, 0px)) !important; padding: 20px 20px 0; border-radius: 16px; transition: opacity .16s, translate .16s; }
  .tc-sheet.tc-sheet:is([data-starting-style], [data-ending-style]) { translate: 0 8px; opacity: 0; }
  .tc-grip { display: none; }
}
@media (prefers-reduced-motion: reduce) { .tc-sheet.tc-sheet { transition: none; } }
`;

export function Sheet({
  title,
  dirty,
  onClose,
  children,
}: {
  title: string;
  dirty: boolean;
  onClose: (restore: boolean) => void;
  children: React.ReactNode;
}) {
  const heading = React.useRef<HTMLDivElement>(null);

  // Opening it shouldn't bring up the keyboard: if focus landed in a field, start at the title.
  React.useEffect(() => {
    const wait = window.setTimeout(
      () => document.activeElement?.matches(".tc-sheet input") && heading.current?.focus(),
      60,
    );

    return () => window.clearTimeout(wait);
  }, []);

  // Keeps the sheet above a phone's keyboard, which covers the bottom of the page.
  React.useEffect(() => {
    const view = window.visualViewport;
    const page = document.documentElement.style;

    const fit = () =>
      page.setProperty(
        "--tc-keys",
        `${Math.max(0, Math.round(window.innerHeight - view!.height - view!.offsetTop))}px`,
      );

    view?.addEventListener("resize", fit);
    view?.addEventListener("scroll", fit);

    return () => {
      view?.removeEventListener("resize", fit);
      view?.removeEventListener("scroll", fit);
      page.removeProperty("--tc-keys");
    };
  }, []);

  return (
    <Dialog.Root
      open
      disablePointerDismissal={dirty}
      onOpenChange={(open) => !open && onClose(true)}
    >
      <Dialog className="tc tc-sheet">
        <div className="tc-grip" />
        <div ref={heading} tabIndex={-1} className="outline-none">
          <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
        </div>
        <div className="mt-4 grid gap-4">{children}</div>
      </Dialog>
    </Dialog.Root>
  );
}

export const Actions = ({
  save,
  busy,
  disabled,
  onSave,
  onClose,
}: {
  save: string;
  busy?: boolean;
  disabled: boolean;
  onSave: () => void;
  onClose: (restore: boolean) => void;
}) => (
  <div className="tc-acts">
    <Button disabled={busy} onClick={() => onClose(true)}>
      Cancel
    </Button>
    <Button variant="primary" loading={busy} disabled={disabled || busy} onClick={onSave}>
      {save}
    </Button>
  </div>
);
