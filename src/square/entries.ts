/** Writing Flavors entries through EmDash's own code, from anywhere: a request, Square's webhook or the cron. */
import { COLLECTION, type Entries, type FlavorData } from "./copy.ts";

/** Says a publish is this copy catching up with Square, so it isn't sent back there (src/admin/plugin.ts). */
export const OURS = { source: "plugin", pluginId: "haywards-admin" } as const;

type Result<T> = { success: true; data: T } | { success: false; error: { message: string } };

function done<T>(result: Result<T>): T {
  if (!result.success) throw new Error(result.error.message);

  return result.data;
}

export async function withEntries<T>(work: (entries: Entries) => Promise<T>): Promise<T> {
  // Not at the top: EmDash's middleware loads the plugin, which loads this.
  const { withEmDashRuntime } = await import("emdash/middleware");

  return withEmDashRuntime((emdash) => {
    const save = async (id: string, data: FlavorData, rev?: string) =>
      done(
        await emdash.handleContentUpdate(
          COLLECTION,
          id,
          { data: { ...data }, _rev: rev },
          { skipSaveHooks: true },
        ),
      )._rev;

    return work({
      create: async (data) =>
        done(
          await emdash.handleContentCreate(
            COLLECTION,
            { data: { ...data } },
            { skipSaveHooks: true },
          ),
        ).item.id,
      settle: async (id, live, published, rev) => {
        const saved = await save(id, live, rev);

        const on = done(
          await emdash.handleContentPublish(COLLECTION, id, { origin: OURS, _rev: saved }),
        );

        if (published) return on._rev;

        const off = done(
          await emdash.handleContentUnpublish(COLLECTION, id, { origin: OURS, _rev: on._rev }),
        );

        return off._rev;
      },
      stage: async (id, draft, rev) => {
        await save(id, draft, rev);
      },
    });
  });
}
