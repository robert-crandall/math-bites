import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import {
  ALL_GAME_TYPES,
  fingerprintPayload,
  hasOnlyKeys,
  isDifficulty,
  isGameType,
  isPlainObject,
  verifyError,
  verifyPuzzle,
  type CatalogEntry,
  type Difficulty,
  type GameType,
  type LoadedPuzzle,
  type PuzzleFileEntry,
  type VerifyError,
} from "../src/puzzles/index.ts";

export interface CorpusError {
  file: string;
  gameType: GameType | null;
  index: number | null;
  title: string | null;
  path: string;
  code: string;
  message: string;
}

export interface ParsedGameCorpus {
  gameType: GameType;
  file: string;
  puzzles: LoadedPuzzle[];
  errors: CorpusError[];
}

export function resolvePuzzlesDir(fromDir: string = import.meta.dirname): string {
  return resolve(fromDir, "../puzzles");
}

export function gameTypeFromFilePath(filePath: string): GameType | null {
  const name = basename(filePath);
  if (!name.endsWith(".json")) return null;
  const stem = name.slice(0, -5);
  return isGameType(stem) ? stem : null;
}

export function computeFingerprintId(
  gameType: GameType,
  puzzleData: unknown,
  solutionData: unknown,
): string {
  const payload = fingerprintPayload(gameType, puzzleData, solutionData);
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

function validateMetadata(raw: unknown): {
  entry: PuzzleFileEntry | null;
  errors: VerifyError[];
} {
  const errors: VerifyError[] = [];
  if (!isPlainObject(raw)) {
    return {
      entry: null,
      errors: [verifyError("", "invalid_entry", "puzzle entry must be a JSON object")],
    };
  }
  const unknown = hasOnlyKeys(raw, [
    "difficulty",
    "title",
    "authorNote",
    "tags",
    "puzzleData",
    "solutionData",
  ]);
  if (unknown !== null) {
    errors.push(
      verifyError(`/${unknown}`, "unknown_field", `unexpected field '${unknown}' in puzzle entry`),
    );
  }
  if (!isDifficulty(raw.difficulty)) {
    errors.push(
      verifyError(
        "/difficulty",
        "invalid_difficulty",
        `difficulty must be 'easy', 'medium', or 'hard', got ${JSON.stringify(raw.difficulty)}`,
      ),
    );
  }
  if (raw.title !== undefined && raw.title !== null && typeof raw.title !== "string") {
    errors.push(verifyError("/title", "invalid_title", "title must be a string or null"));
  }
  if (
    raw.authorNote !== undefined &&
    raw.authorNote !== null &&
    typeof raw.authorNote !== "string"
  ) {
    errors.push(
      verifyError("/authorNote", "invalid_author_note", "authorNote must be a string or null"),
    );
  }
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags) || raw.tags.some((t) => typeof t !== "string")) {
      errors.push(verifyError("/tags", "invalid_tags", "tags must be an array of strings"));
    }
  }
  if (!("puzzleData" in raw)) {
    errors.push(verifyError("/puzzleData", "missing_field", "puzzleData is required"));
  }
  if (!("solutionData" in raw)) {
    errors.push(verifyError("/solutionData", "missing_field", "solutionData is required"));
  }
  if (errors.length > 0) {
    return { entry: null, errors };
  }
  return {
    entry: {
      difficulty: raw.difficulty as Difficulty,
      title: (raw.title as string | null | undefined) ?? null,
      authorNote: (raw.authorNote as string | null | undefined) ?? null,
      tags: (raw.tags as string[] | undefined) ?? [],
      puzzleData: raw.puzzleData,
      solutionData: raw.solutionData,
    },
    errors: [],
  };
}

/**
 * Parse, verify (optionally skipping expensive solvers for unchanged files during staged duplicate checks),
 * and attach deterministic SHA-256 fingerprint IDs to one game JSON blob.
 */
export function parseGameJson(
  gameType: GameType,
  fileLabel: string,
  jsonText: string,
  options: { runVerifier: boolean },
): ParsedGameCorpus {
  const errors: CorpusError[] = [];
  const puzzles: LoadedPuzzle[] = [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    errors.push({
      file: fileLabel,
      gameType,
      index: null,
      title: null,
      path: "",
      code: "invalid_json",
      message: `invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    });
    return { gameType, file: fileLabel, puzzles, errors };
  }

  if (!Array.isArray(parsed)) {
    errors.push({
      file: fileLabel,
      gameType,
      index: null,
      title: null,
      path: "",
      code: "invalid_root",
      message: "puzzle file root must be a JSON array",
    });
    return { gameType, file: fileLabel, puzzles, errors };
  }

  for (let idx = 0; idx < parsed.length; idx += 1) {
    const rawItem = parsed[idx];
    const titleHint =
      isPlainObject(rawItem) && typeof rawItem.title === "string" ? rawItem.title : null;
    const meta = validateMetadata(rawItem);
    if (!meta.entry) {
      for (const e of meta.errors) {
        errors.push({
          file: fileLabel,
          gameType,
          index: idx,
          title: titleHint,
          path: e.path,
          code: e.code,
          message: e.message,
        });
      }
      continue;
    }

    const entry = meta.entry;
    if (options.runVerifier) {
      const vErrors = verifyPuzzle(gameType, entry.difficulty, entry.puzzleData, entry.solutionData);
      if (vErrors.length > 0) {
        for (const e of vErrors) {
          errors.push({
            file: fileLabel,
            gameType,
            index: idx,
            title: entry.title ?? null,
            path: e.path,
            code: e.code,
            message: e.message,
          });
        }
        continue;
      }
    }

    let id: string;
    try {
      id = computeFingerprintId(gameType, entry.puzzleData, entry.solutionData);
    } catch (err) {
      errors.push({
        file: fileLabel,
        gameType,
        index: idx,
        title: entry.title ?? null,
        path: "",
        code: "fingerprint_error",
        message: `failed to fingerprint puzzle: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    puzzles.push({
      id,
      gameType,
      difficulty: entry.difficulty,
      title: entry.title ?? null,
      authorNote: entry.authorNote ?? null,
      tags: entry.tags ?? [],
      puzzleData: entry.puzzleData,
      solutionData: entry.solutionData,
    });
  }

  return { gameType, file: fileLabel, puzzles, errors };
}

export function loadVerifiedGameFile(
  puzzlesDir: string,
  gameType: GameType,
): LoadedPuzzle[] {
  const filePath = resolve(puzzlesDir, `${gameType}.json`);
  const jsonText = readFileSync(filePath, "utf8");
  const parsed = parseGameJson(gameType, `puzzles/${gameType}.json`, jsonText, {
    runVerifier: false,
  });
  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    throw new Error(
      `Failed to load ${first.file}${first.index !== null ? `[${first.index}]` : ""}: ${first.message}`,
    );
  }
  return parsed.puzzles;
}

export function loadCatalogIndex(puzzlesDir: string): CatalogEntry[] {
  const catalog: CatalogEntry[] = [];
  for (const gameType of ALL_GAME_TYPES) {
    const items = loadVerifiedGameFile(puzzlesDir, gameType);
    for (const p of items) {
      catalog.push({
        id: p.id,
        gameType: p.gameType,
        difficulty: p.difficulty,
        title: p.title,
      });
    }
  }
  return catalog;
}
