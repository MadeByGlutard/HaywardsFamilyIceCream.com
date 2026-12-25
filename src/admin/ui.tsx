import * as React from "react";

/** What the admin's own pages share: asking the server, and EmDash's settings layout. */
export const FAILED = "That didn’t work. Reload the page and try again.";
export const NOT_ALLOWED = "Your account can’t do this. Ask an admin.";

export async function call<T>(route: string, body?: object): Promise<T> {
  const response = await fetch(`/_emdash/api/plugins/haywards-admin/${route}`, {
    headers: { "Content-Type": "application/json", "X-EmDash-Request": "1" },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  }).catch(() => undefined);

  if (response?.status === 403) throw new Error(NOT_ALLOWED);
  if (!response?.ok) throw new Error(FAILED);

  return ((await response.json()) as { data: T }).data;
}

/** Times in Milford, wherever the browser is. */
export const when = (at: string) =>
  new Date(at).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export function Title({
  name,
  about,
  action,
}: {
  name: string;
  about: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-y-2 gap-x-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold leading-tight text-balance">{name}</h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">{about}</p>
      </div>
      {action}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-lg font-semibold leading-6 text-balance">{title}</h2>
      <div className="mt-3 divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
        {children}
      </div>
    </section>
  );
}

/** One setting or status: its name and state, a line about it, and at most one thing to do. */
export function Row({
  name,
  badge,
  action,
  children,
  below,
}: {
  name: string;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
  below?: React.ReactNode;
}) {
  return (
    <div className="px-4 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2 text-base font-medium">
            {name}
            {badge}
          </div>
          {children && (
            <p className="max-w-xl text-sm leading-5 text-pretty text-kumo-subtle">{children}</p>
          )}
        </div>
        {action}
      </div>
      {below}
    </div>
  );
}

export const List = ({ names }: { names: React.ReactNode[] }) => (
  <ul className="list-disc ps-5 space-y-1">
    {names.map((name, i) => (
      <li key={i}>{name}</li>
    ))}
  </ul>
);
