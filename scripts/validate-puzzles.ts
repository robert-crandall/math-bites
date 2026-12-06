import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { ALL_GAME_TYPES, type GameType } from "../src/puzzles";
import {
  gameTypeFromFilePath,
  parseGameJson,
  resolvePuzzlesDir,
  type CorpusError,
} from "./puzzle-corpus";

export interface ValidationReport {
  ok: boolean;
  mode: "all" | "files" | "staged";
  checkedFiles: string[];
  verifiedPuzzles: number;
  totalCorpusPuzzles: number;
  durationMs: number;
  errors: CorpusError[];
}

function gitStdout(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function findRepoRoot(cwd: string): string {
  return gitStdout(cwd, ["rev-parse", "--show-toplevel"]).trim();
}

function checkDuplicates(
  entries: Array<{ id: string; file: string; gameType: GameType; index: number; title: string | null }>,
  errors: CorpusError[],
): void {
  const seen = new Map<string, { file: string; index: number; title: string | null }>();
  for (const item of entries) {
    const prev = seen.get(item.id);
    if (prev) {
      errors.push({
        file: item.file,
        gameType: item.gameType,
        index: item.index,
        title: item.title,
        path: "",
        code: "duplicate_fingerprint",
        message: `duplicate puzzle (same canonical fingerprint ${item.id.slice(0, 12)} as ${prev.file}[${prev.index}])`,
      });
    } else {
      seen.set(item.id, { file: item.file, index: item.index, title: item.title });
    }
  }
}

export function validateFilesOnDisk(
  puzzlesDir: string,
  targetFiles: string[] | null,
): ValidationReport {
  const start = performance.now();
  const errors: CorpusError[] = [];
  const checkedFiles: string[] = [];
  let verifiedPuzzles = 0;
  let totalCorpusPuzzles = 0;

  const targetGameTypes = new Set<GameType>();
  if (targetFiles && targetFiles.length > 0) {
    for (const rawPath of targetFiles) {
      const gt = gameTypeFromFilePath(rawPath);
      if (!gt) {
        errors.push({
          file: rawPath,
          gameType: null,
          index: null,
          title: null,
          path: "",
          code: "unknown_game_file",
          message: `file '${rawPath}' does not match a known game type (${ALL_GAME_TYPES.join(", ")})`,
        });
        continue;
      }
      targetGameTypes.add(gt);
    }
  } else {
    for (const gt of ALL_GAME_TYPES) targetGameTypes.add(gt);
  }

  const allEntriesForDedupe: Array<{
    id: string;
    file: string;
    gameType: GameType;
    index: number;
    title: string | null;
  }> = [];

  for (const gameType of ALL_GAME_TYPES) {
    const filePath = resolve(puzzlesDir, `${gameType}.json`);
    const fileLabel = `puzzles/${gameType}.json`;
    const runVerifier = targetGameTypes.has(gameType);

    if (!existsSync(filePath)) {
      errors.push({
        file: fileLabel,
        gameType,
        index: null,
        title: null,
        path: "",
        code: "missing_game_file",
        message: `required puzzle file '${fileLabel}' is missing`,
      });
      continue;
    }

    if (runVerifier) {
      checkedFiles.push(fileLabel);
    }
    const text = readFileSync(filePath, "utf8");
    const parsed = parseGameJson(gameType, fileLabel, text, { runVerifier });
    errors.push(...parsed.errors);
    totalCorpusPuzzles += parsed.puzzles.length;
    if (runVerifier) {
      verifiedPuzzles += parsed.puzzles.length;
    }
    parsed.puzzles.forEach((p, index) => {
      allEntriesForDedupe.push({
        id: p.id,
        file: fileLabel,
        gameType,
        index,
        title: p.title,
      });
    });
  }

  checkDuplicates(allEntriesForDedupe, errors);

  return {
    ok: errors.length === 0,
    mode: targetFiles && targetFiles.length > 0 ? "files" : "all",
    checkedFiles,
    verifiedPuzzles,
    totalCorpusPuzzles,
    durationMs: Math.round(performance.now() - start),
    errors,
  };
}

export function validateStagedIndex(cwd: string): ValidationReport {
  const start = performance.now();
  const repoRoot = findRepoRoot(cwd);
  const errors: CorpusError[] = [];
  const checkedFiles: string[] = [];
  let verifiedPuzzles = 0;
  let totalCorpusPuzzles = 0;

  const stagedLines = gitStdout(repoRoot, ["diff", "--cached", "--name-only"])
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const engineOrValidatorChanged = stagedLines.some(
    (p) =>
      p.startsWith("src/puzzles/") ||
      p === "scripts/puzzle-corpus.ts" ||
      p === "scripts/validate-puzzles.ts",
  );

  const stagedPuzzleFiles = new Set<string>();
  for (const p of stagedLines) {
    if (p.startsWith("puzzles/")) {
      stagedPuzzleFiles.add(p);
    }
  }

  if (!engineOrValidatorChanged && stagedPuzzleFiles.size === 0) {
    return {
      ok: true,
      mode: "staged",
      checkedFiles: [],
      verifiedPuzzles: 0,
      totalCorpusPuzzles: 0,
      durationMs: Math.round(performance.now() - start),
      errors: [],
    };
  }

  // Enumerate all paths currently present in the git index under puzzles/.
  const indexPaths = new Set<string>(
    gitStdout(repoRoot, ["ls-files", "--", "puzzles"])
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean),
  );

  // Flag any unknown files staged under puzzles/.
  for (const staged of stagedPuzzleFiles) {
    if (!indexPaths.has(staged)) continue;
    const gt = gameTypeFromFilePath(staged);
    if (!gt) {
      errors.push({
        file: staged,
        gameType: null,
        index: null,
        title: null,
        path: "",
        code: "unknown_game_file",
        message: `staged file '${staged}' does not match a known game type (${ALL_GAME_TYPES.join(", ")})`,
      });
    }
  }

  const allEntriesForDedupe: Array<{
    id: string;
    file: string;
    gameType: GameType;
    index: number;
    title: string | null;
  }> = [];

  for (const gameType of ALL_GAME_TYPES) {
    const fileLabel = `puzzles/${gameType}.json`;
    if (!indexPaths.has(fileLabel)) {
      errors.push({
        file: fileLabel,
        gameType,
        index: null,
        title: null,
        path: "",
        code: "missing_game_file",
        message: `required puzzle file '${fileLabel}' is missing from git index`,
      });
      continue;
    }

    const runVerifier = engineOrValidatorChanged || stagedPuzzleFiles.has(fileLabel);
    if (runVerifier) {
      checkedFiles.push(fileLabel);
    }

    const blob = gitStdout(repoRoot, ["show", `:${fileLabel}`]);
    const parsed = parseGameJson(gameType, fileLabel, blob, { runVerifier });
    errors.push(...parsed.errors);
    totalCorpusPuzzles += parsed.puzzles.length;
    if (runVerifier) {
      verifiedPuzzles += parsed.puzzles.length;
    }
    parsed.puzzles.forEach((p, index) => {
      allEntriesForDedupe.push({
        id: p.id,
        file: fileLabel,
        gameType,
        index,
        title: p.title,
      });
    });
  }

  checkDuplicates(allEntriesForDedupe, errors);

  return {
    ok: errors.length === 0,
    mode: "staged",
    checkedFiles,
    verifiedPuzzles,
    totalCorpusPuzzles,
    durationMs: Math.round(performance.now() - start),
    errors,
  };
}

