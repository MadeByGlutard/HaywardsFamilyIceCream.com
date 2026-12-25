// Production is deployed only from main, exactly as pushed to GitHub.
import { execFileSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
git("fetch", "--quiet", "origin", "main");

function findProblem() {
  if (git("branch", "--show-current") !== "main") return "switch to main";
  if (git("status", "--porcelain")) return "commit or remove the changes in this folder";
  if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main"))
    return "push or pull, so main matches GitHub";

  return undefined;
}

const problem = findProblem();

if (problem) {
  console.error(`Not deploying to production: ${problem} first.`);
  process.exit(1);
}
