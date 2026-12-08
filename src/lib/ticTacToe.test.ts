import { describe, expect, it } from "vitest";
import { MAX_TOKENS } from "../puzzles/make1";
import type { StorageLike } from "./storage";
import {
  appendTicTacToeToken,
  backspaceTicTacToeToken,
  clearTicTacToeTokens,
  createNewTicTacToeGame,
  dealTicTacToeNumbers,
  getTicTacToeOutcome,
  hasResumableTicTacToe,
  loadTicTacToeSnapshot,
  loadTicTacToeState,
  parseTicTacToeState,
  passTicTacToeTurn,
  saveTicTacToeState,
  saveTicTacToeStateChecked,
  submitTicTacToeExpression,
  TIC_TAC_TOE_STORAGE_KEY,
  type TicTacToeCell,
  type TicTacToeState,
} from "./ticTacToe";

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

function makeState(overrides: Partial<TicTacToeState> = {}): TicTacToeState {
  return {
    v: 1,
    board: Array<TicTacToeCell>(9).fill(null),
    currentPlayer: "X",
    numbers: [2, 3, 4, 9],
    tokens: [],
    lastMove: null,
    ...overrides,
  };
}

describe("Math Tic-Tac-Toe engine", () => {
  it("deals 4 integers in 1..=10 including boundaries and duplicates", () => {
    const nums = dealTicTacToeNumbers(seqRng([0, 0.999999, 0.25, 0.25]));
    expect(nums).toEqual([1, 10, 3, 3]);
    expect(dealTicTacToeNumbers(seqRng([1, -0.5, Number.NaN, 0.5]))).toEqual([10, 1, 1, 6]);
  });

  it("claims an open square using exact Make 1 rules, switches player, and deals 4 fresh numbers", () => {
    // (sqrt(9) + 3) + 4 - 2 = 8
    const state = makeState({
      numbers: [2, 3, 4, 9],
      tokens: ["(", "sqrt", "9", "+", "3", ")", "+", "4", "-", "2"],
    });
    const { state: next, feedback } = submitTicTacToeExpression(
      state,
      seqRng([0.0, 0.4, 0.7, 0.9]),
    );

    expect(feedback.kind).toBe("claimed");
    if (feedback.kind === "claimed") {
      expect(feedback.square).toBe(8);
    }
    expect(next.board[7]).toBe("X");
    expect(next.currentPlayer).toBe("O");
    expect(next.numbers).toEqual([1, 5, 8, 10]);
    expect(next.tokens).toEqual([]);
    expect(next.lastMove).toContain("Player X claimed 8");
  });

  it("supports right-associative exponents, factorials, exact rational roots, and duplicate numbers", () => {
    // 2^3 / (4 - 2) + 1 = 5 -> with [1, 2, 2, 3]: (2 ^ 3) / 2 + 1? Need 4 nums: 2 ^ 3 - 2 - 1 = 5
    const s1 = makeState({
      numbers: [1, 2, 2, 3],
      tokens: ["2", "^", "3", "-", "2", "-", "1"],
    });
    const r1 = submitTicTacToeExpression(s1, seqRng([0.1]));
    expect(r1.feedback.kind).toBe("claimed");
    expect(r1.state.board[4]).toBe("X");

    // (sqrt(9))! - 2 + 3 - 1 = 6
    const s2 = makeState({
      numbers: [1, 2, 3, 9],
      tokens: ["(", "sqrt", "9", ")", "!", "-", "2", "+", "3", "-", "1"],
    });
    const r2 = submitTicTacToeExpression(s2, seqRng([0.1]));
    expect(r2.feedback.kind).toBe("claimed");
    expect(r2.state.board[5]).toBe("X");

    // sqrt(9 / 4) * 2 + 4 = 7
    const s3 = makeState({
      numbers: [2, 4, 4, 9],
      tokens: ["sqrt", "(", "9", "/", "4", ")", "*", "2", "+", "4"],
    });
    const r3 = submitTicTacToeExpression(s3, seqRng([0.1]));
    expect(r3.feedback.kind).toBe("claimed");
    expect(r3.state.board[6]).toBe("X");
  });

  it("preserves turn, deal, and tokens when submission is invalid, out-of-range, fractional, or already claimed", () => {
    let rngCalls = 0;
    const spyRng = () => {
      rngCalls += 1;
      return 0.5;
    };

    // Missing numbers
    const missing = makeState({ tokens: ["9", "-", "4"] });
    const rMissing = submitTicTacToeExpression(missing, spyRng);
    expect(rMissing.feedback.kind).toBe("error");
    expect(rMissing.feedback.message).toContain("missing:");
    expect(rMissing.state).toBe(missing);

    // Non-integer rational result: (9 + 3) / (4 + 2) -> integer 2, try (9 + 4) / (3 + 2) = 13/5
    const frac = makeState({ tokens: ["(", "9", "+", "4", ")", "/", "(", "3", "+", "2", ")"] });
    const rFrac = submitTicTacToeExpression(frac, spyRng);
    expect(rFrac.feedback.kind).toBe("error");
    expect(rFrac.feedback.message).toContain("13/5");
    expect(rFrac.state).toBe(frac);

    // Out-of-range integer (0 or > 9): 9 + 4 + 3 + 2 = 18
    const high = makeState({ tokens: ["9", "+", "4", "+", "3", "+", "2"] });
    const rHigh = submitTicTacToeExpression(high, spyRng);
    expect(rHigh.feedback.kind).toBe("error");
    expect(rHigh.feedback.message).toContain("18");
    expect(rHigh.state).toBe(high);

    // Already claimed square: (9 - 4) + 3 - 2 = 6 when square 6 is taken by O
    const board = Array<TicTacToeCell>(9).fill(null);
    board[5] = "O";
    const taken = makeState({
      board,
      tokens: ["9", "-", "4", "+", "3", "-", "2"],
    });
    const rTaken = submitTicTacToeExpression(taken, spyRng);
    expect(rTaken.feedback.kind).toBe("error");
    expect(rTaken.feedback.message).toContain("square 6 is already claimed by O");
    expect(rTaken.state).toBe(taken);

    // Unary minus rejected
    const unary = makeState({ tokens: ["-", "2", "+", "3", "+", "4", "+", "9"] });
    const rUnary = submitTicTacToeExpression(unary, spyRng);
    expect(rUnary.feedback.kind).toBe("error");
    expect(rUnary.feedback.message).toContain("unary minus");
    expect(rUnary.state).toBe(unary);

    // Overflow rejected: 10! ^ 10 / 10! ^ 10
    const overflow = makeState({
      numbers: [10, 10, 10, 10],
      tokens: ["10", "!", "^", "10", "/", "10", "!", "^", "10"],
    });
    const rOverflow = submitTicTacToeExpression(overflow, spyRng);
    expect(rOverflow.feedback.kind).toBe("error");
    expect(rOverflow.feedback.message).toContain("128-bit");
    expect(rOverflow.state).toBe(overflow);

    // RNG was never consumed on any rejected submission.
    expect(rngCalls).toBe(0);
  });

  it("handles Pass Turn by switching players, clearing draft, and dealing 4 fresh numbers", () => {
    const state = makeState({
      currentPlayer: "X",
      numbers: [1, 1, 1, 1],
      tokens: ["1", "+"],
    });
    const { state: next, feedback } = passTicTacToeTurn(state, seqRng([0.2, 0.5, 0.7, 0.8]));
    expect(feedback?.kind).toBe("passed");
    expect(next.currentPlayer).toBe("O");
    expect(next.numbers).toEqual([3, 6, 8, 9]);
    expect(next.tokens).toEqual([]);
    expect(next.lastMove).toContain("Player X passed");
  });

  it("detects all 8 winning lines, prioritizes a 9th-square win over draw, and ignores terminal actions", () => {
    const lines: [number, number, number][] = [
      [0, 1, 2],
      [3, 4, 5],
      [6, 7, 8],
      [0, 3, 6],
      [1, 4, 7],
      [2, 5, 8],
      [0, 4, 8],
      [2, 4, 6],
    ];
    for (const line of lines) {
      const b = Array<TicTacToeCell>(9).fill(null);
      for (const idx of line) b[idx] = "O";
      const outcome = getTicTacToeOutcome(b);
      expect(outcome.winner).toBe("O");
      expect(outcome.winningLine).toEqual(line);
      expect(outcome.isDraw).toBe(false);
      expect(outcome.isOver).toBe(true);
    }

    // 9th move wins on a full board (X claims square 9 to complete diagonal 1-5-9).
    const preWin = makeState({
      board: ["X", "O", "X", "O", "X", "O", "O", "X", null],
      currentPlayer: "X",
      numbers: [1, 2, 3, 3],
      tokens: ["1", "+", "2", "+", "3", "+", "3"],
    });
    const { state: won } = submitTicTacToeExpression(preWin);
    const wonOutcome = getTicTacToeOutcome(won.board);
    expect(wonOutcome.winner).toBe("X");
    expect(wonOutcome.winningLine).toEqual([0, 4, 8]);
    expect(wonOutcome.isDraw).toBe(false);

    // Terminal state rejects further claims, passes, and edits.
    expect(passTicTacToeTurn(won).state).toBe(won);
    expect(appendTicTacToeToken(won, "1").state).toBe(won);
    expect(submitTicTacToeExpression(won).feedback.kind).toBe("error");

    // True full-board draw (no 3 in a row).
    const preDraw = makeState({
      board: ["X", "O", "X", "X", "O", "O", "O", "X", null],
      currentPlayer: "X",
      numbers: [1, 2, 3, 3],
      tokens: ["1", "+", "2", "+", "3", "+", "3"],
    });
    const { state: drawn } = submitTicTacToeExpression(preDraw);
    const drawOutcome = getTicTacToeOutcome(drawn.board);
    expect(drawOutcome.winner).toBeNull();
    expect(drawOutcome.isDraw).toBe(true);
    expect(drawOutcome.isOver).toBe(true);
  });

  it("enforces the 40-token cap and draft validity so every UI-reachable state round-trips through storage", () => {
    const storage = makeMemoryStorage();
    let st = createNewTicTacToeGame(seqRng([0.1, 0.2, 0.3, 0.4]));
    for (let i = 0; i < MAX_TOKENS; i += 1) {
      const res = appendTicTacToeToken(st, "(");
      expect(res.error).toBeNull();
      st = res.state;
    }
    expect(st.tokens).toHaveLength(MAX_TOKENS);

    const overflow = appendTicTacToeToken(st, "(");
    expect(overflow.error).toContain("40-token");
    expect(overflow.state).toBe(st);

    // Incomplete, unparseable draft at max length saves and reloads cleanly.
    expect(saveTicTacToeState(st, storage)).toBe(true);
    expect(loadTicTacToeState(storage)).toEqual(st);
    expect(hasResumableTicTacToe(storage)).toBe(true);

    st = backspaceTicTacToeToken(st);
    expect(st.tokens).toHaveLength(MAX_TOKENS - 1);
    st = clearTicTacToeTokens(st);
    expect(st.tokens).toEqual([]);
  });

  it("accepts pass-heavy boards on reload and rejects malformed persisted JSON", () => {
    const storage = makeMemoryStorage();
    // 4 X's and 0 O's is legal if O passed every turn.
    const passHeavy = makeState({
      board: ["X", "X", null, "X", null, null, null, "X", null],
      currentPlayer: "O",
      numbers: [2, 2, 5, 10],
      tokens: ["10", "-", "2"],
      lastMove: "Player O passed - Player X's turn",
    });
    saveTicTacToeState(passHeavy, storage);
    expect(loadTicTacToeState(storage)).toEqual(passHeavy);

    // Corrupt JSON, bad version, out-of-range number, and invalid draft multiplicity all return null.
    storage.setItem(TIC_TAC_TOE_STORAGE_KEY, "{not-json");
    expect(loadTicTacToeState(storage)).toBeNull();

    expect(parseTicTacToeState({ ...passHeavy, v: 2 })).toBeNull();
    expect(parseTicTacToeState({ ...passHeavy, numbers: [0, 2, 5, 10] })).toBeNull();
    expect(parseTicTacToeState({ ...passHeavy, tokens: ["10", "+", "10"] })).toBeNull();
    expect(parseTicTacToeState({ ...passHeavy, extra: true })).toBeNull();

    // Unavailable storage never throws.
    const brokenStorage: StorageLike = {
      length: 0,
      key: () => null,
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadTicTacToeState(brokenStorage)).toBeNull();
    expect(saveTicTacToeState(passHeavy, brokenStorage)).toBe(false);
    expect(hasResumableTicTacToe(brokenStorage)).toBe(false);
  });

  it("rejects stale checked writes when another writer modified or removed storage", () => {
    const storage = makeMemoryStorage();
    const initial = makeState({ numbers: [1, 2, 3, 4] });
    const firstSave = saveTicTacToeStateChecked(initial, null, storage);
    expect(firstSave.status).toBe("saved");
    if (firstSave.status !== "saved") return;

    const otherTabState = makeState({
      board: ["X", null, null, null, null, null, null, null, null],
      currentPlayer: "O",
      numbers: [5, 6, 7, 8],
    });
    expect(saveTicTacToeState(otherTabState, storage)).toBe(true);

    const staleEdit = { ...initial, tokens: ["1"] };
    const conflict = saveTicTacToeStateChecked(staleEdit, firstSave.raw, storage);
    expect(conflict.status).toBe("conflict");
    if (conflict.status === "conflict") {
      expect(conflict.current).toEqual(otherTabState);
    }
    expect(loadTicTacToeState(storage)).toEqual(otherTabState);

    const snap = loadTicTacToeSnapshot(storage);
    storage.removeItem(TIC_TAC_TOE_STORAGE_KEY);
    const deleteConflict = saveTicTacToeStateChecked(staleEdit, snap.raw, storage);
    expect(deleteConflict).toEqual({ status: "conflict", current: null, raw: null });
    expect(storage.getItem(TIC_TAC_TOE_STORAGE_KEY)).toBeNull();
  });
});
