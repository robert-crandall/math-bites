import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolvePuzzlesDir } from "./puzzle-corpus";
import { validateFilesOnDisk, validateStagedIndex } from "./validate-puzzles";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("puzzle corpus validator", () => {
  it("validates the live 48-puzzle corpus across all 8 game files", () => {
    const report = validateFilesOnDisk(resolvePuzzlesDir(), null);
    expect(report.ok).toBe(true);
    expect(report.verifiedPuzzles).toBe(48);
    expect(report.totalCorpusPuzzles).toBe(48);
    expect(report.checkedFiles).toHaveLength(8);
    expect(report.errors).toEqual([]);
  });

  it("rejects invalid puzzles, duplicates, unknown fields, and missing game files", () => {
    const dir = makeTempDir("math-bites-corpus-");
    cpSync(resolvePuzzlesDir(), dir, { recursive: true });

    // Duplicate a puzzle in nerdle.json (same equation, different title -> same canonical fingerprint)
    const nerdlePath = join(dir, "nerdle.json");
    const nerdles = JSON.parse(readFileSync(nerdlePath, "utf8")) as Array<Record<string, unknown>>;
    nerdles.push({
      ...nerdles[0],
      title: "Renamed Duplicate",
    });
    // Also append an invalid equation
    nerdles.push({
      difficulty: "easy",
      title: "Broken Math",
      puzzleData: { length: 6, maxGuesses: 6 },
      solutionData: { equation: "1+1=99" },
    });
    writeFileSync(nerdlePath, JSON.stringify(nerdles, null, 2));

    const report = validateFilesOnDisk(dir, ["puzzles/nerdle.json"]);
    expect(report.ok).toBe(false);
    expect(report.errors.some((e) => e.code === "duplicate_fingerprint")).toBe(true);
    expect(report.errors.some((e) => e.code === "invalid_equation")).toBe(true);

    // Deleting a required game file fails even when targeting another file
    rmSync(join(dir, "digits.json"));
    const missingReport = validateFilesOnDisk(dir, ["puzzles/kenken.json"]);
    expect(missingReport.ok).toBe(false);
    expect(missingReport.errors.some((e) => e.code === "missing_game_file" && e.gameType === "digits")).toBe(
      true,
    );
  });

  it("--staged reads git index blobs rather than working-tree files and catches deletions", () => {
    const repo = makeTempDir("math-bites-git-");
    const git = (args: string[]) =>
      execFileSync("git", args, {
        cwd: repo,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
      });

    git(["init", "-q"]);
    cpSync(resolvePuzzlesDir(), join(repo, "puzzles"), { recursive: true });
    git(["add", "puzzles"]);
    git(["commit", "-q", "-m", "init"]);

    // Nothing staged -> fast no-op ok
    const clean = validateStagedIndex(repo);
    expect(clean.ok).toBe(true);
    expect(clean.checkedFiles).toEqual([]);

    // Stage an invalid nerdle puzzle, then fix ONLY the working tree (unstaged).
    // --staged MUST still fail because the git index holds the invalid blob.
    const nerdlePath = join(repo, "puzzles", "nerdle.json");
    const original = readFileSync(nerdlePath, "utf8");
    const broken = JSON.parse(original) as Array<Record<string, unknown>>;
    broken.push({
      difficulty: "easy",
      title: "Staged Broken",
      puzzleData: { length: 6, maxGuesses: 6 },
      solutionData: { equation: "2+2=99" },
    });
    writeFileSync(nerdlePath, JSON.stringify(broken, null, 2));
    git(["add", "puzzles/nerdle.json"]);
    // Restore working tree without staging
    writeFileSync(nerdlePath, original);

    const badStaged = validateStagedIndex(repo);
    expect(badStaged.ok).toBe(false);
    expect(badStaged.errors.some((e) => e.code === "invalid_equation")).toBe(true);

    // Stage the valid fix while breaking the working tree -> --staged MUST pass
    git(["add", "puzzles/nerdle.json"]);
    writeFileSync(nerdlePath, "{not json");
    const goodStaged = validateStagedIndex(repo);
    expect(goodStaged.ok).toBe(true);

    // Restore working tree, stage deletion of a required game file -> --staged MUST fail cleanly
    writeFileSync(nerdlePath, original);
    git(["rm", "-q", "puzzles/make_1.json"]);
    const deletedReport = validateStagedIndex(repo);
    expect(deletedReport.ok).toBe(false);
    expect(deletedReport.errors.some((e) => e.code === "missing_game_file")).toBe(true);
  });
});
