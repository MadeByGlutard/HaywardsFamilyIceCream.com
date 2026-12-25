#!/usr/bin/env node
// Puts the site's starting photos (seed/images) in production's bucket, once, before its first
// setup, which adds them to the Media library (src/lib/first-run.ts). Doing it again changes nothing:
// each file has its own name in the bucket (seed/photos.json). Previews get theirs from preview.mjs.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PRODUCTION_R2 } from "../cloudflare.config.ts";

const photos = JSON.parse(readFileSync(new URL("../seed/photos.json", import.meta.url), "utf8"));

for (const { filename, storage_key } of photos) {
  const file = fileURLToPath(new URL(`../seed/images/${filename}`, import.meta.url));

  const { status } = spawnSync(
    "npx",
    [
      "cf",
      "r2",
      "objects",
      "put",
      storage_key,
      "--bucket-name",
      PRODUCTION_R2,
      "--content-type",
      "image/jpeg",
      "--file",
      file,
      "--quiet",
    ],
    { stdio: "inherit" },
  );

  if (status !== 0) {
    console.error(`Couldn't upload ${filename}.`);
    process.exit(1);
  }

  console.log(`Uploaded ${filename}`);
}
