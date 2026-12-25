import { Banner, Button, Combobox } from "@cloudflare/kumo";
import { changedSince, type SquareItem } from "../square/menus";
import { type FieldProps, fromField, useSquare } from "./square-field";

/** Menu wording's field: the Square items it takes the place of, as they were when it was written. */
const words = ({ name, options }: SquareItem) =>
  options.length ? `${name} (${options.join(", ")})` : name;

export function SquareItems({ value, onChange, label, required }: FieldProps<SquareItem[]>) {
  const { view, failed } = useSquare();
  const items = view?.items;
  const chosen = fromField<SquareItem[]>(value) ?? [];

  const all = [
    ...(items ?? []),
    ...chosen.filter(({ id }) => !items?.some((item) => item.id === id)),
  ];

  const now = (id: string) => items?.find((item) => item.id === id);
  const changed = changedSince(chosen, items ?? []);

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
