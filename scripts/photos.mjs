#!/usr/bin/env node
// Optional, for local development: downloads the site's starting photos (seed/photos.json) from
// production's bucket, the only place they are kept, into seed/images (git-ignored), where `astro dev`
// finds them when it sets the site up (src/lib/first-run.ts). Needs `npx cf auth login`. Only reads production.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PRODUCTION_R2 } from "../cloudflare.config.ts";

const photos = JSON.parse(readFileSync(new URL("../seed/photos.json", import.meta.url), "utf8"));
const folder = new URL("../seed/images/", import.meta.url);
mkdirSync(folder, { recursive: true });
let failed = 0;

for (const { filename, storage_key, size } of photos) {
  const target = new URL(filename, folder);
  if (existsSync(target)) continue;

  const { status, stdout } = spawnSync(
    "npx",
    ["cf", "r2", "objects", "get", storage_key, "--bucket-name", PRODUCTION_R2, "--quiet"],
    { stdio: ["ignore", "pipe", "inherit"], maxBuffer: 100_000_000 },
  );

  if (status === 0 && stdout.length === size) {
    writeFileSync(target, stdout);
    console.log(`Downloaded ${filename}`);
  } else {
    console.error(`Couldn't download ${filename}.`);
    failed++;
  }
}

if (failed) process.exitCode = 1;
else console.log("The starting photos are here. Open the setup address (README) to add them.");