function formatError(err: CorpusError): string {
  const loc = err.index !== null ? `${err.file}[${err.index}]` : err.file;
  const title = err.title ? ` "${err.title}"` : "";
  const path = err.path ? ` (${err.path})` : "";
  return `  ${loc}${title}${path} [${err.code}]: ${err.message}`;
}

export function runCli(argv: string[], cwd: string = process.cwd()): number {
  let staged = false;
  let jsonOut = false;
  const files: string[] = [];

  for (const arg of argv) {
    if (arg === "--staged") {
      staged = true;
    } else if (arg === "--all") {
      // default behavior
    } else if (arg === "--json") {
      jsonOut = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: bun run validate [options] [puzzles/<game>.json ...]",
          "",
          "Options:",
          "  --all     Validate all 8 puzzle files (default when no files given)",
          "  --staged  Validate staged git index blobs (for pre-commit hook)",
          "  --json    Print machine-readable JSON output",
        ].join("\n"),
      );
      return 0;
    } else if (arg.startsWith("-")) {
      console.error(`Unknown option: ${arg}`);
      return 2;
    } else {
      files.push(relative(cwd, resolve(cwd, arg)) || arg);
    }
  }

  const report = staged
    ? validateStagedIndex(cwd)
    : validateFilesOnDisk(resolvePuzzlesDir(), files.length > 0 ? files : null);

  if (jsonOut) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    if (report.mode === "staged" && report.checkedFiles.length === 0) {
      console.log("No puzzle or engine changes staged; skipping puzzle validation.");
    } else {
      console.log(
        `OK: verified ${report.verifiedPuzzles} puzzle(s) across ${report.checkedFiles.length} file(s) (${report.totalCorpusPuzzles} total in corpus) in ${report.durationMs}ms.`,
      );
    }
  } else {
    console.error(
      `FAILED: ${report.errors.length} error(s) found (${report.checkedFiles.join(", ") || "corpus"}):`,
    );
    for (const err of report.errors) {
      console.error(formatError(err));
    }
  }

  return report.ok ? 0 : 1;
}

if (import.meta.main) {
  process.exit(runCli(process.argv.slice(2)));
}
