import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolvePuzzlesDir } from "./puzzle-corpus";
import { runCli, validateFilesOnDisk, validateStagedIndex } from "./validate-puzzles";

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
  it("validates the live corpus across all 8 game files and keeps bun.lock registry-neutral", () => {
    const report = validateFilesOnDisk(resolvePuzzlesDir(), null);
    expect(report.ok).toBe(true);
    expect(report.verifiedPuzzles).toBeGreaterThan(0);
    expect(report.totalCorpusPuzzles).toBe(report.verifiedPuzzles);
    expect(report.checkedFiles).toHaveLength(8);
    expect(report.errors).toEqual([]);

    // Ensure bun.lock never commits private Azure CFS / corporate registry URLs.
    const lockText = readFileSync(resolve(process.cwd(), "bun.lock"), "utf8");
    expect(lockText).not.toContain("pkgs.dev.azure.com");
    expect(lockText).toContain('"name": "math-bites"');
  });

  it("rejects invalid puzzles, duplicates with accurate source index, metadata limits, unknown fields, and missing files", () => {
    const dir = makeTempDir("math-bites-corpus-");
    cpSync(resolvePuzzlesDir(), dir, { recursive: true });

    const nerdlePath = join(dir, "nerdle.json");
    const nerdles = JSON.parse(readFileSync(nerdlePath, "utf8")) as Array<Record<string, unknown>>;
    const invalidIdx = nerdles.length;
    // Place an invalid entry BEFORE a duplicate to assert sourceIndex accuracy.
    nerdles.push({
      difficulty: "easy",
      title: "Broken Math",
      puzzleData: { length: 6, maxGuesses: 6 },
      solutionData: { equation: "1+1=99" },
    });
    const unknownIdx = nerdles.length;
    nerdles.push({
      ...nerdles[0],
      extraField: true,
      title: "x".repeat(121),
      tags: Array.from({ length: 13 }, (_, i) => `t${i}`),
    });
    const dupIdx = nerdles.length;
    nerdles.push({
      ...nerdles[0],
      title: "Renamed Duplicate",
    });
    writeFileSync(nerdlePath, JSON.stringify(nerdles, null, 2));

    const report = validateFilesOnDisk(dir, [nerdlePath], dir);
    expect(report.ok).toBe(false);
    expect(
      report.errors.some((e) => e.code === "invalid_equation" && e.index === invalidIdx),
    ).toBe(true);
    expect(
      report.errors.some((e) => e.code === "unknown_field" && e.index === unknownIdx),
    ).toBe(true);
    expect(
      report.errors.some((e) => e.code === "title_too_long" && e.index === unknownIdx),
    ).toBe(true);
    expect(
      report.errors.some((e) => e.code === "too_many_tags" && e.index === unknownIdx),
    ).toBe(true);
    expect(
      report.errors.some((e) => e.code === "duplicate_fingerprint" && e.index === dupIdx),
    ).toBe(true);

    // Passing two distinct files for the same game fails cleanly instead of silently ignoring the first.
    const altDir = makeTempDir("math-bites-alt-");
    const altNerdle = join(altDir, "nerdle.json");
    writeFileSync(altNerdle, "[]");
    const dupTarget = validateFilesOnDisk(dir, [nerdlePath, altNerdle], dir);
    expect(dupTarget.ok).toBe(false);
    expect(dupTarget.errors.some((e) => e.code === "duplicate_game_file")).toBe(true);

    // Passing a nonexistent explicit path fails cleanly instead of reading another file.
    const missingExplicit = validateFilesOnDisk(dir, [join(dir, "missing/nerdle.json")], dir);
    expect(missingExplicit.ok).toBe(false);
    expect(missingExplicit.errors.some((e) => e.code === "missing_game_file")).toBe(true);

    // Stray file in puzzlesDir fails --all validation.
    writeFileSync(join(dir, "stray_batch.json"), "[]");
    const strayReport = validateFilesOnDisk(dir, null, dir);
    expect(strayReport.ok).toBe(false);
    expect(strayReport.errors.some((e) => e.code === "unknown_game_file")).toBe(true);
    rmSync(join(dir, "stray_batch.json"));

    // Deleting a required game file fails even when targeting another file.
    rmSync(join(dir, "digits.json"));
    const missingReport = validateFilesOnDisk(dir, [join(dir, "kenken.json")], dir);
    expect(missingReport.ok).toBe(false);
    expect(
      missingReport.errors.some((e) => e.code === "missing_game_file" && e.gameType === "digits"),
    ).toBe(true);
  });

  it("--staged reads git index blobs rather than working-tree files and catches deletions, nested files, and unstaged engine edits", () => {
    const repo = makeTempDir("math-bites-git-");
    const git = (args: string[]) =>
      execFileSync("git", args, {
        cwd: repo,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
      });

    git(["init", "-q"]);
    cpSync(resolvePuzzlesDir(), join(repo, "puzzles"), { recursive: true });
    mkdirSync(join(repo, "src/puzzles"), { recursive: true });
    writeFileSync(join(repo, "src/puzzles/nerdle.ts"), "// stub\n");
    git(["add", "puzzles", "src/puzzles/nerdle.ts"]);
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
    writeFileSync(nerdlePath, original);

    const badStaged = validateStagedIndex(repo);
    expect(badStaged.ok).toBe(false);
    expect(badStaged.errors.some((e) => e.code === "invalid_equation")).toBe(true);

    // Stage a real valid new puzzle while breaking the working tree -> --staged MUST verify & pass.
    const withValid = JSON.parse(original) as Array<Record<string, unknown>>;
    withValid.push({
      difficulty: "easy",
      title: "Staged Valid",
      puzzleData: { length: 6, maxGuesses: 6 },
      solutionData: { equation: "4+8=12" },
    });
    writeFileSync(nerdlePath, JSON.stringify(withValid, null, 2));
    git(["add", "puzzles/nerdle.json"]);
    writeFileSync(nerdlePath, "{not json");
    const goodStaged = validateStagedIndex(repo);
    expect(goodStaged.ok).toBe(true);
    expect(goodStaged.checkedFiles).toEqual(["puzzles/nerdle.json"]);

    // Unstaged edit to src/puzzles/nerdle.ts while puzzles/nerdle.json is staged -> rejected.
    writeFileSync(join(repo, "src/puzzles/nerdle.ts"), "// unstaged edit\n");
    const dirtyEngine = validateStagedIndex(repo);
    expect(dirtyEngine.ok).toBe(false);
    expect(dirtyEngine.errors.some((e) => e.code === "unstaged_validator_changes")).toBe(true);
    writeFileSync(join(repo, "src/puzzles/nerdle.ts"), "// stub\n");

    // Nested file under puzzles/nested/kenken.json -> rejected as unknown_game_file.
    mkdirSync(join(repo, "puzzles/nested"), { recursive: true });
    writeFileSync(join(repo, "puzzles/nested/kenken.json"), "[]");
    git(["add", "puzzles/nested/kenken.json"]);
    const nestedReport = validateStagedIndex(repo);
    expect(nestedReport.ok).toBe(false);
    expect(nestedReport.errors.some((e) => e.code === "unknown_game_file")).toBe(true);
    git(["rm", "-qf", "puzzles/nested/kenken.json"]);

    // Restore working tree, stage deletion of a required game file -> --staged MUST fail cleanly.
    writeFileSync(nerdlePath, original);
    git(["add", "puzzles/nerdle.json"]);
    git(["rm", "-q", "puzzles/make_1.json"]);
    const deletedReport = validateStagedIndex(repo);
    expect(deletedReport.ok).toBe(false);
    expect(deletedReport.errors.some((e) => e.code === "missing_game_file")).toBe(true);
  });

  it("runCli supports --all, --json, --help, and rejects unknown flags", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(runCli(["--all", "--json"])).toBe(0);
      const parsed = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as { ok: boolean };
      expect(parsed.ok).toBe(true);

      expect(runCli(["--help"])).toBe(0);
      expect(runCli(["--bogus-flag"])).toBe(2);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
