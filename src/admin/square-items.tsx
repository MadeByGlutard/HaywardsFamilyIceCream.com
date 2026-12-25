import { Banner, Button, Combobox } from "@cloudflare/kumo";
import * as React from "react";
import { changedSince, type SquareItem, type SquareMenus } from "../square/menus";
import type { SquareView } from "./plugin";
import { call } from "./ui";

/** Menu wording's field: the Square items it takes the place of, as they were when it was written. */
export function SquareItems({
  value,
  onChange,
  label,
  required,
}: {
  value: unknown;
  onChange: (value: SquareItem[]) => void;
  label: string;
  required?: boolean;
}) {
  const [items, setItems] = React.useState<SquareItem[]>();
  const [failed, setFailed] = React.useState("");
  React.useEffect(
    () =>
      void call<SquareView>("square").then(
        (view) => setItems(view.items),
        (error) => setFailed(error.message),
      ),
    [],
  );
  const chosen: SquareItem[] = Array.isArray(value)
    ? value
    : typeof value === "string" && value.startsWith("[")
      ? JSON.parse(value)
      : [];
  const all = [
    ...(items ?? []),
    ...chosen.filter(({ id }) => !items?.some((item) => item.id === id)),
  ];
  const now = (id: string) => items?.find((item) => item.id === id);
  const changed = items
    ? chosen.filter(
        (was) =>
          now(was.id) &&
          changedSince([was], {
            summer: { food: { id: "", sections: [{ id: "", name: "", items }] } },
            winter: {},
          } as SquareMenus).length,
      )
    : [];
  const words = ({ name, options }: SquareItem) =>
    options.length ? `${name} (${options.join(", ")})` : name;
  return (
    <div className="grid gap-3">
      <Combobox
        multiple
        label={label}
        required={required}
        items={all}
        value={chosen}
        isItemEqualToValue={(a: SquareItem, b: SquareItem) => a.id === b.id}
        itemToStringLabel={(item: SquareItem) => item.name}
        onValueChange={(next: SquareItem[]) =>
          onChange(next.map((item) => chosen.find(({ id }) => id === item.id) ?? item))
        }
        description="On the site, this name and these sizes show where Square lists these items."
        error={failed || undefined}
      >
        <Combobox.TriggerMultipleWithInput
          placeholder="Find an item in Square"
          renderItem={(item: SquareItem) => (
            <Combobox.Chip key={item.id}>{item.name}</Combobox.Chip>
          )}
        />
        <Combobox.Content>
          <Combobox.Empty>Nothing on the website menus matches.</Combobox.Empty>
          <Combobox.List>
            {(item: SquareItem) => (
              <Combobox.Item key={item.id} value={item}>
                {words(item)}
              </Combobox.Item>
            )}
          </Combobox.List>
        </Combobox.Content>
      </Combobox>
      {!!changed.length && (
        <Banner
          variant="alert"
          title="Changed in Square since this was written"
          description={
            <div className="grid gap-3 text-kumo-default">
              <p>
                Square now has {changed.map(({ id }) => words(now(id)!)).join("; ")}. Change the
                wording here if it should follow.
              </p>
              <div>
                <Button
                  size="sm"
                  onClick={() => onChange(chosen.map((item) => now(item.id) ?? item))}
                >
                  I’ve checked it
                </Button>
              </div>
            </div>
          }
        />
      )}
    </div>
  );
}
