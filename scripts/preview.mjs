#!/usr/bin/env node
// Per-branch previews, each with its own D1 database, R2 bucket and KV namespace (sign-in sessions).
// A new one starts as a copy of production's content and photos (scripts/clone.mjs says what stays
// behind), or from the seed until production is set up. Production is only ever read.
//
//   node scripts/preview.mjs deploy [--branch <name>] [--fresh]
//   node scripts/preview.mjs delete [--branch <name>]
//
// deploy: creates `haywardsfamilyicecream-com-<branch>` in D1, R2 and KV if missing, runs
//         `cf previews deploy` with them bound (see cloudflare.config.ts), then finishes the setup:
//         the seed on an empty database, or the fields this branch adds to it. Later runs keep the
//         preview's content; --fresh throws away its database and photos and copies again.
// delete: deletes the Worker Preview, its database, bucket and namespace.
//
// Auth: CLOUDFLARE_API_TOKEN, with D1 Edit and Workers R2 Storage Edit as well as the
// Workers permissions. Account: CLOUDFLARE_ACCOUNT_ID, otherwise the only account the
// token can see. Setup gets past Cloudflare Access with a service token:
// PREVIEW_ACCESS_CLIENT_ID and PREVIEW_ACCESS_CLIENT_SECRET.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PRODUCTION_D1, PRODUCTION_R2 } from "../cloudflare.config.ts";
import { clone, isSetUp } from "./clone.mjs";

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
  console.error("Usage: node scripts/preview.mjs <deploy|delete> [--branch <name>] [--fresh]");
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

/** One SELECT at a time, as this is also how production is read. */
const reader = (databaseId) => async (sql) => {
  if (!/^SELECT [^;]*$/.test(sql)) throw new Error(`Not a single SELECT: ${sql}`);

  const { result } = await api(`/accounts/${account}/d1/database/${databaseId}/query`, {
    method: "POST",
    body: { sql },
  });

  return result[0].results;
};

/** Runs a whole SQL file on a database. If any of it fails, D1 keeps none of it. */
async function importSql(databaseId, sql) {
  const path = `/accounts/${account}/d1/database/${databaseId}/import`;
  const step = async (body) => (await api(path, { method: "POST", body })).result;
  const etag = createHash("md5").update(sql).digest("hex");
  const { upload_url, filename } = await step({ action: "init", etag });
  const upload = await fetch(upload_url, { method: "PUT", body: sql });
  if (!upload.ok) throw new Error(`Uploading the copy: ${upload.status}`);

  let state = await step({ action: "ingest", etag, filename });

  while (state.status !== "complete") {
    if (state.status === "error" || state.success === false)
      throw new Error(`Importing the copy: ${state.error}`);

    await sleep(1000);
    state = await step({ action: "poll", current_bookmark: state.at_bookmark });
  }
}

// ---------------------------------------------------------------- R2

const bucketPath = `/accounts/${account}/r2/buckets/${name}`;

const objectPath = (key, bucket = name) =>
  `/accounts/${account}/r2/buckets/${bucket}/objects/${key.split("/").map(encodeURIComponent).join("/")}`;

/** Files go as they are, not as JSON. Undefined if there is no such file. */
async function file(path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...init.headers },
  });

  if (response.status === 404 && !init.method) return undefined;
  if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${response.status}`);

  return response;
}

const putObject = (key, body, type) =>
  file(objectPath(key), { method: "PUT", body, headers: { "Content-Type": type } });

/** A few at a time: photos are large, and the API has a rate limit. */
async function forEach(items, work) {
  const left = [...items];

  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (left.length) await work(left.shift());
    }),
  );
}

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

/** The workers.dev address, not the custom domain: see setUp. */
async function previewUrl() {
  const { result } = await api(`/accounts/${account}/workers/subdomain`);

  return `https://${slug}-${PREFIX}.${result.subdomain}.workers.dev`;
}

