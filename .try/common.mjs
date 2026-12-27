import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

export const url = "http://localhost:4321";
mkdirSync("out", { recursive: true });

export async function start() {
  for (let i = 0; i < 90; i++) {
    const ok = await fetch(url + "/flavors").then(
      (r) => r.status,
      () => 0,
    );

    if (ok) break;
    await new Promise((r) => setTimeout(r, 2000));
  }

  const browser = await chromium.launch({ channel: "chrome" });

  const context = await browser.newContext({
    viewport: { width: 1360, height: 900 },
    deviceScaleFactor: 1.5,
    colorScheme: "light",
  });

  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("PAGE ERROR", e.message.slice(0, 300)));
  page.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text().slice(0, 300)));

  const r = await page.goto(url + "/_emdash/api/setup/dev-bypass?redirect=/_emdash/admin", {
    timeout: 180000,
  });

  console.log("signed in", r?.status(), page.url());
  await page
    .getByRole("button", { name: "Get Started" })
    .click({ timeout: 60000 })
    .catch(() => console.log("no welcome"));

  const snap = async (name, opts) => {
    await page.waitForTimeout(700);
    await page.screenshot({ path: `out/${name}.png`, ...opts });
  };

  let n = 0;

  const step = async (name, work) => {
    try {
      const said = await work();
      console.log("OK  ", name, said ?? "");
    } catch (e) {
      console.log(
        "FAIL",
        name,
        e.message.split("\n").slice(0, 4).join(" | ").slice(0, 500),
        page.url(),
      );
      await page.screenshot({ path: `out/fail-${++n}.png` }).catch(() => {});
    }
  };

  const api = async (method, path, body) => {
    const response = await page.request.fetch(url + "/_emdash/api" + path, {
      method,
      headers: { "X-EmDash-Request": "1", "Content-Type": "application/json", Origin: url },
      data: body === undefined ? undefined : JSON.stringify(body),
    });

    const json = await response.json().catch(() => ({}));

    return { status: response.status(), ...json };
  };

  return { browser, page, snap, step, api };
}
