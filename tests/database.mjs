// A local database as EmDash makes it. The same file in every site that has the previews of scripts/preview.mjs.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runMigrations } from "emdash/db";
import { createDialect } from "emdash/db/sqlite";
import { Kysely } from "kysely";

export const json = (path) =>
  JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

/** EmDash's own tables, made by its own migrations, with D1's way of asking. `kysely` is what EmDash asks with. `start` is SQL to begin from. */
export async function emdashDatabase(start = "") {
  const file = join(mkdtempSync(join(tmpdir(), "emdash-")), "test.db");
  const sqlite = new DatabaseSync(file);
  if (start) sqlite.exec(`BEGIN; ${start} COMMIT;`);
  const kysely = new Kysely({ dialect: createDialect({ url: `file:${file}` }) });
  await runMigrations(kysely);

  const prepare = (sql, params = []) => ({
    bind: (...values) => prepare(sql, values),
    first: async (column) => {
      const row = sqlite.prepare(sql).get(...params) ?? null;

      return column ? (row?.[column] ?? null) : row;
    },
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }),
  });

  return {
    kysely,
    prepare,
    batch: (statements) => Promise.all(statements.map((statement) => statement.run())),
    rows: (sql, params = []) =>
      sqlite
        .prepare(sql)
        .all(...params)
        .map((row) => ({ ...row })),
  };
}
