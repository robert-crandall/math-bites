import { describe, expect, it } from "vitest";
import type { StorageLike } from "./storage";
import {
  createNewSumSlidersGame,
  evaluateSumSlidersPins,
  getLegalSumSlidersMoves,
  getSumSlidersOutcome,
  hasResumableSumSliders,
  hasSumSlidersProgress,
  loadSumSlidersSnapshot,
  loadSumSlidersState,
  moveSumSlidersPin,
  parseSumSlidersState,
  saveSumSlidersState,
  saveSumSlidersStateChecked,
  SUM_SLIDERS_MODES,
  SUM_SLIDERS_STORAGE_KEY,
  sumSlidersModeMeta,
  type SumSlidersState,
} from "./sumSliders";

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe("Sum Sliders engine", () => {
  it("defines unique, reachable, ascending targets for all three presets", () => {
    for (const meta of SUM_SLIDERS_MODES) {
      expect(meta.targets).toHaveLength(meta.gridSize * meta.gridSize);
      expect(new Set(meta.targets).size).toBe(meta.targets.length);

      for (let i = 1; i < meta.targets.length; i += 1) {
        expect(meta.targets[i]).toBeGreaterThan(meta.targets[i - 1]);
      }

      const reachable = new Set<number>();
      for (let a = meta.trackMin; a <= meta.trackMax; a += 1) {
        for (let b = meta.trackMin; b <= meta.trackMax; b += 1) {
          reachable.add(evaluateSumSlidersPins(meta.value, [a, b]));
        }
      }
      for (const target of meta.targets) {
        expect(reachable.has(target)).toBe(true);
      }

      const fresh = createNewSumSlidersGame(meta.value);
      expect(fresh.mode).toBe(meta.value);
      expect(fresh.pins).toEqual([...meta.initialPins]);
      expect(fresh.currentPlayer).toBe("P1");
      expect(hasSumSlidersProgress(fresh)).toBe(false);
      expect(getSumSlidersOutcome(fresh).isOver).toBe(false);
      expect(getLegalSumSlidersMoves(fresh).length).toBeGreaterThan(0);
    }
  });

  it("slides one pin to claim open squares, allows doubles, and alternates turns", () => {
    // Classic starts with pins [1, 9]
    const s0 = createNewSumSlidersGame("classic");

    // P1 moves Pin A: 1 -> 5 => 5 + 9 = 14 (index 12)
    const r1 = moveSumSlidersPin(s0, 0, 5);
    expect(r1.feedback.kind).toBe("claimed");
    if (r1.feedback.kind === "claimed") {
      expect(r1.feedback.squareValue).toBe(14);
      expect(r1.feedback.targetIndex).toBe(12);
    }
    expect(r1.state.pins).toEqual([5, 9]);
    expect(r1.state.board[12]).toBe("P1");
    expect(r1.state.currentPlayer).toBe("P2");
    expect(r1.state.lastMove).toContain("Player 1 slid Pin A to 5 (5 + 9 = 14)");

    // P2 moves Pin B: 9 -> 5 => double 5 + 5 = 10 (index 8)
    const r2 = moveSumSlidersPin(r1.state, 1, 5);
    expect(r2.feedback.kind).toBe("claimed");
    expect(r2.state.pins).toEqual([5, 5]);
    expect(r2.state.board[8]).toBe("P2");
    expect(r2.state.currentPlayer).toBe("P1");
  });

  it("rejects stationary moves, out-of-range track values, off-board results, and claimed squares without mutating state", () => {
    const classic = createNewSumSlidersGame("classic"); // pins [1, 9]

    // Stationary Pin A (1 -> 1)
    const sameSpot = moveSumSlidersPin(classic, 0, 1);
    expect(sameSpot.feedback.kind).toBe("error");
    expect(sameSpot.feedback.message).toContain("already on 1");
    expect(sameSpot.state).toBe(classic);

    // Out-of-range track number
    const oob = moveSumSlidersPin(classic, 0, 10);
    expect(oob.feedback.kind).toBe("error");
    expect(oob.state).toBe(classic);

    // Off-board sum: Pin A 1 -> 9 gives 9 + 9 = 18 (not on Classic board 2..17)
    const offBoard = moveSumSlidersPin(classic, 0, 9);
    expect(offBoard.feedback.kind).toBe("error");
    expect(offBoard.feedback.message).toContain("9 + 9 = 18");
    expect(offBoard.feedback.message).toContain("not on this board");
    expect(offBoard.state).toBe(classic);

    // Off-board product in Multiply: pins [1, 6], Pin B 6 -> 1 gives 1 × 1 = 1 (not on Multiply board 3..36)
    const mult = createNewSumSlidersGame("multiply");
    const multOff = moveSumSlidersPin(mult, 1, 1);
    expect(multOff.feedback.kind).toBe("error");
    expect(multOff.feedback.message).toContain("1 × 1 = 1");
    expect(multOff.state).toBe(mult);

    // Already claimed square: P1 claims 11 (2+9), then P2 tries Pin A 2->3 (12), then P1 tries Pin A 3->2 (11)
    const m1 = moveSumSlidersPin(classic, 0, 2).state; // pins [2, 9], 11 claimed by P1
    const m2 = moveSumSlidersPin(m1, 0, 3).state; // pins [3, 9], 12 claimed by P2
    const taken = moveSumSlidersPin(m2, 0, 2);
    expect(taken.feedback.kind).toBe("error");
    expect(taken.feedback.message).toContain("square 11 is already claimed by Player 1");
    expect(taken.state).toBe(m2);
  });

  it("detects row, column, and diagonal wins for 3×3 Junior and 4×4 Classic/Multiply and blocks further moves", () => {
    // 3×3 Junior diagonal [0, 4, 8] -> targets 2, 6, 10
    const juniorWin: SumSlidersState = {
      ...createNewSumSlidersGame("junior"),
      board: ["P1", null, null, null, "P1", null, null, null, null],
      pins: [5, 4],
      currentPlayer: "P1",
    };
    // P1 moves Pin B 4 -> 5 => 5 + 5 = 10 (index 8) to complete diagonal [0, 4, 8]
    const winRes = moveSumSlidersPin(juniorWin, 1, 5);
    expect(winRes.feedback.kind).toBe("claimed");
    const outcome = getSumSlidersOutcome(winRes.state);
    expect(outcome).toEqual({
      winner: "P1",
      winningLine: [0, 4, 8],
      isDraw: false,
      drawReason: null,
      isOver: true,
    });
    // Keeps winner as currentPlayer at game over and blocks further moves
    expect(winRes.state.currentPlayer).toBe("P1");
    const afterWin = moveSumSlidersPin(winRes.state, 0, 2);
    expect(afterWin.feedback.kind).toBe("error");
    expect(afterWin.feedback.message).toContain("already over");
    expect(afterWin.state).toBe(winRes.state);

    // 4×4 column [1, 5, 9, 13] and anti-diagonal [3, 6, 9, 12]
    const colBoard = Array(16).fill(null);
    colBoard[1] = "P2";
    colBoard[5] = "P2";
    colBoard[9] = "P2";
    colBoard[13] = "P2";
    expect(
      getSumSlidersOutcome({
        ...createNewSumSlidersGame("classic"),
        board: colBoard,
      }),
    ).toEqual({
      winner: "P2",
      winningLine: [1, 5, 9, 13],
      isDraw: false,
      drawReason: null,
      isOver: true,
    });

    const antiDiagBoard = Array(16).fill(null);
    antiDiagBoard[3] = "P1";
    antiDiagBoard[6] = "P1";
    antiDiagBoard[9] = "P1";
    antiDiagBoard[12] = "P1";
    expect(
      getSumSlidersOutcome({
        ...createNewSumSlidersGame("multiply"),
        board: antiDiagBoard,
      }),
    ).toEqual({
      winner: "P1",
      winningLine: [3, 6, 9, 12],
      isDraw: false,
      drawReason: null,
      isOver: true,
    });
  });

  it("detects early stuck draws when neither pin has a legal move (e.g. Multiply 12→6→10→8→4)", () => {
    let s = createNewSumSlidersGame("multiply"); // pins [1, 6]
    s = moveSumSlidersPin(s, 0, 2).state; // 2×6 = 12, pins [2, 6]
    s = moveSumSlidersPin(s, 1, 3).state; // 2×3 = 6,  pins [2, 3]
    s = moveSumSlidersPin(s, 1, 5).state; // 2×5 = 10, pins [2, 5]
    s = moveSumSlidersPin(s, 1, 4).state; // 2×4 = 8,  pins [2, 4]
    const stuckRes = moveSumSlidersPin(s, 1, 2); // 2×2 = 4,  pins [2, 2]

    expect(stuckRes.feedback.kind).toBe("claimed");
    expect(stuckRes.state.pins).toEqual([2, 2]);
    // 11 squares remain open, yet every track move from (2, 2) is either 2 (off-board) or already claimed (6, 8, 10, 12).
    expect(stuckRes.state.board.filter((c) => c === null)).toHaveLength(11);
    expect(getLegalSumSlidersMoves(stuckRes.state)).toEqual([]);
    expect(getSumSlidersOutcome(stuckRes.state)).toEqual({
      winner: null,
      winningLine: null,
      isDraw: true,
      drawReason: "stuck",
      isOver: true,
    });
  });

  it("detects full-board draws without a winner", () => {
    // 3×3 Junior full board with no 3-in-a-row
    const fullJunior: SumSlidersState = {
      v: 1,
      mode: "junior",
      board: ["P1", "P2", "P1", "P1", "P2", "P2", "P2", "P1", "P1"],
      pins: [3, 4],
      currentPlayer: "P1",
      lastMove: "Player 1 slid Pin A to 3 (3 + 4 = 7)",
    };
    expect(getSumSlidersOutcome(fullJunior)).toEqual({
      winner: null,
      winningLine: null,
      isDraw: true,
      drawReason: "full",
      isOver: true,
    });
  });

  it("validates persisted payloads strictly and rejects malformed shapes", () => {
    const valid = moveSumSlidersPin(createNewSumSlidersGame("classic"), 0, 4).state;
    expect(parseSumSlidersState(valid)).toEqual(valid);

    expect(parseSumSlidersState(null)).toBeNull();
    expect(parseSumSlidersState({ ...valid, v: 2 })).toBeNull();
    expect(parseSumSlidersState({ ...valid, extra: true })).toBeNull();
    expect(parseSumSlidersState({ ...valid, mode: "wild" })).toBeNull();
    expect(parseSumSlidersState({ ...valid, currentPlayer: "X" })).toBeNull();
    expect(parseSumSlidersState({ ...valid, board: valid.board.slice(0, 9) })).toBeNull();
    expect(
      parseSumSlidersState({ ...valid, board: ["X", ...valid.board.slice(1)] }),
    ).toBeNull();
    expect(parseSumSlidersState({ ...valid, pins: [1] })).toBeNull();
    expect(parseSumSlidersState({ ...valid, pins: [0, 5] })).toBeNull();
    expect(parseSumSlidersState({ ...valid, pins: [1, 10] })).toBeNull();
    expect(parseSumSlidersState({ ...valid, pins: [1.5, 5] })).toBeNull();
    expect(parseSumSlidersState({ ...valid, lastMove: 42 })).toBeNull();

    // Junior rejects pins > 5 even though 6 is valid in Classic
    const junior = createNewSumSlidersGame("junior");
    expect(parseSumSlidersState({ ...junior, pins: [1, 6] })).toBeNull();
    expect(sumSlidersModeMeta("junior").trackMax).toBe(5);
  });

  it("persists with checked CAS writes and reports resumability only for unfinished games with claims", () => {
    const storage = makeMemoryStorage();
    const fresh = createNewSumSlidersGame("classic");
    expect(saveSumSlidersState(fresh, storage)).toBe(true);
    expect(hasResumableSumSliders(storage)).toBe(false);

    const snap0 = loadSumSlidersSnapshot(storage);
    expect(snap0.state).toEqual(fresh);

    const afterMove = moveSumSlidersPin(fresh, 0, 4).state;
    const saved1 = saveSumSlidersStateChecked(afterMove, snap0.raw, storage);
    expect(saved1.status).toBe("saved");
    expect(hasResumableSumSliders(storage)).toBe(true);
    expect(loadSumSlidersState(storage)).toEqual(afterMove);

    // Stale write using snap0.raw conflicts and preserves afterMove
    const staleWrite = moveSumSlidersPin(fresh, 1, 2).state;
    const conflict = saveSumSlidersStateChecked(staleWrite, snap0.raw, storage);
    expect(conflict.status).toBe("conflict");
    if (conflict.status === "conflict") {
      expect(conflict.current).toEqual(afterMove);
    }
    expect(storage.getItem(SUM_SLIDERS_STORAGE_KEY)).toBe(JSON.stringify(afterMove));
  });
});
