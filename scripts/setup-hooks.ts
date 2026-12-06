import { execFileSync } from "node:child_process";

function getHooksPath(): string {
  try {
    return execFileSync("git", ["config", "--get", "core.hooksPath"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

const current = getHooksPath();
if (current === ".githooks") {
  console.log("Git pre-commit hooks already configured (core.hooksPath=.githooks).");
  process.exit(0);
}

if (current.length > 0) {
  console.error(
    `Refusing to overwrite existing git core.hooksPath ('${current}').\n` +
      `To enable Math Bites pre-commit validation manually, run:\n` +
      `  git config core.hooksPath .githooks`,
  );
  process.exit(1);
}

execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "inherit" });
console.log("Configured git core.hooksPath=.githooks (pre-commit puzzle validation enabled).");
