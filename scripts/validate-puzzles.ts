import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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
    maxBuffer: 256 * 1024 * 1024,
  });
}

function findRepoRoot(cwd: string): string {
  return gitStdout(cwd, ["rev-parse", "--show-toplevel"]).trim();
}

interface DedupeEntry {
  id: string;
  dedupeKey: string;
  file: string;
  gameType: GameType;
  index: number;
  title: string | null;
}

function checkDuplicates(entries: DedupeEntry[], errors: CorpusError[]): void {
  const seenByDedupe = new Map<string, { file: string; index: number }>();
  const seenById = new Map<string, { file: string; index: number }>();
  for (const item of entries) {
    const prevDedupe = seenByDedupe.get(item.dedupeKey);
    if (prevDedupe) {
      errors.push({
        file: item.file,
        gameType: item.gameType,
        index: item.index,
        title: item.title,
        path: "",
        code: "duplicate_fingerprint",
        message: `duplicate puzzle (same canonical content as ${prevDedupe.file}[${prevDedupe.index}])`,
      });
      continue;
    }
    seenByDedupe.set(item.dedupeKey, { file: item.file, index: item.index });

    const prevId = seenById.get(item.id);
    if (prevId) {
      errors.push({
        file: item.file,
        gameType: item.gameType,
        index: item.index,
        title: item.title,
        path: "",
        code: "duplicate_id",
        message: `puzzle ID collision (${item.id}) with ${prevId.file}[${prevId.index}]`,
      });
    } else {
      seenById.set(item.id, { file: item.file, index: item.index });
    }
  }
}

