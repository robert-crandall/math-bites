import { describe, expect, it } from "vitest";
import type { CatalogEntry, LoadedPuzzle } from "../puzzles";
import { PlayError } from "../puzzles";
import {
  computeStreakStats,
  createProgressStore,
  PROGRESS_KEY_PREFIX,
  stepCalendarDate,
  type StorageLike,
} from "./storage";

function makeFakeStorage(failWrites = false): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (failWrites) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

const SUDOKU_PUZZLE: LoadedPuzzle = {
  id: "fp-sudoku-1",
  gameType: "mini_sudoku",
  difficulty: "easy",
  title: "Pocket 4x4",
  authorNote: null,
  tags: [],
  puzzleData: {
    size: 4,
    givens: [
      [1, null, null, 4],
      [null, 4, 1, null],
      [null, 1, null, 3],
      [4, null, 2, null],
    ],
  },
  solutionData: {
    grid: [
      [1, 2, 3, 4],
      [3, 4, 1, 2],
      [2, 1, 4, 3],
      [4, 3, 2, 1],
    ],
  },
};

const NERDLE_PUZZLE: LoadedPuzzle = {
  id: "fp-nerdle-1",
  gameType: "nerdle",
  difficulty: "medium",
  title: "Warmup Sum",
  authorNote: null,
  tags: [],
  puzzleData: { length: 6, maxGuesses: 6 },
  solutionData: { equation: "9+8=17" },
};

