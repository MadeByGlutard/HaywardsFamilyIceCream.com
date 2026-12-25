#!/usr/bin/env node
// Per-branch previews, each with its own D1 database, R2 bucket and KV namespace (sign-in sessions),
// started from seed/seed.json. Nothing is read from production.
//
//   node scripts/preview.mjs deploy [--branch <name>] [--reseed]
//   node scripts/preview.mjs delete [--branch <name>]
//
// deploy: creates `haywardsfamilyicecream-com-<branch>` in D1, R2 and KV if missing, runs
//         `cf previews deploy` with them bound (see cloudflare.config.ts), then EmDash's setup if
//         the database is new. --reseed throws away the database and photos and starts over.
// delete: deletes the Worker Preview, its database, bucket and namespace.
//
// Auth: CLOUDFLARE_API_TOKEN, with D1 Edit and Workers R2 Storage Edit as well as the
// Workers permissions. Account: CLOUDFLARE_ACCOUNT_ID, otherwise the only account the
// token can see. Setup gets past Cloudflare Access with a service token:
// PREVIEW_ACCESS_CLIENT_ID and PREVIEW_ACCESS_CLIENT_SECRET.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const PREFIX = "haywardsfamilyicecream-com";
const LOCATION = "enam";
const API = "https://api.cloudflare.com/client/v4";

// ---------------------------------------------------------------- arguments

const args = process.argv.slice(2);
const command = args[0];
const flag = (name) => args.includes(`--${name}`);

const option = (name) => {
  const i = args.indexOf(`--${name}`);

  return i === -1 ? undefined : args[i + 1];
};

if (!["deploy", "delete"].includes(command)) {
  console.error("Usage: node scripts/preview.mjs <deploy|delete> [--branch <name>] [--reseed]");
  process.exit(2);
}

function currentBranch() {
  const fromCi =
    process.env.WORKERS_CI_BRANCH || process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME;

  if (fromCi) return fromCi;

  const git = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" });
  const branch = git.stdout.trim();
  if (!branch || branch === "HEAD") throw new Error("No branch found; pass --branch <name>.");

  return branch;
}

const branch = option("branch") ?? currentBranch();
if (branch === "main") throw new Error("main is production; previews are for other branches.");

// D1 and R2 names: lowercase letters, digits and dashes; R2 allows at most 63 characters.
const slug = branch
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "")
  .slice(0, 63 - PREFIX.length - 1)
  .replace(/-+$/g, "");

if (!slug) throw new Error(`Cannot make a resource name from branch "${branch}".`);

// `a/b` and `a-b` make the same slug. Unless the slug is the branch's own name, a hash keeps their storage apart.
const hash = createHash("sha256").update(branch).digest("hex").slice(0, 6);
const name = `${PREFIX}-${slug === branch ? slug : `${slug.slice(0, 63 - PREFIX.length - 8).replace(/-+$/, "")}-${hash}`}`;

// ---------------------------------------------------------------- Cloudflare API

const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) throw new Error("Set CLOUDFLARE_API_TOKEN.");

