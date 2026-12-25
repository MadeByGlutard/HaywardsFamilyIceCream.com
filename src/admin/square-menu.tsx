import { Banner, Button, Select } from "@cloudflare/kumo";
import type { MenuPick, PartPick } from "../square/menus";
import { type FieldProps, fromField, useSquare } from "./square-field";

/** Schedule's field: which of the website's menus in Square is on during a period. */
export function SquareMenu({ value, onChange, label, required }: FieldProps<MenuPick>) {
  const { view, failed } = useSquare();
  const chosen = fromField<MenuPick>(value);
  const menus = view?.choices.menus ?? [];
  const gone = !!view && !!chosen && !menus.some(({ id }) => id === chosen.id);
  const options = chosen && !menus.some(({ id }) => id === chosen.id) ? [chosen, ...menus] : menus;

  return (
    <Select
      label={label}
      required={required}
      placeholder="Choose a menu"
      value={chosen?.id ?? null}
      items={Object.fromEntries(options.map(({ id, name }) => [id, name]))}
      onValueChange={(id) => onChange(menus.find((menu) => menu.id === id) ?? chosen ?? null)}
      description="Menus in Square that are laid out for the website."
      error={failed || (gone ? "This menu isn’t in Square any more. Choose another." : undefined)}
    />
  );
}

const NONE = "none";

/** Pages' field: the part of the menu a page shows, if any. */
export function SquarePart({ value, onChange, label }: FieldProps<PartPick>) {
  const { view, failed } = useSquare();
  const chosen = fromField<PartPick>(value);
  const parts = view?.choices.parts ?? [];

  // Renamed on one menu only, a part is listed twice in Square and is still one here.
  const found = parts.filter(
    ({ name, ids }) => name === chosen?.name || ids.some((id) => chosen?.ids.includes(id)),
  );

  const now = found.length > 0 && {
    name: found[0].name,
    ids: found.flatMap(({ ids }) => ids),
    menus: found.flatMap(({ menus }) => menus),
  };

  const gone = view && chosen?.ids.some((id) => !now || !now.ids.includes(id));

  const pick = (name: string | null) => {
    const part = parts.find((each) => each.name === name);
    onChange(part ? { name: part.name, ids: part.ids } : null);
  };

  const names = [
    ...new Set([...(chosen && !now ? [chosen.name] : []), ...parts.map((p) => p.name)]),
  ];

  return (
    <div className="grid gap-3">
      <Select
        label={label}
        value={(now ? now.name : chosen?.name) ?? NONE}
        items={{ [NONE]: "None", ...Object.fromEntries(names.map((name) => [name, name])) }}
        onValueChange={(name) => pick(name as string | null)}
        description={
          now
            ? `On ${now.menus.join(" and ")}.`
            : "Pick one to make this a menu page. Square decides what’s on it."
        }
        error={failed || undefined}
      />
      {gone && (
        <Banner
          variant="alert"
          title={`“${chosen!.name}” isn’t on every menu it was on`}
          description={
            <div className="grid gap-3 text-kumo-default">
              <p>
                {now
                  ? `Square now has it on ${now.menus.join(" and ")} only. The site keeps showing what it had until you put it back in Square, or accept this and save.`
                  : "Square doesn’t have it any more. The site keeps showing what it had until you put it back in Square, or choose something else."}
              </p>
              {now && (
                <div>
                  <Button size="sm" onClick={() => onChange({ name: now.name, ids: now.ids })}>
                    Accept what Square has now
                  </Button>
                </div>
              )}
            </div>
          }
        />
      )}
    </div>
  );
}