describe("LocalProgressStore", () => {
  it("stores per-puzzle keys independently so unrelated puzzles never clobber each other", () => {
    const backing = makeFakeStorage();
    const tabA = createProgressStore(backing);
    const tabB = createProgressStore(backing);

    tabA.applyAction(
      SUDOKU_PUZZLE,
      {
        action: "save_state",
        stateData: {
          grid: [
            [1, 2, null, 4],
            [null, 4, 1, null],
            [null, 1, null, 3],
            [4, null, 2, null],
          ],
        },
      },
      "2026-03-08",
    );
    tabB.applyAction(
      NERDLE_PUZZLE,
      { action: "submit_guess", guess: "9+8=17", guessIndex: 0 },
      "2026-03-08",
    );

    expect(backing.data.has(`${PROGRESS_KEY_PREFIX}${SUDOKU_PUZZLE.id}`)).toBe(true);
    expect(backing.data.has(`${PROGRESS_KEY_PREFIX}${NERDLE_PUZZLE.id}`)).toBe(true);
    expect(tabA.readRecord(NERDLE_PUZZLE.id)?.status).toBe("solved");
    expect(tabB.readRecord(SUDOKU_PUZZLE.id)?.status).toBe("in_progress");
  });

  it("does not mark a puzzle started on open, hides solution until terminal, and rejects post-terminal edits", () => {
    const backing = makeFakeStorage();
    const store = createProgressStore(backing);

    const opened = store.buildSession(NERDLE_PUZZLE);
    expect(opened.progress.hasStarted).toBe(false);
    expect(opened.solution).toBeNull();
    expect(backing.data.size).toBe(0);

    const { session: solved } = store.applyAction(
      NERDLE_PUZZLE,
      { action: "submit_guess", guess: "9+8=17", guessIndex: 0 },
      "2026-03-08",
    );
    expect(solved.progress.status).toBe("solved");
    expect(solved.solution).toEqual({ equation: "9+8=17" });

    expect(() =>
      store.applyAction(NERDLE_PUZZLE, { action: "give_up" }, "2026-03-08"),
    ).toThrow(PlayError);
  });

  it("computes DST-safe calendar streaks, anchors to yesterday, and retains removed-puzzle solves", () => {
    const backing = makeFakeStorage();
    const store = createProgressStore(backing);

    // Step across US spring-forward DST boundary (2026-03-08) and leap year (2024-02-29)
    expect(stepCalendarDate("2026-03-08", 1)).toBe("2026-03-09");
    expect(stepCalendarDate("2026-03-09", -1)).toBe("2026-03-08");
    expect(stepCalendarDate("2024-02-28", 1)).toBe("2024-02-29");
    expect(stepCalendarDate("2024-03-01", -1)).toBe("2024-02-29");

    // Seed solved records for puzzles that are NOT in the current catalog
    for (const [id, date] of [
      ["removed-1", "2026-03-06"],
      ["removed-2", "2026-03-07"],
      ["removed-3", "2026-03-08"],
    ]) {
      backing.setItem(
        `${PROGRESS_KEY_PREFIX}${id}`,
        JSON.stringify({
          v: 1,
          rev: 1,
          status: "solved",
          stateData: {},
          hintsUsed: 0,
          checksUsed: 0,
          solvedOn: date,
          completedAt: `${date}T12:00:00Z`,
          updatedAt: `${date}T12:00:00Z`,
        }),
      );
    }

    const statsYesterday = computeStreakStats(store.readAllRecords(), "2026-03-09");
    expect(statsYesterday).toEqual({
      currentStreak: 3,
      bestStreak: 3,
      solvedToday: 0,
      totalSolved: 3,
    });

    // Missing two days resets currentStreak while preserving bestStreak
    const statsBroken = computeStreakStats(store.readAllRecords(), "2026-03-10");
    expect(statsBroken.currentStreak).toBe(0);
    expect(statsBroken.bestStreak).toBe(3);

    // Overview retains historical streak even when catalog doesn't contain removed-* IDs
    const ov = store.getOverview([SUDOKU_PUZZLE], "2026-03-08");
    expect(ov.stats.currentStreak).toBe(3);
    expect(ov.stats.totalSolved).toBe(3);
    expect(ov.resumePuzzle).toBeNull();
  });

  it("enforces next-puzzle priority: unseen > in_progress, medium > hard > easy, different game than excludeId", () => {
    const backing = makeFakeStorage();
    const store = createProgressStore(backing);
    const catalog: CatalogEntry[] = [
      { id: "e-nerdle", gameType: "nerdle", difficulty: "easy", title: "Easy N" },
      { id: "m-nerdle", gameType: "nerdle", difficulty: "medium", title: "Med N" },
      { id: "m-sudoku", gameType: "mini_sudoku", difficulty: "medium", title: "Med S" },
      { id: "h-kenken", gameType: "kenken", difficulty: "hard", title: "Hard K" },
    ];

    // Unfiltered with excludeId from nerdle prefers medium from another game (m-sudoku)
    expect(
      store.pickNextPuzzleId(catalog, {
        excludeId: "e-nerdle",
        rng: () => 0,
      }),
    ).toBe("m-sudoku");

    // Mark m-sudoku as in_progress -> unseen m-nerdle beats in_progress m-sudoku
    backing.setItem(
      `${PROGRESS_KEY_PREFIX}m-sudoku`,
      JSON.stringify({
        v: 1,
        rev: 1,
        status: "in_progress",
        stateData: {},
        hintsUsed: 0,
        checksUsed: 0,
        solvedOn: null,
        completedAt: null,
        updatedAt: "2026-03-08T10:00:00Z",
      }),
    );
    expect(
      store.pickNextPuzzleId(catalog, {
        excludeId: "e-nerdle",
        rng: () => 0,
      }),
    ).toBe("m-nerdle");

    // Mark m-nerdle solved -> unseen hard (h-kenken) beats unseen easy (e-nerdle)
    backing.setItem(
      `${PROGRESS_KEY_PREFIX}m-nerdle`,
      JSON.stringify({
        v: 1,
        rev: 1,
        status: "solved",
        stateData: {},
        hintsUsed: 0,
        checksUsed: 0,
        solvedOn: "2026-03-08",
        completedAt: "2026-03-08T11:00:00Z",
        updatedAt: "2026-03-08T11:00:00Z",
      }),
    );
    expect(store.pickNextPuzzleId(catalog, { rng: () => 0 })).toBe("h-kenken");
  });

  it("recovers from corrupt draft state without crashing and guards stale reset undo", () => {
    const backing = makeFakeStorage();
    const store = createProgressStore(backing);

    // Hand-corrupted empty stateData on a Sudoku record falls back cleanly to initialState
    backing.setItem(
      `${PROGRESS_KEY_PREFIX}${SUDOKU_PUZZLE.id}`,
      JSON.stringify({
        v: 1,
        rev: 2,
        status: "in_progress",
        stateData: {},
        hintsUsed: 0,
        checksUsed: 0,
        solvedOn: null,
        completedAt: null,
        updatedAt: "2026-03-08T10:00:00Z",
      }),
    );
    const session = store.buildSession(SUDOKU_PUZZLE);
    expect((session.progress.stateData as { grid: unknown[][] }).grid).toHaveLength(4);

    // Reset + newer move -> stale undo must fail with PlayError conflict instead of clobbering
    const { rev: resetRev, session: afterReset } = store.applyAction(
      SUDOKU_PUZZLE,
      { action: "reset" },
      "2026-03-08",
    );
    store.applyAction(
      SUDOKU_PUZZLE,
      {
        action: "save_state",
        stateData: {
          grid: [
            [1, 2, null, 4],
            [null, 4, 1, null],
            [null, 1, null, 3],
            [4, null, 2, null],
          ],
        },
      },
      "2026-03-08",
    );

    expect(() =>
      store.undoReset(SUDOKU_PUZZLE, afterReset.previousStateData, resetRev, "2026-03-08"),
    ).toThrow(PlayError);
  });

  it("falls back to memory-only mode on QuotaExceededError while preserving previously saved progress, and rejects stale expectedRev", () => {
    let failWrites = false;
    const data = new Map<string, string>();
    const flakyStorage: StorageLike = {
      get length() {
        return data.size;
      },
      key(index: number) {
        return Array.from(data.keys())[index] ?? null;
      },
      getItem(key: string) {
        return data.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (failWrites) throw new Error("QuotaExceededError");
        data.set(key, value);
      },
      removeItem(key: string) {
        data.delete(key);
      },
    };
    const store = createProgressStore(flakyStorage);

    // First save succeeds to backing storage.
    store.applyAction(
      NERDLE_PUZZLE,
      { action: "submit_guess", guess: "9+8=17", guessIndex: 0 },
      "2026-03-08",
    );
    expect(store.isMemoryOnly()).toBe(false);

    // Later QuotaExceededError switches to memory-only WITHOUT losing NERDLE_PUZZLE's saved solve.
    failWrites = true;
    const { rev } = store.applyAction(
      SUDOKU_PUZZLE,
      {
        action: "save_state",
        stateData: {
          grid: [
            [1, 2, null, 4],
            [null, 4, 1, null],
            [null, 1, null, 3],
            [4, null, 2, null],
          ],
        },
      },
      "2026-03-08",
    );
    expect(store.isMemoryOnly()).toBe(true);
    expect(store.readRecord(NERDLE_PUZZLE.id)?.status).toBe("solved");
    expect(store.readRecord(SUDOKU_PUZZLE.id)?.rev).toBe(rev);

    // Passing a stale expectedRev fails with PlayError conflict.
    expect(() =>
      store.applyAction(
        SUDOKU_PUZZLE,
        { action: "hint" },
        "2026-03-08",
        rev - 1,
      ),
    ).toThrow(PlayError);
  });

  it("keeps banked Digits close solves open to chase exact, locks on exact or reveal, and stays locked on corrupt solved state", () => {
    const backing = makeFakeStorage();
    const store = createProgressStore(backing);
    const digitsPuzzle: LoadedPuzzle = {
      id: "digits-bank-1",
      gameType: "digits",
      difficulty: "easy",
      title: "Clean Hundred",
      authorNote: null,
      tags: [],
      puzzleData: { numbers: [2, 4, 5, 8, 12, 20], target: 104 },
      solutionData: {
        steps: [
          { left: 5, op: "*", right: 2 },
          { left: 6, op: "+", right: 1 },
        ],
      },
    };
    const catalog: CatalogEntry[] = [
      { id: digitsPuzzle.id, gameType: "digits", difficulty: "easy", title: "Clean Hundred" },
      { id: "digits-next", gameType: "digits", difficulty: "easy", title: "Next" },
    ];

    // Step 1: 20 * 5 = 100 (4 under -> 2 stars), then bank it
    store.applyAction(
      digitsPuzzle,
      { action: "save_state", stateData: { steps: [{ left: 5, op: "*", right: 2 }] } },
      "2026-03-08",
    );
    const { session: bankedSession } = store.applyAction(
      digitsPuzzle,
      { action: "submit_close" },
      "2026-03-08",
    );
    expect(bankedSession.progress.status).toBe("solved");
    expect(bankedSession.solution).toBeNull(); // still chasing exact; solution not leaked

    // Counts as solved in overview & skipped by pickNextPuzzleId
    const overview = store.getOverview(catalog, "2026-03-08");
    expect(overview.stats.totalSolved).toBe(1);
    expect(overview.stats.solvedToday).toBe(1);
    expect(overview.resumePuzzle).toBeNull();
    expect(store.pickNextPuzzleId(catalog, { gameType: "digits", rng: () => 0 })).toBe("digits-next");

    // Reset + UndoReset work while banked and preserve bankedValue
    const { rev: resetRev, session: afterReset } = store.applyAction(
      digitsPuzzle,
      { action: "reset" },
      "2026-03-08",
    );
    expect(afterReset.progress.stateData).toEqual({ steps: [], bankedValue: 100 });
    const restored = store.undoReset(
      digitsPuzzle,
      afterReset.previousStateData,
      resetRev,
      "2026-03-08",
    );
    expect(restored.progress.stateData).toEqual({
      steps: [{ left: 5, op: "*", right: 2 }],
      bankedValue: 100,
    });

    // Reaching exact locks the puzzle and exposes solution while preserving original solvedOn
    const { session: exactSession } = store.applyAction(
      digitsPuzzle,
      {
        action: "save_state",
        stateData: {
          steps: [
            { left: 5, op: "*", right: 2 },
            { left: 6, op: "+", right: 1 },
          ],
        },
      },
      "2026-03-09",
    );
    expect(exactSession.progress.solvedOn).toBe("2026-03-08");
    expect(exactSession.solution).toEqual(digitsPuzzle.solutionData);
    expect(() =>
      store.applyAction(digitsPuzzle, { action: "reset" }, "2026-03-09"),
    ).toThrow(PlayError);

    // Corrupt solved Digits state stays locked rather than silently reopening
    backing.setItem(
      `${PROGRESS_KEY_PREFIX}${digitsPuzzle.id}`,
      JSON.stringify({
        v: 1,
        rev: 9,
        status: "solved",
        stateData: { steps: [], bankedValue: 999999 },
        hintsUsed: 0,
        checksUsed: 0,
        solvedOn: "2026-03-08",
        completedAt: "2026-03-08T12:00:00Z",
        updatedAt: "2026-03-08T12:00:00Z",
      }),
    );
    expect(store.buildSession(digitsPuzzle).solution).toEqual(digitsPuzzle.solutionData);
    expect(() =>
      store.applyAction(digitsPuzzle, { action: "reset" }, "2026-03-09"),
    ).toThrow(PlayError);
  });
});
