// Production's content as SQL for a new preview's database. Reads only: `query` runs one SELECT on
// production and answers its rows. Kept apart from preview.mjs so tests can run it on a local copy.
// The same file in every site that has these previews: what differs between sites is in preview.config.mjs.

// Every table is made, but only these keep their rows. It is a list of what to copy, not of what to
// leave out, so anything private EmDash or a plugin starts to store stays behind until it's added
// here: accounts, passwords, sessions, invites, tokens, comments, logs and plugins' settings.
const CONTENT = new RegExp(
  `^(${[
    "ec_\\w+",
    "revisions",
    "media",
    "media_folders",
    "taxonomies",
    "content_taxonomies",
    "_emdash_migrations(_lock)?",
    "_emdash_(collections|fields|relations|block_types|block_type_versions)",
    "_emdash_(bylines|byline_fields|byline_field_values|byline_field_group_values)",
    "_emdash_(content_bylines|content_references|seo|sections)",
    "_emdash_(menus|menu_items|widget_areas|widgets|taxonomy_defs|taxonomy_def_groups)",
    "_emdash_(redirects|redirect_state|redirect_artifacts|redirect_generation_artifacts|redirect_write_lock)",
    "_emdash_media_usage\\w*",
    "_plugin_indexes",
  ].join("|")})$`,
);

/** Settings hold both kinds. Not here: the live address, encryption salts and plugins' secrets. */
const SETTINGS = `(name LIKE 'site:%' AND name <> 'site:url') OR name IN ('emdash:setup_complete',
  'emdash:seed_complete', 'emdash:site_title', 'emdash:site_tagline', 'byline_fields_version')`;

/**
 * What a site asks to keep from its plugins' storage, which holds both kinds too, as a WHERE clause.
 * Nothing by default. Sign-in plugins keep their password hashes there: never copied.
 */
function pluginRows(pluginData = {}) {
  const kept = Object.entries(pluginData).flatMap(([plugin, collections]) => {
    if (/^(auth:|password$)/i.test(plugin))
      throw new Error(`${plugin} is a sign-in plugin's storage, which stays in production.`);

    return Object.entries(collections).map(([collection, ids]) => {
      const where = `plugin_id = ${literal(plugin)} AND collection = ${literal(collection)}`;
      if (ids === true) return `(${where})`;
      if (!Array.isArray(ids) || !ids.length)
        throw new Error(`${plugin}.${collection}: say true for all of it, or list the IDs.`);

      return `(${where} AND id IN (${ids.map(literal).join(", ")}))`;
    });
  });

  return kept.join(" OR ") || "0";
}

const PAGE = 200;

/** D1 takes statements up to 100,000 bytes. */
const LONGEST = 90_000;

const name = (text) => `"${text.replaceAll('"', '""')}"`;
const literal = (text) => `'${text.replaceAll("'", "''")}'`;

/** Whether this database holds a site that has been set up. */
export async function isSetUp(query) {
  if (!(await query("SELECT name FROM sqlite_master WHERE name = 'options'")).length) return false;
  const [row] = await query("SELECT value FROM options WHERE name = 'emdash:setup_complete'");

  return /true/.test(row?.value ?? "");
}

/** One row. A long text is added in pieces once the row is there. */
function insert(table, columns, { rowid, ...row }) {
  const values = Object.values(row);

  const statement = (list) =>
    `INSERT INTO ${name(table)} (rowid, ${columns.map(name).join(", ")}) VALUES (${rowid}, ${list.join(", ")});`;

  if (Buffer.byteLength(statement(values)) <= LONGEST) return [statement(values)];
  const isLong = (value) => value.startsWith("'") && value.length > 1000;

  return [
    statement(values.map((value) => (isLong(value) ? "''" : value))),
    ...values.flatMap((value, i) =>
      isLong(value)
        ? value
            .slice(1, -1)
            .replaceAll("''", "'")
            .match(/.{1,15000}/gsu)
            .map(
              (piece) =>
                `UPDATE ${name(table)} SET ${name(columns[i])} = ${name(columns[i])} || ${literal(piece)} WHERE rowid = ${rowid};`,
            )
        : [],
    ),
  ];
}

async function rowsOf(query, table, where) {
  const columns = (await query(`SELECT name FROM pragma_table_info(${literal(table)})`)).map(
    (column) => column.name,
  );

  // Accounts stay behind, so nothing may point to one.
  const people = new Set([
    "author_id",
    "edited_by",
    ...(
      await query(
        `SELECT "from" AS name FROM pragma_foreign_key_list(${literal(table)}) WHERE "table" = 'users'`,
      )
    ).map((column) => column.name),
  ]);

  // quote() writes each value the way SQL reads it back: text, number, bytes or NULL.
  const values = columns.map((column, i) =>
    people.has(column) ? `'NULL' AS c${i}` : `quote(${name(column)}) AS c${i}`,
  );

  const statements = [];

  for (let last = 0, more = true; more;) {
    const rows = await query(
      `SELECT rowid AS rowid, ${values.join(", ")} FROM ${name(table)}
      WHERE rowid > ${last} AND (${where}) ORDER BY rowid LIMIT ${PAGE}`,
    );

    statements.push(...rows.flatMap((row) => insert(table, columns, row)));
    more = rows.length === PAGE;
    last = rows.at(-1)?.rowid;
  }

  return statements;
}

/**
 * The SQL that makes an empty database a copy, for a site at `siteUrl`, and the photos it needs.
 * `pluginData` is what to keep from plugins' storage: `{ "my-plugin": { drafts: true, cache: ["latest"] } }`.
 */
export async function clone(query, siteUrl, { pluginData } = {}) {
  const partly = { options: SETTINGS, _plugin_storage: pluginRows(pluginData) };

  const all = (
    await query("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL")
  ).filter((object) => !/^(sqlite|_cf)_/.test(object.name));

  // A search index is a virtual table with tables and triggers of its own. EmDash can rebuild one.
  const virtual = all.filter(({ sql }) => /^CREATE VIRTUAL/i.test(sql)).map((table) => table.name);
  const objects = all.filter(({ sql }) => !virtual.some((table) => sql.includes(table)));
  const made = (type) => objects.filter((o) => o.type === type).map(({ sql }) => `${sql};`);
  const rows = [];

  for (const { type, name: table } of objects)
    if (type === "table" && (CONTENT.test(table) || partly[table]))
      rows.push(...(await rowsOf(query, table, partly[table] ?? "1")));

  return {
    // Triggers last: they are for edits, and would run on every row copied.
    sql: [
      "PRAGMA defer_foreign_keys = TRUE;",
      ...made("table"),
      ...rows,
      `INSERT INTO options (name, value) VALUES ('emdash:site_url', ${literal(JSON.stringify(siteUrl))});`,
      ...made("index"),
      ...made("trigger"),
    ].join("\n"),
    photos: (await query("SELECT storage_key FROM media WHERE status = 'ready'")).map(
      (photo) => photo.storage_key,
    ),
  };
}
