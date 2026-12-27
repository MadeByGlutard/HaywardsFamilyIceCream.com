import { start, url } from "./common.mjs";

const { browser, page, snap, step, api } = await start();
const list = "/_emdash/admin/content/flavors";

const all = async () => {
  const items = [];
  let cursor;

  do {
    const r = await api(
      "GET",
      `/content/flavors?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );

    if (!r.data) throw new Error(JSON.stringify(r));
    items.push(...r.data.items);
    cursor = r.data.nextCursor;
  } while (cursor);

  return items;
};

const one = async (name) => (await all()).find((i) => i.data.name === name);
const get = async (id) => (await api("GET", `/content/flavors/${id}`)).data;

const open = async (name) => {
  const { id } = await one(name);
  await page.goto(`${url}${list}/${id}`);
  await page.getByLabel("Name", { exact: true }).waitFor({ timeout: 60000 });

  return id;
};

const plugin = (route, body) =>
  api(body ? "POST" : "GET", `/plugins/haywards-admin/${route}`, body);

const save = async (id, data) => api("PUT", `/content/flavors/${id}`, { data });
const publish = (id) => api("POST", `/content/flavors/${id}/publish`, {});
const brief = (r) => `${r.status} ${r.error ? `${r.error.code}: ${r.error.message}` : ""}`;

await step("first copy", async () => {
  const said = [];
  const t = Date.now();

  for (let left = 1; left;) {
    const r = await plugin("flavors-copy", {});
    if (!r.data) throw new Error(JSON.stringify(r).slice(0, 400));
    left = r.data.left;
    if (r.data.failed.length || r.data.error) console.log("FAIL copying", JSON.stringify(r.data));
    said.push(`${left} left at ${Date.now() - t} ms`);
  }

  return `${said.join(", ")}; ${(await all()).length} entries`;
});
await step("list", async () => {
  await page.goto(url + list, { timeout: 90000 });
  await page.getByText("Appalachian Trail").waitFor({ timeout: 20000 });
  await page.waitForTimeout(2500);
  await snap("list");
});
await step("editor", async () => {
  await open("Black Diamond");
  await page.getByText("In Square and on the site").waitFor({ timeout: 20000 });
  await snap("editor");
});
await step("draft autosaves, Square not told", async () => {
  const id = await open("Appalachian Trail");
  await page
    .getByRole("textbox", { name: "Description" })
    .fill("Vanilla with peanut butter and brownie");
  await page.waitForTimeout(4500);
  await snap("draft");
  const it = (await get(id)).item;

  return JSON.stringify([
    it.data.description,
    it.liveData?.description,
    (await plugin("square")).data.at,
  ]);
});
await step("publish in the editor", async () => {
  await page
    .getByRole("button", { name: /^Publish/ })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Publish/ })
    .click();
  await page.waitForTimeout(5000);
  await snap("published");
  const it = await one("Appalachian Trail");
  const html = await (await page.request.get(url + "/flavors")).text();

  return JSON.stringify([
    it.status,
    it.data.description,
    html.includes("peanut butter and brownie"),
  ]);
});
await step("refused: same name", async () => {
  const id = await open("Banana Fudge");
  await page.getByLabel("Name", { exact: true }).fill("Black Diamond");
  await page.waitForTimeout(3500);
  await page
    .getByRole("button", { name: /^Publish/ })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Publish/ })
    .click();
  await page.waitForTimeout(3000);
  await snap("refused");
  const r = await publish(id);
  await api("POST", `/content/flavors/${id}/discard-draft`, {});

  return brief(r);
});
await step("changed in both", async () => {
  const it = (await one("Black Raspberry")) ?? (await all())[5];
  console.log(it.data.name);
  await save(it.id, { ...it.data, half_gallon: true, description: "Ours" });
  await plugin("stand-in", { id: it.id, change: "describe" });
  const a = (await get(it.id)).item;

  return (
    JSON.stringify([
      a.data.description,
      a.data.half_gallon,
      a.liveData?.description,
      a.liveData?.half_gallon,
    ]) + brief(await publish(it.id))
  );
});
await step("allergen cleared in Square", async () => {
  const it = await one("Butter Pecan");
  await plugin("stand-in", { id: it.id, change: "allergens" });
  await open("Butter Pecan");
  await page.getByText("Square no longer lists").waitFor({ timeout: 20000 });
  await snap("allergen");
  await page.getByRole("button", { name: "Put it back in Square" }).click();
  await page.waitForTimeout(5000);
  const v = (await plugin("flavors")).data.entries[it.id];

  return JSON.stringify(v);
});
await step("untick by hand", async () => {
  const id = await open("Butter Pecan");
  await page.getByRole("checkbox", { name: "Nuts" }).click();
  await page.waitForTimeout(3500);
  const r = await publish(id);
  const v = (await get(id)).item;

  return (
    brief(r) +
    JSON.stringify(v.data.allergens) +
    JSON.stringify((await plugin("flavors")).data.entries[id])
  );
});
await step("old version brought back", async () => {
  const it = await one("Black Diamond");
  await save(it.id, {
    ...it.data,
    allergens: { contains: [...it.data.allergens.contains, "Soy"] },
  });
  console.log(brief(await publish(it.id)));
  const revs = await api("GET", `/content/flavors/${it.id}/revisions`);
  const old = revs.data.items.at(-1);
  const r = await api("POST", `/revisions/${old.id}/restore`, {});
  const said = brief(r) + " | " + brief(await publish(it.id));
  await api("POST", `/content/flavors/${it.id}/discard-draft`, {});

  return said;
});
await step("unpublish and trash", async () => {
  const it = (await one("Chocolate")) ?? (await all())[12];
  const u = await api("POST", `/content/flavors/${it.id}/unpublish`, {});
  const d = await api("DELETE", `/content/flavors/${it.id}`);
  const html = await (await page.request.get(url + "/flavors")).text();

  return `${it.data.name} ${brief(u)} | ${brief(d)} | on the page: ${[...html.matchAll(new RegExp(`.{60}>\\s*${it.data.name}\\s*<`, "g"))].map((m) => m[0].slice(-70)).join(" ## ")}`;
});
await step("trash in the list", async () => {
  await page.goto(url + list);
  await page.getByRole("link", { name: "Black Diamond" }).waitFor();
  await page.waitForTimeout(2000);
  await snap("list-after");
});
await step("deleted in Square", async () => {
  const it = (await one("Cotton Candy")) ?? (await all())[15];
  console.log(it.data.name);
  await plugin("stand-in", { id: it.id, change: "delete" });
  await open(it.data.name);
  await page.getByText("Deleted in Square").first().waitFor({ timeout: 20000 });
  await snap("deleted");
  const r = await publish(it.id);

  return brief(r) + JSON.stringify((await plugin("flavors")).data.entries[it.id]);
});
await step("new flavor with a photo", async () => {
  await page.goto(`${url}${list}/new`);
  await page.getByLabel("Name", { exact: true }).waitFor();
  await page.getByLabel("Name", { exact: true }).fill("Moon Dust");
  await snap("new");

  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC",
    "base64",
  );

  const up = await page.request.post(url + "/_emdash/api/media", {
    headers: { "X-EmDash-Request": "1", Origin: url },
    multipart: { file: { name: "moon.png", mimeType: "image/png", buffer: png } },
  });

  const media = (await up.json()).data?.item;
  console.log("upload", up.status(), media?.id);

  const c = await api("POST", "/content/flavors", {
    data: {
      name: "Moon Dust",
      type: "Vegan",
      allergens: { contains: ["Soy"] },
      half_gallon: true,
      photo: { id: media.id, provider: "local" },
    },
  });

  if (!c.data) return brief(c);
  const r = await publish(c.data.item.id);
  const again = await plugin("flavors-copy", {});

  return (
    brief(r) +
    JSON.stringify(again.data) +
    JSON.stringify((await get(c.data.item.id)).item.data.photo) +
    (await all()).length
  );
});
await step("bulk unpublish", async () => {
  const names = (await all()).slice(20, 23);
  for (const it of names)
    console.log(it.data.name, brief(await api("POST", `/content/flavors/${it.id}/unpublish`, {})));
});
await step("duplicate", async () => {
  const it = await one("Appalachian Trail");
  const d = await api("POST", `/content/flavors/${it.id}/duplicate`, {});

  return (
    brief(d) +
    brief(await publish(d.data.item.id)) +
    brief(await api("DELETE", `/content/flavors/${d.data.item.id}`))
  );
});
await step("copying meets drafts, on EmDash itself", async () => {
  const it = await one("Banana Fudge");
  await save(it.id, { ...it.data, half_gallon: true, allergens: { contains: ["Eggs"] } });
  await plugin("stand-in", { id: it.id, change: "describe" });
  const { item } = await get(it.id);
  const copies = await Promise.all([1, 2, 3].map(() => plugin("flavors-copy", {})));

  return JSON.stringify([
    item.data.description,
    item.data.allergens,
    item.data.half_gallon,
    copies.map((r) => r.data),
    (await all()).length,
  ]);
});
await step("allergen waiting", async () => {
  await open("Banana Fudge");
  await page.getByText("until you press Publish").waitFor({ timeout: 20000 });
  await snap("waiting");
});
await step("phone", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url + list);
  await page.getByRole("link", { name: "Black Diamond" }).waitFor();
  await snap("list-phone");
  await open("Black Diamond");
  await snap("editor-phone");
});
await browser.close();
