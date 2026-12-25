import * as React from "react";
import type { SquareView } from "./plugin";
import { call } from "./ui";

/** What EmDash gives a field's own widget. */
export interface FieldProps<T> {
  value: unknown;
  onChange: (value: T | null) => void;
  label: string;
  required?: boolean;
}

/** A JSON field's value: EmDash hands it over parsed, or still as text. */
export function fromField<T>(value: unknown): T | undefined {
  if (typeof value !== "string") return (value as T | null) ?? undefined;

  return value.trim() ? (JSON.parse(value) as T) : undefined;
}

/** What the site last read from Square, for a field to choose from. */
export function useSquare() {
  const [view, setView] = React.useState<SquareView>();
  const [failed, setFailed] = React.useState("");

  React.useEffect(() => {
    call<SquareView>("square").then(setView, (error: Error) => setFailed(error.message));
  }, []);

  return { view, failed };
}