async function api(path, { method = "GET", body, allow404 = false } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (allow404 && response.status === 404) return undefined;

  const json = await response.json().catch(() => ({}));

  if (!response.ok || json.success === false) {
    throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(json.errors ?? json)}`);
  }

  return json;
}

async function accountId() {
  if (process.env.CLOUDFLARE_ACCOUNT_ID) return process.env.CLOUDFLARE_ACCOUNT_ID;

  const { result } = await api("/accounts");
  if (result.length !== 1)
    throw new Error("Set CLOUDFLARE_ACCOUNT_ID; the token sees more than one account.");

  return result[0].id;
}

const account = await accountId();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => console.log(`[preview] ${message}`);

// ---------------------------------------------------------------- D1

async function findDatabase() {
  const { result } = await api(`/accounts/${account}/d1/database?name=${encodeURIComponent(name)}`);

  return result.find((db) => db.name === name);
}

async function createDatabase() {
  const { result } = await api(`/accounts/${account}/d1/database`, {
    method: "POST",
    body: { name, primary_location_hint: LOCATION },
  });

  return result;
}

async function deleteDatabase(databaseId) {
  await api(`/accounts/${account}/d1/database/${databaseId}`, { method: "DELETE" });
}

// ---------------------------------------------------------------- R2

const bucketPath = `/accounts/${account}/r2/buckets/${name}`;

const objectPath = (key) =>
  `${bucketPath}/objects/${key.split("/").map(encodeURIComponent).join("/")}`;

async function bucketExists() {
  return (await api(bucketPath, { allow404: true })) !== undefined;
}

async function listObjects() {
  const keys = [];
  let cursor;

  do {
    const query = new URLSearchParams({ per_page: "1000", ...(cursor ? { cursor } : {}) });
    const json = await api(`${bucketPath}/objects?${query}`);
    keys.push(...json.result.map((object) => object.key));
    cursor = json.result_info?.is_truncated ? json.result_info.cursor : undefined;
  } while (cursor);

  return keys;
}

async function emptyBucket() {
  for (const key of await listObjects()) await api(objectPath(key), { method: "DELETE" });
}

async function emptyAndDeleteBucket() {
  await emptyBucket();
  await api(bucketPath, { method: "DELETE" });
}

// ---------------------------------------------------------------- KV (sign-in sessions)

const kvPath = `/accounts/${account}/storage/kv/namespaces`;
const kvTitle = `${name}-session`;

async function findNamespace() {
  for (let page = 1; ; page++) {
    const { result } = await api(`${kvPath}?per_page=100&page=${page}`);
    const found = result.find((namespace) => namespace.title === kvTitle);
    if (found || result.length < 100) return found;
  }
}

// ---------------------------------------------------------------- commands

// EmDash's own setup, which fills an empty database from seed/seed.json. It takes several requests
// on D1: each answers whether there is more to do, and 409 once the site is set up.
async function setUp() {
  const id = process.env.PREVIEW_ACCESS_CLIENT_ID;
  const secret = process.env.PREVIEW_ACCESS_CLIENT_SECRET;
  if (!id || !secret)
    return log("No Access service token; open the preview's /admin to finish setting it up");

  // The workers.dev address, not the custom domain: the zone's Bot Fight Mode answers requests
  // from CI servers with a 403 before Access sees them, and workers.dev isn't in the zone.
  const { result } = await api(`/accounts/${account}/workers/subdomain`);
  const url = `https://${slug}-${PREFIX}.${result.subdomain}.workers.dev/_emdash/api/setup`;

  const { title, tagline } = JSON.parse(
    readFileSync(new URL("../seed/seed.json", import.meta.url), "utf8"),
  ).settings;

  for (let request = 1, failures = 0; request <= 60 && failures < 10; request++) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-EmDash-Request": "1",
          "CF-Access-Client-Id": id,
          "CF-Access-Client-Secret": secret,
        },
        body: JSON.stringify({ title, tagline, includeContent: true }),
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
      });

      if (response.status === 409) return log("The preview is set up");

      const answer = await response.text();

      if (response.ok) {
        if (JSON.parse(answer).data.seedComplete)
          return log(`Set up from seed/seed.json in ${request} requests`);

        continue;
      }

      log(`Setup answered ${response.status}: ${answer.slice(0, 300)}`);
    } catch (error) {
      log(`Setup: ${error.message}`);
    }

    // Right after a deploy the address may not answer yet.
    failures++;
    await sleep(10_000);
  }

  throw new Error("The preview is deployed, but couldn't be set up.");
}

function cf(cfArgs, { env = {}, fatal = true } = {}) {
  const run = spawnSync("npx", ["cf", ...cfArgs], {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });

  if (run.status !== 0 && fatal) process.exit(run.status ?? 1);

  return run.status === 0;
}

if (command === "deploy") {
  let database = await findDatabase();
  const reseed = flag("reseed");

  if (database && reseed) {
    log(`Deleting ${name} (D1) to start over`);
    await deleteDatabase(database.uuid);
    database = undefined;
  }

  log(`${database ? "Using" : "Creating"} ${name} (D1)`);
  database ??= await createDatabase();

  if (!(await bucketExists())) {
    log(`Creating ${name} (R2)`);

    await api(`/accounts/${account}/r2/buckets`, {
      method: "POST",
      body: { name, locationHint: LOCATION },
    });
  } else if (reseed) {
    log(`Emptying ${name} (R2)`);
    await emptyBucket();
  }

  let sessions = await findNamespace();

  if (!sessions) {
    log(`Creating ${kvTitle} (KV)`);
    sessions = (await api(kvPath, { method: "POST", body: { title: kvTitle } })).result;
  }

  cf(["previews", "deploy", "--preview-name", branch], {
    env: {
      PREVIEW_D1_NAME: name,
      PREVIEW_D1_ID: database.uuid,
      PREVIEW_R2_BUCKET: name,
      PREVIEW_KV_ID: sessions.id,
    },
  });

  await setUp();
} else {
  log(`Deleting the ${branch} preview`);

  // Keep going if the Worker Preview is already gone, so its storage still gets removed.
  cf(["previews", "delete", branch, "--worker", PREFIX, "--force"], { fatal: false });
  const database = await findDatabase();

  if (database) {
    await deleteDatabase(database.uuid);
    log(`Deleted ${name} (D1)`);
  }

  if (await bucketExists()) {
    await emptyAndDeleteBucket();
    log(`Deleted ${name} (R2)`);
  }

  const sessions = await findNamespace();

  if (sessions) {
    await api(`${kvPath}/${sessions.id}`, { method: "DELETE" });
    log(`Deleted ${kvTitle} (KV)`);
  }
}
