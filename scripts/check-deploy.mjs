// Production is deployed only from main, exactly as pushed to GitHub.
import { execFileSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
git("fetch", "--quiet", "origin", "main");
const problem =
  git("branch", "--show-current") !== "main"
    ? "switch to main"
    : git("status", "--porcelain")
      ? "commit or remove the changes in this folder"
      : git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")
        ? "push or pull, so main matches GitHub"
        : undefined;
if (problem) {
  console.error(`Not deploying to production: ${problem} first.`);
  process.exit(1);
}
