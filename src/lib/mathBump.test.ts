import { describe, expect, it } from "vitest";
import {
  canReachAnyUnlockedMathBumpSquare,
  clearMemoryMathBumpFallback,
  countMathBumpTokensOnBoard,
  createNewMathBumpGame,
  findMathBumpExpression,
  getMathBumpOutcome,
  getMathBumpTokensRemaining,
  getReachableMathBumpTargets,
  hasMathBumpProgress,
  hasResumableMathBump,
  loadMathBumpSnapshot,
  loadMathBumpState,
  MATH_BUMP_STORAGE_KEY,
  mathBumpModeMeta,
  parseMathBumpState,
  passMathBumpTurn,
  playMathBumpSquare,
  rollMathBumpDice,
  saveMathBumpState,
  saveMathBumpStateChecked,
  type MathBumpCell,
  type MathBumpState,
} from "./mathBump";
import type { StorageLike } from "./storage";

function seqRng(values: number[]): () => number {
  let idx = 0;
  return () => {
    const v = values[idx % values.length];
    idx += 1;
    return v;
  };
}

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (idx) => Array.from(map.keys())[idx] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe("Math Bump engine", () => {
  it("matches valid dice combinations per mode and rejects disallowed ops", () => {
    // Junior: + only on 2-12
    expect(findMathBumpExpression([4, 2], 6, "junior")).toBe("4 + 2");
    expect(findMathBumpExpression([4, 2], 2, "junior")).toBeNull();
    expect(findMathBumpExpression([4, 2], 8, "junior")).toBeNull();
    expect(findMathBumpExpression([2, 1], 1, "junior")).toBeNull();
    expect(getReachableMathBumpTargets([4, 2], "junior")).toEqual([6]);

    // Classic: + or − on 1-12 (larger minus smaller, never 0; no × or ÷)
    expect(findMathBumpExpression([2, 5], 7, "classic")).toBe("2 + 5");
    expect(findMathBumpExpression([2, 5], 3, "classic")).toBe("5 − 2");
    expect(findMathBumpExpression([5, 2], 3, "classic")).toBe("5 − 2");
    expect(findMathBumpExpression([3, 3], 6, "classic")).toBe("3 + 3");
    expect(findMathBumpExpression([3, 4], 12, "classic")).toBeNull();
    expect(findMathBumpExpression([6, 6], 1, "classic")).toBeNull();
    expect(findMathBumpExpression([2, 6], 3, "classic")).toBeNull();
    expect(getReachableMathBumpTargets([2, 5], "classic")).toEqual([3, 7]);
    expect(getReachableMathBumpTargets([3, 3], "classic")).toEqual([6]);

    // Wild: +, −, ×, or ÷ (exact whole-number division) on 1-12
    expect(findMathBumpExpression([3, 4], 12, "wild")).toBe("3 × 4");
    expect(findMathBumpExpression([3, 4], 7, "wild")).toBe("3 + 4");
    expect(findMathBumpExpression([3, 4], 1, "wild")).toBe("4 − 3");
    expect(findMathBumpExpression([1, 5], 5, "wild")).toBe("1 × 5");
    expect(findMathBumpExpression([4, 4], 1, "wild")).toBe("4 ÷ 4");
    expect(findMathBumpExpression([5, 5], 1, "wild")).toBe("5 ÷ 5");
    expect(findMathBumpExpression([6, 6], 1, "wild")).toBe("6 ÷ 6");
    expect(findMathBumpExpression([2, 6], 3, "wild")).toBe("6 ÷ 2");
    expect(findMathBumpExpression([6, 2], 3, "wild")).toBe("6 ÷ 2");
    expect(findMathBumpExpression([3, 6], 2, "wild")).toBe("6 ÷ 3");
    expect(findMathBumpExpression([6, 3], 2, "wild")).toBe("6 ÷ 3");
    // Non-exact division is rejected
    expect(findMathBumpExpression([5, 2], 2, "wild")).toBeNull();
    expect(getReachableMathBumpTargets([3, 4], "wild")).toEqual([1, 7, 12]);
    // 4 * 5 = 20 is off the 1-12 board and 5 / 4 is not exact
    expect(getReachableMathBumpTargets([4, 5], "wild")).toEqual([1, 9]);
    // High doubles gain 1 via division alongside their sum
    expect(getReachableMathBumpTargets([4, 4], "wild")).toEqual([1, 8]);
    expect(getReachableMathBumpTargets([5, 5], "wild")).toEqual([1, 10]);
    expect(getReachableMathBumpTargets([6, 6], "wild")).toEqual([1, 12]);
    expect(getReachableMathBumpTargets([2, 6], "wild")).toEqual([3, 4, 8, 12]);
    expect(getReachableMathBumpTargets([3, 6], "wild")).toEqual([2, 3, 9]);

    // findMathBumpExpression and getReachableMathBumpTargets stay in sync for all dice & modes
    for (const mode of ["junior", "classic", "wild"] as const) {
      const squares = mathBumpModeMeta(mode).squares;
      for (let d1 = 1; d1 <= 6; d1 += 1) {
        for (let d2 = 1; d2 <= 6; d2 += 1) {
          const dice: [number, number] = [d1, d2];
          const fromExpr = squares.filter((t) => findMathBumpExpression(dice, t, mode) !== null);
          expect(getReachableMathBumpTargets(dice, mode)).toEqual(fromExpr);
        }
      }
    }
  });

  it("places, bumps opponent singles back to supply, and locks own singles", () => {
    const start: MathBumpState = {
      ...createNewMathBumpGame(seqRng([0.5, 0.2]), "classic"), // dice [4, 2]
      dice: [4, 2],
    };
    expect(getMathBumpTokensRemaining(start, "P1")).toBe(8);
    expect(getMathBumpTokensRemaining(start, "P2")).toBe(8);

    // P1 places on 6 (index 5) using 4 + 2; next roll for P2 is [5, 1]
    const r1 = playMathBumpSquare(start, 5, seqRng([0.7, 0.0]));
    expect(r1.feedback.kind).toBe("placed");
    expect(r1.state.board[5]).toEqual({ owner: "P1", count: 1 });
    expect(r1.state.currentPlayer).toBe("P2");
    expect(r1.state.lastSquareIndex).toBe(5);
    expect(getMathBumpTokensRemaining(r1.state, "P1")).toBe(7);
    expect(getMathBumpTokensRemaining(r1.state, "P2")).toBe(8);

    // P2 bumps P1 off 6 using 5 + 1; next roll for P1 is [3, 3]
    const r2 = playMathBumpSquare(r1.state, 5, seqRng([0.4, 0.4]));
    expect(r2.feedback.kind).toBe("bumped");
    expect(r2.state.board[5]).toEqual({ owner: "P2", count: 1 });
    expect(r2.state.currentPlayer).toBe("P1");
    expect(getMathBumpTokensRemaining(r2.state, "P1")).toBe(8); // bumped token returned!
    expect(getMathBumpTokensRemaining(r2.state, "P2")).toBe(7);

    // P1 passes so P2 gets [3, 3] and locks 6 (3 + 3 = 6)
    const p1Pass = passMathBumpTurn(r2.state);
    expect(p1Pass.state.currentPlayer).toBe("P2");
    expect(p1Pass.state.dice).toEqual([3, 3]);
    expect(p1Pass.state.passedOnce).toBe(true);

    const r3 = playMathBumpSquare(p1Pass.state, 5, seqRng([0.5, 0.2]));
    expect(r3.feedback.kind).toBe("locked");
    expect(r3.state.board[5]).toEqual({ owner: "P2", count: 2 });
    expect(r3.state.passedOnce).toBe(false);
    expect(getMathBumpTokensRemaining(r3.state, "P2")).toBe(6);

    // P1 tries to play on locked square 6 with [4, 2] -> rejected cleanly without consuming turn
    const lockedAttempt = playMathBumpSquare(r3.state, 5);
    expect(lockedAttempt.feedback.kind).toBe("error");
    expect(lockedAttempt.feedback.message).toContain("locked");
    expect(lockedAttempt.state).toBe(r3.state);
  });

  it("wins immediately when a player places their final token via empty, bump, or lock", () => {
    const baseBoard = (): MathBumpCell[] => [
      { owner: "P1", count: 2 }, // 2
      { owner: "P1", count: 2 }, // 3
      { owner: "P1", count: 1 }, // 4 (5 tokens placed so far in Junior, limit = 6)
      { owner: "P2", count: 1 }, // 5
      null, // 6
      null,
      null,
      null,
      null,
      null,
      null,
    ];

    // Win via placing on empty square 6 (index 4)
    const emptyWinState: MathBumpState = {
      v: 1,
      mode: "junior",
      board: baseBoard(),
      currentPlayer: "P1",
      dice: [4, 2],
      lastMove: "prev",
      lastSquareIndex: 2,
      passedOnce: false,
    };
    const emptyWin = playMathBumpSquare(emptyWinState, 4);
    expect(emptyWin.feedback.kind).toBe("placed");
    expect(getMathBumpOutcome(emptyWin.state)).toEqual({ winner: "P1", isOver: true });
    expect(getMathBumpTokensRemaining(emptyWin.state, "P1")).toBe(0);
    expect(emptyWin.state.currentPlayer).toBe("P1");
    expect(emptyWin.state.dice).toEqual([4, 2]);

    // Further moves or passes after win are rejected
    expect(playMathBumpSquare(emptyWin.state, 5).feedback.kind).toBe("error");
    expect(passMathBumpTurn(emptyWin.state).state).toBe(emptyWin.state);

    // Win via bumping opponent on square 5 (index 3)
    const bumpWinState: MathBumpState = {
      ...emptyWinState,
      dice: [3, 2],
    };
    const bumpWin = playMathBumpSquare(bumpWinState, 3);
    expect(bumpWin.feedback.kind).toBe("bumped");
    expect(getMathBumpOutcome(bumpWin.state)).toEqual({ winner: "P1", isOver: true });
    expect(getMathBumpTokensRemaining(bumpWin.state, "P2")).toBe(6);

    // Win via locking own single on square 4 (index 2)
    const lockWinState: MathBumpState = {
      ...emptyWinState,
      dice: [2, 2],
    };
    const lockWin = playMathBumpSquare(lockWinState, 2);
    expect(lockWin.feedback.kind).toBe("locked");
    expect(lockWin.state.board[2]).toEqual({ owner: "P1", count: 2 });
    expect(getMathBumpOutcome(lockWin.state)).toEqual({ winner: "P1", isOver: true });
  });

  it("guarantees a reachable unlocked square in Junior and Classic even when only one edge square is unlocked", () => {
    // Classic: lock every square except 1 (index 0)
    const onlyOneUnlocked: MathBumpCell[] = Array.from({ length: 12 }, (_, idx) =>
      idx === 0 ? null : { owner: idx % 2 === 0 ? "P1" : "P2", count: 2 },
    );
    // Constant rng 0.0 would always roll [1, 1] (cannot make 1), forcing deterministic fallback
    const rolledForOne = rollMathBumpDice(() => 0, { mode: "classic", board: onlyOneUnlocked });
    expect(canReachAnyUnlockedMathBumpSquare(rolledForOne, onlyOneUnlocked, "classic")).toBe(true);

    // Junior: lock every square except 12 (index 10)
    const onlyTwelveUnlocked: MathBumpCell[] = Array.from({ length: 11 }, (_, idx) =>
      idx === 10 ? null : { owner: idx % 2 === 0 ? "P1" : "P2", count: 2 },
    );
    const rolledForTwelve = rollMathBumpDice(() => 0, {
      mode: "junior",
      board: onlyTwelveUnlocked,
    });
    expect(rolledForTwelve).toEqual([6, 6]);
    expect(canReachAnyUnlockedMathBumpSquare(rolledForTwelve, onlyTwelveUnlocked, "junior")).toBe(
      true,
    );

    // Wild: pure random rolls do NOT reroll even if all matches are locked
    const lockTwelveOnly: MathBumpCell[] = Array.from({ length: 12 }, (_, idx) =>
      idx === 11 ? { owner: "P1", count: 2 } : null,
    );
    // With division enabled, [6, 6] can still reach 1 (6 ÷ 6) when only 12 is locked
    expect(canReachAnyUnlockedMathBumpSquare([6, 6], lockTwelveOnly, "wild")).toBe(true);

    // Lock both 1 and 12 so [6, 6] has no unlocked match -> Wild still keeps [6, 6]
    const lockOneAndTwelve: MathBumpCell[] = Array.from({ length: 12 }, (_, idx) =>
      idx === 0 || idx === 11 ? { owner: "P1", count: 2 } : null,
    );
    const wildRoll = rollMathBumpDice(() => 0.99, { mode: "wild", board: lockOneAndTwelve });
    expect(wildRoll).toEqual([6, 6]);
    expect(canReachAnyUnlockedMathBumpSquare(wildRoll, lockOneAndTwelve, "wild")).toBe(false);
  });

  it("handles shared-hand pass and double-pass re-roll", () => {
    const start: MathBumpState = {
      ...createNewMathBumpGame(seqRng([0.5, 0.2]), "wild"),
      dice: [6, 6],
    };

    const first = passMathBumpTurn(start, seqRng([0.0, 0.4]));
    expect(first.state.currentPlayer).toBe("P2");
    expect(first.state.dice).toEqual([6, 6]);
    expect(first.state.passedOnce).toBe(true);
    expect(first.feedback?.kind).toBe("passed");

    const second = passMathBumpTurn(first.state, seqRng([0.0, 0.4]));
    expect(second.state.currentPlayer).toBe("P1");
    expect(second.state.dice).toEqual([1, 3]);
    expect(second.state.passedOnce).toBe(false);
    expect(second.feedback?.kind).toBe("passed");
  });

  it("validates persisted payloads strictly and supports CAS storage", () => {
    const storage = makeMemoryStorage();
    const fresh = createNewMathBumpGame(seqRng([0.2, 0.5]), "classic"); // dice [2, 4]
    expect(hasMathBumpProgress(fresh)).toBe(false);

    const afterMove = playMathBumpSquare(fresh, 5, seqRng([0.1, 0.3])).state; // 2 + 4 = 6 -> index 5
    expect(hasMathBumpProgress(afterMove)).toBe(true);

    expect(saveMathBumpState(afterMove, storage)).toBe(true);
    expect(hasResumableMathBump(storage)).toBe(true);

    const snap = loadMathBumpSnapshot(storage);
    expect(snap.state).toEqual(afterMove);

    // CAS conflict detection
    const staleWrite = saveMathBumpStateChecked(fresh, "stale-raw", storage);
    expect(staleWrite.status).toBe("conflict");

    // Reject malformed payloads
    expect(parseMathBumpState(null)).toBeNull();
    expect(parseMathBumpState({ ...afterMove, v: 2 })).toBeNull();
    expect(parseMathBumpState({ ...afterMove, extra: true })).toBeNull();
    expect(parseMathBumpState({ ...afterMove, mode: "expert" })).toBeNull();
    // Junior expects 11 squares, not 12
    expect(parseMathBumpState({ ...afterMove, mode: "junior" })).toBeNull();
    // Dice out of bounds
    expect(parseMathBumpState({ ...afterMove, dice: [0, 4] })).toBeNull();
    expect(parseMathBumpState({ ...afterMove, dice: [2, 7] })).toBeNull();
    // Invalid cell count
    const badCellBoard = [...afterMove.board];
    badCellBoard[0] = { owner: "P1", count: 3 as 2 };
    expect(parseMathBumpState({ ...afterMove, board: badCellBoard })).toBeNull();
    // Token count exceeding limit
    const overLimitBoard: MathBumpCell[] = Array.from({ length: 12 }, (_, idx) =>
      idx < 5 ? { owner: "P1", count: 2 } : null,
    );
    expect(countMathBumpTokensOnBoard(overLimitBoard, "P1")).toBe(10);
    expect(parseMathBumpState({ ...afterMove, board: overLimitBoard })).toBeNull();
    // Both players at winning limit simultaneously
    const bothWonBoard: MathBumpCell[] = [
      { owner: "P1", count: 2 },
      { owner: "P1", count: 2 },
      { owner: "P1", count: 2 },
      { owner: "P1", count: 2 },
      { owner: "P2", count: 2 },
      { owner: "P2", count: 2 },
      { owner: "P2", count: 2 },
      { owner: "P2", count: 2 },
      null,
      null,
      null,
      null,
    ];
    expect(parseMathBumpState({ ...afterMove, board: bothWonBoard })).toBeNull();
    // lastSquareIndex pointing to an empty square
    expect(parseMathBumpState({ ...afterMove, lastSquareIndex: 0 })).toBeNull();
    expect(parseMathBumpState({ ...afterMove, lastSquareIndex: 99 })).toBeNull();

    // Finished game is not resumable
    const wonBoard: MathBumpCell[] = [
      { owner: "P1", count: 2 },
      { owner: "P1", count: 2 },
      { owner: "P1", count: 2 },
      { owner: "P1", count: 2 },
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ];
    const finished: MathBumpState = {
      ...afterMove,
      board: wonBoard,
      lastSquareIndex: 3,
    };
    expect(saveMathBumpState(finished, storage)).toBe(true);
    expect(loadMathBumpState(storage)).toEqual(finished);
    expect(hasResumableMathBump(storage)).toBe(false);

    // Every mode meta has consistent square counts
    expect(mathBumpModeMeta("junior").squares).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(mathBumpModeMeta("classic").squares).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(mathBumpModeMeta("wild").squares).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

    clearMemoryMathBumpFallback();
    expect(MATH_BUMP_STORAGE_KEY).toBe("mathBites.v1.mathBump");
  });
});
