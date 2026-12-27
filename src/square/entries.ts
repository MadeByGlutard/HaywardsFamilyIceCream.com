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
    const save = async (id: string, data: FlavorData) => {
      done(
        await emdash.handleContentUpdate(
          COLLECTION,
          id,
          { data: { ...data } },
          { skipSaveHooks: true },
        ),
      );
    };

    return work({
      create: async (data) =>
        done(
          await emdash.handleContentCreate(
            COLLECTION,
            { data: { ...data } },
            { skipSaveHooks: true },
          ),
        ).item.id,
      settle: async (id, live, published) => {
        await save(id, live);
        done(await emdash.handleContentPublish(COLLECTION, id, { origin: OURS }));

        if (!published)
          done(await emdash.handleContentUnpublish(COLLECTION, id, { origin: OURS }));
      },
      stage: save,
    });
  });
}