export function validateFilesOnDisk(
  puzzlesDir: string,
  targetFiles: string[] | null,
  cwd: string = process.cwd(),
): ValidationReport {
  const start = performance.now();
  const errors: CorpusError[] = [];
  const checkedFiles: string[] = [];
  let verifiedPuzzles = 0;
  let totalCorpusPuzzles = 0;

  const targetPathsByGame = new Map<GameType, { filePath: string; fileLabel: string }>();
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
      const absPath = resolve(cwd, rawPath);
      const canonicalCorpusPath = resolve(puzzlesDir, `${gt}.json`);
      // Allow either the canonical corpus file or an explicit existing file path.
      const resolvedPath = existsSync(absPath)
        ? absPath
        : rawPath === `puzzles/${gt}.json` && existsSync(canonicalCorpusPath)
          ? canonicalCorpusPath
          : absPath;
      if (!existsSync(resolvedPath)) {
        errors.push({
          file: rawPath,
          gameType: gt,
          index: null,
          title: null,
          path: "",
          code: "missing_game_file",
          message: `puzzle file '${rawPath}' does not exist`,
        });
        continue;
      }
      const previousTarget = targetPathsByGame.get(gt);
      if (previousTarget && previousTarget.filePath !== resolvedPath) {
        errors.push({
          file: rawPath,
          gameType: gt,
          index: null,
          title: null,
          path: "",
          code: "duplicate_game_file",
          message: `multiple files supplied for '${gt}'; specify only one file per game`,
        });
        continue;
      }
      targetPathsByGame.set(gt, { filePath: resolvedPath, fileLabel: rawPath });
    }
  } else if (existsSync(puzzlesDir)) {
    const canonicalNames = new Set(ALL_GAME_TYPES.map((gt) => `${gt}.json`));
    const entries = readdirSync(puzzlesDir, { recursive: true, withFileTypes: true });
    for (const ent of entries) {
      if (ent.isDirectory() || ent.name.startsWith(".") || ent.name.endsWith("~")) continue;
      const fullPath = resolve(ent.parentPath, ent.name);
      const relFromPuzzles = relative(puzzlesDir, fullPath).replaceAll("\\", "/");
      if (!canonicalNames.has(relFromPuzzles)) {
        errors.push({
          file: `puzzles/${relFromPuzzles}`,
          gameType: null,
          index: null,
          title: null,
          path: "",
          code: "unknown_game_file",
          message: `unexpected file 'puzzles/${relFromPuzzles}' in puzzles/ (allowed: ${ALL_GAME_TYPES.map((g) => `${g}.json`).join(", ")})`,
        });
      }
    }
  }

  const allEntriesForDedupe: DedupeEntry[] = [];

  for (const gameType of ALL_GAME_TYPES) {
    const override = targetPathsByGame.get(gameType);
    const filePath = override ? override.filePath : resolve(puzzlesDir, `${gameType}.json`);
    const fileLabel = override ? override.fileLabel : `puzzles/${gameType}.json`;
    const runVerifier = !targetFiles || targetFiles.length === 0 || override !== undefined;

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
    totalCorpusPuzzles += parsed.entries.length;
    if (runVerifier) {
      verifiedPuzzles += parsed.entries.length;
    }
    for (const item of parsed.entries) {
      allEntriesForDedupe.push({
        id: item.puzzle.id,
        dedupeKey: item.dedupeKey,
        file: fileLabel,
        gameType,
        index: item.sourceIndex,
        title: item.puzzle.title,
      });
    }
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

  const stagedLines = gitStdout(repoRoot, ["diff", "--cached", "--name-only", "-z"])
    .split("\0")
    .filter(Boolean);

  const isEngineOrValidatorPath = (p: string) =>
    (p.startsWith("src/puzzles/") && !p.endsWith(".test.ts")) ||
    p === "scripts/puzzle-corpus.ts" ||
    p === "scripts/validate-puzzles.ts";

  const engineOrValidatorChanged = stagedLines.some(isEngineOrValidatorPath);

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

  // Refuse to validate staged blobs with partially-staged engine or validator code.
  const unstagedCodePaths = gitStdout(repoRoot, [
    "diff",
    "--name-only",
    "-z",
    "--",
    "src/puzzles",
    ":!src/puzzles/*.test.ts",
    "scripts/puzzle-corpus.ts",
    "scripts/validate-puzzles.ts",
  ])
    .split("\0")
    .filter(Boolean);
  unstagedCodePaths.push(
    ...gitStdout(repoRoot, [
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      "src/puzzles",
      "scripts/puzzle-corpus.ts",
      "scripts/validate-puzzles.ts",
    ])
      .split("\0")
      .filter(isEngineOrValidatorPath),
  );
  for (const unstaged of unstagedCodePaths) {
    errors.push({
      file: unstaged,
      gameType: null,
      index: null,
      title: null,
      path: "",
      code: "unstaged_validator_changes",
      message: `unstaged edits in '${unstaged}' would make staged validation diverge from the committed code; stage or stash them first`,
    });
  }

  // Enumerate all paths currently present in the git index under puzzles/.
  const indexPaths = new Set<string>(
    gitStdout(repoRoot, ["ls-files", "-z", "--", "puzzles"])
      .split("\0")
      .filter(Boolean),
  );

  // Flag any unknown or nested files staged under puzzles/.
  for (const staged of stagedPuzzleFiles) {
    if (!indexPaths.has(staged)) continue;
    const gt = gameTypeFromFilePath(staged);
    if (!gt || staged !== `puzzles/${gt}.json`) {
      errors.push({
        file: staged,
        gameType: null,
        index: null,
        title: null,
        path: "",
        code: "unknown_game_file",
        message: `staged file '${staged}' must be puzzles/<game>.json (${ALL_GAME_TYPES.join(", ")})`,
      });
    }
  }

  const allEntriesForDedupe: DedupeEntry[] = [];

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
    totalCorpusPuzzles += parsed.entries.length;
    if (runVerifier) {
      verifiedPuzzles += parsed.entries.length;
    }
    for (const item of parsed.entries) {
      allEntriesForDedupe.push({
        id: item.puzzle.id,
        dedupeKey: item.dedupeKey,
        file: fileLabel,
        gameType,
        index: item.sourceIndex,
        title: item.puzzle.title,
      });
    }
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
    : validateFilesOnDisk(resolvePuzzlesDir(), files.length > 0 ? files : null, cwd);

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
