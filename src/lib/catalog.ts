import { PUZZLE_INDEX } from "virtual:puzzle-index";
import type { CatalogEntry, GameType, LoadedPuzzle } from "../puzzles";

const loadedByGame = new Map<GameType, Map<string, LoadedPuzzle>>();
const inFlightByGame = new Map<GameType, Promise<Map<string, LoadedPuzzle>>>();

export function getCatalogIndex(): readonly CatalogEntry[] {
  return PUZZLE_INDEX;
}

export function getCatalogEntry(id: string): CatalogEntry | undefined {
  return PUZZLE_INDEX.find((entry) => entry.id === id);
}

async function importGameChunk(gameType: GameType): Promise<LoadedPuzzle[]> {
  switch (gameType) {
    case "nerdle":
      return (await import("virtual:puzzles/nerdle")).PUZZLES;
    case "crossmath":
      return (await import("virtual:puzzles/crossmath")).PUZZLES;
    case "no_touch":
      return (await import("virtual:puzzles/no_touch")).PUZZLES;
    case "equation_search":
      return (await import("virtual:puzzles/equation_search")).PUZZLES;
    case "kenken":
      return (await import("virtual:puzzles/kenken")).PUZZLES;
    case "mini_sudoku":
      return (await import("virtual:puzzles/mini_sudoku")).PUZZLES;
    case "digits":
      return (await import("virtual:puzzles/digits")).PUZZLES;
    case "make_1":
      return (await import("virtual:puzzles/make_1")).PUZZLES;
  }
}

export async function loadGamePuzzles(gameType: GameType): Promise<Map<string, LoadedPuzzle>> {
  const cached = loadedByGame.get(gameType);
  if (cached) return cached;

  const existing = inFlightByGame.get(gameType);
  if (existing) return existing;

  const promise = importGameChunk(gameType)
    .then((list) => {
      const map = new Map<string, LoadedPuzzle>();
      for (const puzzle of list) {
        map.set(puzzle.id, puzzle);
      }
      loadedByGame.set(gameType, map);
      return map;
    })
    .finally(() => {
      inFlightByGame.delete(gameType);
    });

  inFlightByGame.set(gameType, promise);
  return promise;
}

export async function loadPuzzleById(id: string): Promise<LoadedPuzzle | null> {
  const entry = getCatalogEntry(id);
  if (!entry) return null;
  const map = await loadGamePuzzles(entry.gameType);
  return map.get(id) ?? null;
}
