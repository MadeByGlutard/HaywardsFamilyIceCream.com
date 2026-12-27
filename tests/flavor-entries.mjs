// Flavors entries on a test database, without EmDash.

export const addFlavorsTable = (db) =>
  db
    .prepare(
      "CREATE TABLE ec_flavors (id, slug, status, created_at, updated_at, deleted_at, version, locale, live_revision_id, draft_revision_id, name, type, description, allergens, half_gallon, photo)",
    )
    .run();

/** EmDash's part, as entries.ts asks for it, on the tables themselves. */
export function writer(db) {
  let made = 0;
  let clock = 0;
  const now = () => `2027-01-01T00:00:00.${String(++clock).padStart(6, "0")}Z`;

  const cells = (data) => [
    data.name,
    data.type,
    data.description,
    data.allergens && JSON.stringify(data.allergens),
    Number(data.half_gallon),
    data.photo && JSON.stringify(data.photo),
  ];

  const run = (sql, ...values) =>
    db
      .prepare(sql)
      .bind(...values)
      .run();

  const calls = [];

  return {
    calls,
    async create(data) {
      const id = `E${String(++made).padStart(4, "0")}`;
      calls.push(["create", data.name]);

      await run(
        "INSERT INTO ec_flavors (name, type, description, allergens, half_gallon, photo, id, slug, status, created_at, updated_at, version, locale) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, 1, 'en')",
        ...cells(data),
        id,
        id,
        now(),
        now(),
      );

      return id;
    },
    async settle(id, live, on) {
      calls.push(["settle", live.name, on]);

      await run(
        "UPDATE ec_flavors SET name = ?, type = ?, description = ?, allergens = ?, half_gallon = ?, photo = ?, draft_revision_id = NULL, status = ?, updated_at = ? WHERE id = ?",
        ...cells(live),
        on ? "published" : "draft",
        now(),
        id,
      );
    },
    async stage(id, draft) {
      calls.push(["stage", draft.name]);
      const revision = `R${++made}`;

      await run(
        "INSERT INTO revisions (id, collection, entry_id, data, created_at) VALUES (?, 'flavors', ?, ?, ?)",
        revision,
        id,
        JSON.stringify(draft),
        now(),
      );

      await run("UPDATE ec_flavors SET draft_revision_id = ? WHERE id = ?", revision, id);
    },
  };
}
