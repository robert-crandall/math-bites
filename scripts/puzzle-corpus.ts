import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import {
  ALL_GAME_TYPES,
  dedupePayload,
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

export interface ParsedPuzzleEntry {
  sourceIndex: number;
  dedupeKey: string;
  puzzle: LoadedPuzzle;
}

export interface ParsedGameCorpus {
  gameType: GameType;
  file: string;
  entries: ParsedPuzzleEntry[];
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
  return createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 16);
}

export function computeDedupeKey(
  gameType: GameType,
  puzzleData: unknown,
  solutionData: unknown,
): string {
  const payload = dedupePayload(gameType, puzzleData, solutionData);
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
  } else if (typeof raw.title === "string" && [...raw.title].length > 120) {
    errors.push(verifyError("/title", "title_too_long", "title must be at most 120 characters"));
  }
  if (
    raw.authorNote !== undefined &&
    raw.authorNote !== null &&
    typeof raw.authorNote !== "string"
  ) {
    errors.push(
      verifyError("/authorNote", "invalid_author_note", "authorNote must be a string or null"),
    );
  } else if (typeof raw.authorNote === "string" && [...raw.authorNote].length > 500) {
    errors.push(
      verifyError(
        "/authorNote",
        "author_note_too_long",
        "authorNote must be at most 500 characters",
      ),
    );
  }
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags) || raw.tags.some((t) => typeof t !== "string")) {
      errors.push(verifyError("/tags", "invalid_tags", "tags must be an array of strings"));
    } else {
      if (raw.tags.length > 12) {
        errors.push(
          verifyError("/tags", "too_many_tags", "at most 12 tags are allowed per puzzle"),
        );
      }
      for (let i = 0; i < raw.tags.length; i += 1) {
        const trimmed = (raw.tags[i] as string).trim();
        if (trimmed.length === 0 || [...trimmed].length > 40) {
          errors.push(
            verifyError(`/tags/${i}`, "invalid_tag", "each tag must be 1..=40 characters"),
          );
        }
      }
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
      title: typeof raw.title === "string" ? raw.title.trim() || null : null,
      authorNote: typeof raw.authorNote === "string" ? raw.authorNote.trim() || null : null,
      tags: Array.isArray(raw.tags) ? (raw.tags as string[]).map((t) => t.trim()) : [],
      puzzleData: raw.puzzleData,
      solutionData: raw.solutionData,
    },
    errors: [],
  };
}

/**
 * Parse a game JSON file and attach deterministic 16-char SHA-256 IDs + deduplication keys.
 * Pass `runVerifier: true` (used by `validate-puzzles.ts`) to run full mathematical & uniqueness verification.
 */
export function parseGameJson(
  gameType: GameType,
  fileLabel: string,
  jsonText: string,
  options: { runVerifier: boolean },
): ParsedGameCorpus {
  const errors: CorpusError[] = [];
  const entries: ParsedPuzzleEntry[] = [];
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
    return { gameType, file: fileLabel, entries, puzzles, errors };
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
    return { gameType, file: fileLabel, entries, puzzles, errors };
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
    let dedupeKey: string;
    try {
      id = computeFingerprintId(gameType, entry.puzzleData, entry.solutionData);
      dedupeKey = computeDedupeKey(gameType, entry.puzzleData, entry.solutionData);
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

    const puzzle: LoadedPuzzle = {
      id,
      gameType,
      difficulty: entry.difficulty,
      title: entry.title ?? null,
      authorNote: entry.authorNote ?? null,
      tags: entry.tags ?? [],
      puzzleData: entry.puzzleData,
      solutionData: entry.solutionData,
    };
    entries.push({ sourceIndex: idx, dedupeKey, puzzle });
    puzzles.push(puzzle);
  }

  return { gameType, file: fileLabel, entries, puzzles, errors };
}

/**
 * Load one game JSON file for the Vite bundle with precomputed IDs.
 * Mathematical verification is enforced separately by `bun run validate` and CI.
 */
export function loadGameFile(puzzlesDir: string, gameType: GameType): LoadedPuzzle[] {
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
    const items = loadGameFile(puzzlesDir, gameType);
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
