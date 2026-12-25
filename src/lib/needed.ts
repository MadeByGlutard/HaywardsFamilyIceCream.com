import { getDb } from 'emdash/runtime';
import { sql } from 'kysely';

/** Why this entry can't be unpublished or deleted, if every page of the site depends on it. `id` can be its slug: EmDash's API takes either. */
export async function neededBySite(collection: string, id: string): Promise<string | undefined> {
  if (collection !== 'store' && collection !== 'schedule') return;
  const { rows } = await sql<{ id: string; slug: string | null }>`
    SELECT id, slug FROM ${sql.table(`ec_${collection}`)} WHERE status = 'published' AND deleted_at IS NULL ${collection === 'schedule' ? sql`AND start_date IS NOT NULL` : sql``}
  `.execute(await getDb());
  if (rows.length !== 1 || ![rows[0].id, rows[0].slug].includes(id)) return;
  return collection === 'store'
    ? 'Every page shows Store info, so it has to stay published. Edit it instead.'
    : 'This is the only published period with a start date, and the site needs one. Publish another first.';
}