/** From production's bucket to the preview's. Answers how many weren't there. */
async function copyPhotos(keys) {
  let absent = 0;

  await forEach(keys, async (key) => {
    const photo = await file(objectPath(key, PRODUCTION_R2));

    if (!photo) {
      absent++;

      return log(`Production has no file for ${key}`);
    }

    await putObject(
      key,
      await photo.arrayBuffer(),
      photo.headers.get("Content-Type") ?? "application/octet-stream",
    );
  });

  return absent;
}

/** Content and photos for a preview that has none: production's, or the seed until that is set up. */
async function start(database) {
  const production = reader(PRODUCTION_D1.id);

  if (!(await isSetUp(production))) {
    log(
      "Production isn't set up yet, so this preview starts from the seed, with production's photos",
    );

    const photos = JSON.parse(
      readFileSync(new URL("../seed/photos.json", import.meta.url), "utf8"),
    );

    if (await copyPhotos(photos.map((photo) => photo.storage_key)))
      throw new Error("Setup needs every starting photo (seed/photos.json).");

    return;
  }

  log("Copying production's content and photos");
  const { sql, photos } = await clone(production, await previewUrl());

  // Photos first: once its content is in, a preview counts as started.
  await copyPhotos(photos);
  await importSql(database.uuid, sql);
  log(`Copied production, with ${photos.length} photos and files`);
}

// EmDash's own setup, which fills an empty database from seed/seed.json. It takes several requests
// on D1: each answers whether there is more to do, and 409 once the site is set up. The site then
// adds the fields this branch's seed has and the preview's content lacks (src/lib/new-fields.ts), and
// says so in X-Added.
async function setUp(address) {
  const id = process.env.PREVIEW_ACCESS_CLIENT_ID;
  const secret = process.env.PREVIEW_ACCESS_CLIENT_SECRET;
  if (!id || !secret)
    return log("No Access service token; open the preview's /admin to finish setting it up");

  // The workers.dev address, not the custom domain: the zone's Bot Fight Mode answers requests
  // from CI servers with a 403 before Access sees them, and workers.dev isn't in the zone.
  const url = `${address}/_emdash/api/setup`;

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

      if (response.status === 409) {
        const added = response.headers.get("X-Added");
        if (added) return log(`The preview is set up. New from this branch: ${added}`);
      }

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

/** Runs `cf`, showing what it prints, and answers what it printed. */
function cf(cfArgs, { env = {}, fatal = true } = {}) {
  const run = spawnSync("npx", ["cf", ...cfArgs], {
    stdio: ["inherit", "pipe", "inherit"],
    encoding: "utf8",
    maxBuffer: 100_000_000,
    env: { ...process.env, ...env },
  });

  process.stdout.write(run.stdout ?? "");

  if (run.status !== 0 && fatal) process.exit(run.status ?? 1);

  return run.stdout;
}

if (command === "deploy") {
  let database = await findDatabase();
  const fresh = flag("fresh");

  if (database && fresh) {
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
  } else if (fresh) {
    log(`Emptying ${name} (R2)`);
    await emptyBucket();
  }

  const query = reader(database.uuid);
  if (!(await isSetUp(query))) await start(database);

  let sessions = await findNamespace();

  if (!sessions) {
    log(`Creating ${kvTitle} (KV)`);
    sessions = (await api(kvPath, { method: "POST", body: { title: kvTitle } })).result;
  }

  const printed = cf(["previews", "deploy", "--preview-name", branch], {
    env: {
      PREVIEW_D1_NAME: name,
      PREVIEW_D1_ID: database.uuid,
      PREVIEW_R2_BUCKET: name,
      PREVIEW_KV_ID: sessions.id,
    },
  });

  // Just after a deploy the preview's own address can still be answered by the version before, which may
  // not know what this branch adds, so ask this deployment by its own. A site that isn't set up yet has no
  // version before, and remembers the address it's set up at.
  const deployment = printed.match(/https:\/\/[0-9a-f]{8}-[\w.-]+\.workers\.dev/)?.[0];

  if (await isSetUp(query)) {
    if (!deployment) throw new Error("cf didn't say what address the deployment has.");
    await setUp(deployment);
  } else {
    await setUp(await previewUrl());
  }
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
