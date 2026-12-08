import { describe, expect, it } from "vitest";
import { evaluateMake1Tokens, MAX_TOKENS } from "../puzzles/make1";
import type { StorageLike } from "./storage";
import {
  appendTicTacToeToken,
  backspaceTicTacToeToken,
  canMakeAnyTicTacToeSquare,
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
    v: 2,
    board: Array<TicTacToeCell>(9).fill(null),
    currentPlayer: "X",
    numbers: [2, 3, 4, 9],
    tokens: [],
    lastMove: null,
    mode: "classic",
    passedOnce: false,
    ...overrides,
  };
}

function boardWithOnlyOpenSquare(square: number): TicTacToeCell[] {
  // Non-winning pattern of X/O on the 8 filled cells; exact marks only matter for open-square mask.
  const pattern: TicTacToeCell[] = ["X", "O", "X", "O", "X", "O", "O", "X", "O"];
  pattern[square - 1] = null;
  return pattern;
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

  it("shares the exact same numbers on the first pass and re-rolls on the second consecutive pass", () => {
    let rngCalls = 0;
    const rng = seqRng([0.2, 0.5, 0.7, 0.8]);
    const trackedRng = () => {
      rngCalls += 1;
      return rng();
    };

    const initial = makeState({
      currentPlayer: "X",
      numbers: [9, 2, 7, 4],
      tokens: ["9", "+"],
      passedOnce: false,
    });

    // First pass: O receives the exact same numbers (order preserved), zero RNG calls.
    const first = passTicTacToeTurn(initial, trackedRng);
    expect(first.feedback?.kind).toBe("passed");
    expect(first.state.currentPlayer).toBe("O");
    expect(first.state.numbers).toEqual([9, 2, 7, 4]);
    expect(first.state.tokens).toEqual([]);
    expect(first.state.passedOnce).toBe(true);
    expect(first.state.lastMove).toContain("Player X passed");
    expect(first.state.lastMove).toContain("same numbers");
    expect(rngCalls).toBe(0);

    // Reloading and making draft edits / invalid submit preserves passedOnce and shared hand.
    const storage = makeMemoryStorage();
    expect(saveTicTacToeState(first.state, storage)).toBe(true);
    const reloaded = loadTicTacToeState(storage)!;
    expect(reloaded).toEqual(first.state);

    const edited = appendTicTacToeToken(reloaded, "9").state;
    expect(edited.passedOnce).toBe(true);
    const invalidSubmit = submitTicTacToeExpression(edited, trackedRng);
    expect(invalidSubmit.feedback.kind).toBe("error");
    expect(invalidSubmit.state.passedOnce).toBe(true);
    expect(rngCalls).toBe(0);

    // Second consecutive pass: returns to X with randomized fresh numbers and resets passedOnce.
    const second = passTicTacToeTurn(edited, trackedRng);
    expect(second.feedback?.kind).toBe("passed");
    expect(second.state.currentPlayer).toBe("X");
    expect(second.state.numbers).toEqual([3, 6, 8, 9]);
    expect(second.state.tokens).toEqual([]);
    expect(second.state.passedOnce).toBe(false);
    expect(second.state.lastMove).toContain("Both players passed");
    expect(rngCalls).toBe(4);
  });

  it("resets the pass streak after a valid claim (including terminal claims)", () => {
    // O inherited a passed hand [2, 3, 4, 9] and claims square 6 with 9 - 4 + 3 - 2 = 6.
    const afterFirstPass = makeState({
      currentPlayer: "O",
      numbers: [2, 3, 4, 9],
      tokens: ["9", "-", "4", "+", "3", "-", "2"],
      passedOnce: true,
    });
    const claimed = submitTicTacToeExpression(afterFirstPass, seqRng([0.0, 0.2, 0.4, 0.7]));
    expect(claimed.feedback.kind).toBe("claimed");
    expect(claimed.state.currentPlayer).toBe("X");
    expect(claimed.state.passedOnce).toBe(false);
    expect(claimed.state.numbers).toEqual([1, 3, 5, 8]);

    // X now passes -> should share [1, 3, 5, 8] with O (NOT re-roll).
    let rngCalls = 0;
    const nextPass = passTicTacToeTurn(claimed.state, () => {
      rngCalls += 1;
      return 0.5;
    });
    expect(nextPass.state.currentPlayer).toBe("O");
    expect(nextPass.state.numbers).toEqual([1, 3, 5, 8]);
    expect(nextPass.state.passedOnce).toBe(true);
    expect(rngCalls).toBe(0);

    // Terminal claim also clears passedOnce.
    const preWin = makeState({
      board: ["X", "X", null, "O", "O", null, null, null, null],
      currentPlayer: "X",
      numbers: [1, 1, 1, 6],
      tokens: ["6", "-", "1", "-", "1", "-", "1"],
      passedOnce: true,
    });
    const won = submitTicTacToeExpression(preWin);
    expect(getTicTacToeOutcome(won.state.board).winner).toBe("X");
    expect(won.state.passedOnce).toBe(false);
  });

  it("guarantees a reachable open square in Junior and Classic modes, falls back deterministically, and deals raw hands in Wild mode", () => {
    // [1, 1, 1, 1] cannot make square 9 using +, -, *, / (max is 4).
    const onlyNineOpen = boardWithOnlyOpenSquare(9);
    expect(canMakeAnyTicTacToeSquare([1, 1, 1, 1], onlyNineOpen)).toBe(false);

    // Classic and Junior modes both reject [1, 1, 1, 1] and accept [1, 2, 3, 4] (4 * 3 - 2 - 1 = 9).
    for (const mode of ["junior", "classic"] as const) {
      const guaranteedDeal = dealTicTacToeNumbers(
        seqRng([0.0, 0.0, 0.0, 0.0, 0.0, 0.1, 0.2, 0.3]),
        { mode, board: onlyNineOpen },
      );
      expect(guaranteedDeal).toEqual([1, 2, 3, 4]);
      expect(canMakeAnyTicTacToeSquare(guaranteedDeal, onlyNineOpen)).toBe(true);
    }

    // Wild mode keeps the raw unsolvable draw [1, 1, 1, 1].
    const wildDeal = dealTicTacToeNumbers(seqRng([0.0, 0.0, 0.0, 0.0]), {
      mode: "wild",
      board: onlyNineOpen,
    });
    expect(wildDeal).toEqual([1, 1, 1, 1]);

    // Constant unsolvable RNG hits bounded fallback [1, 2, 3, 4] without hanging.
    const fallback = dealTicTacToeNumbers(() => 0.0, {
      mode: "classic",
      board: onlyNineOpen,
    });
    expect(fallback).toEqual([1, 2, 3, 4]);

    // Verify [1, 2, 3, 4] can make every single square 1..9 under exact evaluateMake1Tokens.
    const witnesses: Record<number, string[]> = {
      1: ["4", "-", "3", "*", "(", "2", "-", "1", ")"],
      2: ["4", "-", "3", "+", "2", "-", "1"],
      3: ["(", "4", "-", "1", ")", "*", "(", "3", "-", "2", ")"],
      4: ["4", "*", "(", "3", "-", "2", ")", "*", "1"],
      5: ["4", "+", "3", "-", "2", "*", "1"],
      6: ["4", "+", "3", "-", "2", "+", "1"],
      7: ["4", "+", "3", "*", "(", "2", "-", "1", ")"],
      8: ["4", "+", "3", "+", "2", "-", "1"],
      9: ["4", "*", "3", "-", "2", "-", "1"],
    };
    for (let sq = 1; sq <= 9; sq += 1) {
      const board = boardWithOnlyOpenSquare(sq);
      expect(canMakeAnyTicTacToeSquare([1, 2, 3, 4], board)).toBe(true);
      const evalRes = evaluateMake1Tokens({ numbers: [1, 2, 3, 4] }, witnesses[sq]);
      expect(evalRes.ok).toBe(true);
      if (evalRes.ok) {
        expect(evalRes.value.den).toBe(1n);
        expect(Number(evalRes.value.num)).toBe(sq);
      }
    }

    // Claiming square 4 leaves ONLY square 9 open (no win): next deal must be checked against nextBoard, not old board!
    // Old board has squares 4 and 9 open ([1, 1, 1, 1] makes 4 = 1+1+1+1, NOT 9).
    const twoOpenBoard: TicTacToeCell[] = ["X", "O", "X", null, "O", "X", "O", "X", null];
    const claimState = makeState({
      board: twoOpenBoard,
      currentPlayer: "O",
      numbers: [1, 1, 1, 1],
      tokens: ["1", "+", "1", "+", "1", "+", "1"],
      mode: "classic",
    });
    // First candidate [1, 1, 1, 1] makes square 4 (now closed!) but NOT square 9 -> must be rejected!
    const afterClaim = submitTicTacToeExpression(
      claimState,
      seqRng([0.0, 0.0, 0.0, 0.0, 0.0, 0.1, 0.2, 0.3]),
    );
    expect(afterClaim.feedback.kind).toBe("claimed");
    expect(afterClaim.state.board[3]).toBe("O");
    expect(afterClaim.state.numbers).toEqual([1, 2, 3, 4]);
    expect(canMakeAnyTicTacToeSquare(afterClaim.state.numbers, afterClaim.state.board)).toBe(true);

    // Double pass in guaranteed mode also respects the board's remaining open squares.
    const doublePassState = makeState({
      board: onlyNineOpen,
      currentPlayer: "O",
      numbers: [1, 2, 3, 4],
      mode: "junior",
      passedOnce: true,
    });
    const afterDoublePass = passTicTacToeTurn(
      doublePassState,
      seqRng([0.0, 0.0, 0.0, 0.0, 0.0, 0.1, 0.2, 0.3]),
    );
    expect(afterDoublePass.state.numbers).toEqual([1, 2, 3, 4]);
    expect(canMakeAnyTicTacToeSquare(afterDoublePass.state.numbers, onlyNineOpen)).toBe(true);

    // createNewTicTacToeGame defaults to classic and accepts junior and wild modes.
    expect(createNewTicTacToeGame(seqRng([0.1, 0.2, 0.3, 0.4])).mode).toBe("classic");
    expect(createNewTicTacToeGame(seqRng([0.1, 0.2, 0.3, 0.4]), "junior").mode).toBe("junior");
    expect(createNewTicTacToeGame(seqRng([0.1, 0.2, 0.3, 0.4]), "wild").mode).toBe("wild");
  });

  it("restricts Junior mode to +, -, *, /, and parentheses in draft edits, submissions, and persistence", () => {
    const junior = makeState({
      mode: "junior",
      numbers: [1, 2, 3, 9],
      tokens: [],
    });

    for (const banned of ["^", "sqrt", "!"]) {
      const appended = appendTicTacToeToken(junior, banned);
      expect(appended.error).toContain("Junior mode");
      expect(appended.state).toBe(junior);
    }

    // Basic operators and parentheses work normally in Junior mode.
    let st = junior;
    for (const tok of ["(", "9", "-", "3", ")", "+", "2", "-", "1"]) {
      const res = appendTicTacToeToken(st, tok);
      expect(res.error).toBeNull();
      st = res.state;
    }
    const claimed = submitTicTacToeExpression(st, seqRng([0.0, 0.1, 0.2, 0.3]));
    expect(claimed.feedback.kind).toBe("claimed");
    expect(claimed.state.board[6]).toBe("X");

    // Submission rejects expanded operators if present in Junior tokens.
    const illegalSubmit = submitTicTacToeExpression({
      ...junior,
      tokens: ["sqrt", "9", "+", "3", "+", "2", "-", "1"],
    });
    expect(illegalSubmit.feedback.kind).toBe("error");
    expect(illegalSubmit.feedback.message).toContain("Junior mode");

    // Persistence rejects tampered Junior drafts with expanded operators.
    expect(
      parseTicTacToeState({
        ...junior,
        tokens: ["sqrt", "9"],
      }),
    ).toBeNull();
    expect(
      parseTicTacToeState({
        ...junior,
        tokens: ["(", "9", "-", "3", ")"],
      }),
    ).toEqual({
      ...junior,
      tokens: ["(", "9", "-", "3", ")"],
    });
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

    // Corrupt JSON, bad version, missing v2 fields, out-of-range number, and invalid draft multiplicity all return null.
    storage.setItem(TIC_TAC_TOE_STORAGE_KEY, "{not-json");
    expect(loadTicTacToeState(storage)).toBeNull();

    expect(parseTicTacToeState({ ...passHeavy, v: 3 })).toBeNull();
    expect(parseTicTacToeState({ ...passHeavy, mode: "bogus" })).toBeNull();
    expect(parseTicTacToeState({ ...passHeavy, passedOnce: "yes" })).toBeNull();
    expect(parseTicTacToeState({ ...passHeavy, numbers: [0, 2, 5, 10] })).toBeNull();
    expect(parseTicTacToeState({ ...passHeavy, tokens: ["10", "+", "10"] })).toBeNull();
    expect(parseTicTacToeState({ ...passHeavy, extra: true })).toBeNull();

    // Strict v1 payload migrates to v2 with mode="wild" and passedOnce=false, and rejects extra keys.
    const legacyV1 = {
      v: 1,
      board: ["X", null, null, null, null, null, null, null, null],
      currentPlayer: "O",
      numbers: [1, 1, 1, 1],
      tokens: ["1"],
      lastMove: "Player X claimed 1 with 1",
    };
    expect(parseTicTacToeState(legacyV1)).toEqual({
      ...legacyV1,
      v: 2,
      mode: "wild",
      passedOnce: false,
    });
    expect(parseTicTacToeState({ ...legacyV1, mode: "classic" })).toBeNull();

    // Legacy v2 mode names ("guaranteed" / "random") migrate to "classic" / "wild".
    expect(parseTicTacToeState({ ...passHeavy, mode: "guaranteed" })).toEqual({
      ...passHeavy,
      mode: "classic",
    });
    expect(parseTicTacToeState({ ...passHeavy, mode: "random" })).toEqual({
      ...passHeavy,
      mode: "wild",
    });

    // Stored v1 payload migrates on load with exact raw CAS token and upgrades in place on first v2 write.
    const migStorage = makeMemoryStorage();
    const legacyV1Raw = JSON.stringify(legacyV1);
    migStorage.setItem(TIC_TAC_TOE_STORAGE_KEY, legacyV1Raw);
    expect(hasResumableTicTacToe(migStorage)).toBe(true);
    const migSnap = loadTicTacToeSnapshot(migStorage);
    expect(migSnap.raw).toBe(legacyV1Raw);
    expect(migSnap.state).toEqual({
      ...legacyV1,
      v: 2,
      mode: "wild",
      passedOnce: false,
    });

    const firstV2Write = saveTicTacToeStateChecked(
      { ...migSnap.state!, tokens: [] },
      migSnap.raw,
      migStorage,
    );
    expect(firstV2Write.status).toBe("saved");
    expect(JSON.parse(migStorage.getItem(TIC_TAC_TOE_STORAGE_KEY)!)).toEqual({
      ...legacyV1,
      v: 2,
      tokens: [],
      mode: "wild",
      passedOnce: false,
    });

    // Concurrent v2 writer before migrated first write triggers conflict without clobbering.
    const raceStorage = makeMemoryStorage();
    raceStorage.setItem(TIC_TAC_TOE_STORAGE_KEY, legacyV1Raw);
    const raceSnap = loadTicTacToeSnapshot(raceStorage);
    const newerV2 = makeState({ mode: "classic", numbers: [2, 3, 4, 5] });
    expect(saveTicTacToeState(newerV2, raceStorage)).toBe(true);
    const raceConflict = saveTicTacToeStateChecked(raceSnap.state!, raceSnap.raw, raceStorage);
    expect(raceConflict.status).toBe("conflict");
    if (raceConflict.status === "conflict") {
      expect(raceConflict.current).toEqual(newerV2);
    }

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
