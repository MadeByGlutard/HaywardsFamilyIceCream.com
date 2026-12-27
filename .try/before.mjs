import { start, url } from "./common.mjs";

const { browser, page, snap, step } = await start();
// The old page is look-only without a connection to Square, so say that there is one.
await page.route("**/_emdash/api/plugins/haywards-admin/flavors", async (route) => {
  const response = await route.fetch();
  const json = await response.json();
  json.data.locked = "";
  await route.fulfill({ response, json });
});
await step("list", async () => {
  await page.goto(url + "/_emdash/admin/plugins/haywards-admin/flavors");
  await page.getByText("Appalachian Trail").waitFor({ timeout: 90000 });
  await snap("before-list");
});
await step("editor", async () => {
  await page.getByRole("button", { name: /Black Diamond/ }).click();
  await page.getByText("Sold in half gallons").waitFor();
  await snap("before-editor");
});
await step("phone", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url + "/_emdash/admin/plugins/haywards-admin/flavors");
  await page.getByText("Appalachian Trail").waitFor({ timeout: 90000 });
  await snap("before-list-phone");
  await page.getByRole("button", { name: /Black Diamond/ }).click();
  await snap("before-editor-phone");
});
await browser.close();
