import { describe, expect, it } from "vitest";
import {
  appendConnectFourToken,
  backspaceConnectFourToken,
  canMakeAnyConnectFourColumn,
  clearConnectFourTokens,
  CONNECT_FOUR_CELL_COUNT,
  CONNECT_FOUR_COLS,
  CONNECT_FOUR_ROWS,
  CONNECT_FOUR_STORAGE_KEY,
  connectFourCellIndex,
  createNewConnectFourGame,
  dealConnectFourNumbers,
  evaluateConnectFourTokens,
  findConnectFourDropRow,
  getConnectFourOutcome,
  hasConnectFourProgress,
  hasResumableConnectFour,
  loadConnectFourSnapshot,
  loadConnectFourState,
  parseConnectFourState,
  passConnectFourTurn,
  saveConnectFourState,
  saveConnectFourStateChecked,
  submitConnectFourExpression,
  type ConnectFourCell,
  type ConnectFourState,
} from "./connectFour";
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

function emptyBoard(): ConnectFourCell[] {
  return Array<ConnectFourCell>(CONNECT_FOUR_CELL_COUNT).fill(null);
}

function dropOnBoard(
  board: ConnectFourCell[],
  colNum: number,
  player: "P1" | "P2",
): number {
  const col = colNum - 1;
  const row = findConnectFourDropRow(board, col);
  if (row === -1) throw new Error(`column ${colNum} is full`);
  const idx = connectFourCellIndex(row, col);
  board[idx] = player;
  return idx;
}

describe("Math Connect Four engine", () => {
  it("evaluates Junior (2 of 3 tiles), Classic (all 3 tiles, + -), and Wild (all 3 tiles, + - * / parens)", () => {
    // Junior: 2 of 3 tiles with + or -
    const jOk = evaluateConnectFourTokens([2, 5, 6], ["6", "-", "2"], "junior");
    expect(jOk.ok && jOk.value.num === 4n && jOk.value.den === 1n).toBe(true);

    const jTooFew = evaluateConnectFourTokens([2, 5, 6], ["5"], "junior");
    expect(jTooFew.ok).toBe(false);
    if (!jTooFew.ok) expect(jTooFew.error).toContain("Pick 2 of your 3 numbers");

    const jTooMany = evaluateConnectFourTokens([2, 5, 6], ["6", "-", "5", "+", "2"], "junior");
    expect(jTooMany.ok).toBe(false);
    if (!jTooMany.ok) expect(jTooMany.error).toContain("Junior mode uses any 2");

    const jMul = evaluateConnectFourTokens([2, 3, 5], ["2", "*", "3"], "junior");
    expect(jMul.ok).toBe(false);
    if (!jMul.ok) expect(jMul.error).toContain("Junior mode uses + and − only");

    // Classic: all 3 tiles with + or -, allowing negative intermediates (1 - 4 + 6 = 3)
    const cOk = evaluateConnectFourTokens([1, 4, 6], ["1", "-", "4", "+", "6"], "classic");
    expect(cOk.ok && cOk.value.num === 3n && cOk.value.den === 1n).toBe(true);

    const cMissing = evaluateConnectFourTokens([1, 4, 6], ["6", "-", "4"], "classic");
    expect(cMissing.ok).toBe(false);
    if (!cMissing.ok) expect(cMissing.error).toContain("missing: 1");

    const cParen = evaluateConnectFourTokens([1, 4, 6], ["(", "6", "-", "4", ")", "+", "1"], "classic");
    expect(cParen.ok).toBe(false);
    if (!cParen.ok) expect(cParen.error).toContain("Classic mode uses + and − only");

    // Wild: precedence, parentheses, exact fractions, division by zero, unary minus rejection
    const wPrec = evaluateConnectFourTokens([2, 3, 1], ["1", "+", "2", "*", "3"], "wild");
    expect(wPrec.ok && wPrec.value.num === 7n && wPrec.value.den === 1n).toBe(true);

    const wParen = evaluateConnectFourTokens([2, 4, 6], ["(", "6", "+", "2", ")", "/", "4"], "wild");
    expect(wParen.ok && wParen.value.num === 2n && wParen.value.den === 1n).toBe(true);

    const wFrac = evaluateConnectFourTokens([1, 2, 5], ["5", "/", "2", "+", "1"], "wild");
    expect(wFrac.ok && wFrac.value.formatDisplay() === "7/2").toBe(true);

    const wDivZero = evaluateConnectFourTokens([3, 3, 6], ["6", "/", "(", "3", "-", "3", ")"], "wild");
    expect(wDivZero.ok).toBe(false);
    if (!wDivZero.ok) expect(wDivZero.error).toContain("Division by zero");

    const wStrayParen = evaluateConnectFourTokens([1, 2, 3], ["1", "+", "2", "+", "3", ")"], "wild");
    expect(wStrayParen.ok).toBe(false);
    if (!wStrayParen.ok) expect(wStrayParen.error).toBe("Unexpected ')'.");

    const wExtraClose = evaluateConnectFourTokens(
      [1, 2, 3],
      ["(", "1", "+", "2", ")", ")", "+", "3"],
      "wild",
    );
    expect(wExtraClose.ok).toBe(false);
    if (!wExtraClose.ok) expect(wExtraClose.error).toBe("Unexpected ')'.");

    const adjacentNums = evaluateConnectFourTokens([1, 2, 3], ["1", "2", "+", "3"], "wild");
    expect(adjacentNums.ok).toBe(false);
    if (!adjacentNums.ok) expect(adjacentNums.error).toBe("Put an operator between numbers.");

    const unaryMinus = evaluateConnectFourTokens([2, 3, 4], ["-", "2", "+", "3", "+", "4"], "classic");
    expect(unaryMinus.ok).toBe(false);
    if (!unaryMinus.ok) expect(unaryMinus.error).toContain("Unary minus");
  });

  it("drops discs with gravity, rejects full columns and out-of-range results without losing turns, and detects all win directions and draws", () => {
    const start: ConnectFourState = {
      v: 1,
      mode: "classic",
      board: emptyBoard(),
      currentPlayer: "P1",
      numbers: [2, 3, 4],
      tokens: ["4", "+", "3", "+", "2"], // 9 -> out of range
      lastMove: null,
      lastDropIndex: null,
      passedOnce: false,
    };

    const oob = submitConnectFourExpression(start, seqRng([0.1, 0.2, 0.3]));
    expect(oob.feedback.kind).toBe("error");
    expect(oob.feedback.message).toContain("Evaluates to 9");
    expect(oob.state).toBe(start);

    // Valid drop in col 5: 4 + 3 - 2 = 5 -> lands at bottom row (row 5, col 4)
    const valid = submitConnectFourExpression(
      { ...start, tokens: ["4", "+", "3", "-", "2"] },
      seqRng([0.0, 0.1, 0.2]),
    );
    expect(valid.feedback.kind).toBe("dropped");
    if (valid.feedback.kind === "dropped") {
      expect(valid.feedback.column).toBe(5);
      expect(valid.feedback.row).toBe(5);
      expect(valid.feedback.cellIndex).toBe(connectFourCellIndex(5, 4));
    }
    expect(valid.state.board[connectFourCellIndex(5, 4)]).toBe("P1");
    expect(valid.state.lastDropIndex).toBe(connectFourCellIndex(5, 4));
    expect(valid.state.currentPlayer).toBe("P2");

    // Second drop in col 5 stacks at row 4
    const second = submitConnectFourExpression(
      { ...valid.state, numbers: [1, 2, 4], tokens: ["4", "+", "2", "-", "1"] },
      seqRng([0.0, 0.1, 0.2]),
    );
    expect(second.feedback.kind).toBe("dropped");
    if (second.feedback.kind === "dropped") {
      expect(second.feedback.row).toBe(4);
    }
    expect(second.state.board[connectFourCellIndex(4, 4)]).toBe("P2");

    // Full column rejection
    const fullColBoard = emptyBoard();
    for (let i = 0; i < CONNECT_FOUR_ROWS; i += 1) {
      dropOnBoard(fullColBoard, 3, i % 2 === 0 ? "P1" : "P2");
    }
    const fullState: ConnectFourState = {
      ...start,
      board: fullColBoard,
      numbers: [1, 2, 4],
      tokens: ["4", "-", "2", "+", "1"], // 3
    };
    const fullRes = submitConnectFourExpression(fullState);
    expect(fullRes.feedback.kind).toBe("error");
    expect(fullRes.feedback.message).toContain("column 3 is full");
    expect(fullRes.state).toBe(fullState);

    // Horizontal win (bottom row cols 2..5)
    const horiz = emptyBoard();
    for (const c of [2, 3, 4, 5]) dropOnBoard(horiz, c, "P1");
    const hOut = getConnectFourOutcome(horiz);
    expect(hOut.winner).toBe("P1");
    expect(hOut.winningLine).toEqual([36, 37, 38, 39]);

    // Vertical win (col 1 rows 5..2)
    const vert = emptyBoard();
    for (let i = 0; i < 4; i += 1) dropOnBoard(vert, 1, "P2");
    const vOut = getConnectFourOutcome(vert);
    expect(vOut.winner).toBe("P2");
    expect(vOut.winningLine).toEqual([14, 21, 28, 35]);

    // Diagonal down-right win: (2,0), (3,1), (4,2), (5,3)
    const diagDR = emptyBoard();
    dropOnBoard(diagDR, 4, "P1"); // (5,3)
    dropOnBoard(diagDR, 3, "P2");
    dropOnBoard(diagDR, 3, "P1"); // (4,2)
    dropOnBoard(diagDR, 2, "P2");
    dropOnBoard(diagDR, 2, "P2");
    dropOnBoard(diagDR, 2, "P1"); // (3,1)
    dropOnBoard(diagDR, 1, "P2");
    dropOnBoard(diagDR, 1, "P1");
    dropOnBoard(diagDR, 1, "P2");
    dropOnBoard(diagDR, 1, "P1"); // (2,0)
    const drOut = getConnectFourOutcome(diagDR);
    expect(drOut.winner).toBe("P1");
    expect(drOut.winningLine).toEqual([
      connectFourCellIndex(2, 0),
      connectFourCellIndex(3, 1),
      connectFourCellIndex(4, 2),
      connectFourCellIndex(5, 3),
    ]);

    // Diagonal down-left win: (2,6), (3,5), (4,4), (5,3)
    const diagDL = emptyBoard();
    dropOnBoard(diagDL, 4, "P2"); // (5,3)
    dropOnBoard(diagDL, 5, "P1");
    dropOnBoard(diagDL, 5, "P2"); // (4,4)
    dropOnBoard(diagDL, 6, "P1");
    dropOnBoard(diagDL, 6, "P1");
    dropOnBoard(diagDL, 6, "P2"); // (3,5)
    dropOnBoard(diagDL, 7, "P1");
    dropOnBoard(diagDL, 7, "P2");
    dropOnBoard(diagDL, 7, "P1");
    dropOnBoard(diagDL, 7, "P2"); // (2,6)
    const dlOut = getConnectFourOutcome(diagDL);
    expect(dlOut.winner).toBe("P2");
    expect(dlOut.winningLine).toEqual([
      connectFourCellIndex(2, 6),
      connectFourCellIndex(3, 5),
      connectFourCellIndex(4, 4),
      connectFourCellIndex(5, 3),
    ]);

    // Full 42-cell draw board (no 4 in a row horizontally, vertically, or diagonally)
    const drawBoard = emptyBoard();
    const pattern: readonly ("P1" | "P2")[][] = [
      ["P1", "P1", "P2", "P1", "P1", "P2", "P1"],
      ["P2", "P2", "P1", "P2", "P2", "P1", "P2"],
      ["P1", "P1", "P2", "P1", "P1", "P2", "P1"],
      ["P2", "P2", "P1", "P2", "P2", "P1", "P2"],
      ["P1", "P1", "P2", "P1", "P1", "P2", "P1"],
      ["P2", "P2", "P1", "P2", "P2", "P1", "P2"],
    ];
    for (let r = 0; r < CONNECT_FOUR_ROWS; r += 1) {
      for (let c = 0; c < CONNECT_FOUR_COLS; c += 1) {
        drawBoard[connectFourCellIndex(r, c)] = pattern[r][c];
      }
    }
    const drawOut = getConnectFourOutcome(drawBoard);
    expect(drawOut.winner).toBeNull();
    expect(drawOut.isDraw).toBe(true);
    expect(drawOut.isOver).toBe(true);
  });

  it("guarantees a submittable open column in Junior and Classic for every single last-open column, while Wild deals pure random hands", () => {
    const stuckRng = () => 0.99; // always tries [6, 6, 6]
    const ops = ["+", "-"] as const;
    const perms3: readonly (readonly [number, number, number])[] = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];

    function findSubmittableTokens(
      numbers: readonly number[],
      board: readonly ConnectFourCell[],
      mode: "junior" | "classic",
    ): string[] | null {
      const candidates: string[][] = [];
      if (mode === "junior") {
        for (let i = 0; i < 3; i += 1) {
          for (let j = 0; j < 3; j += 1) {
            if (i === j) continue;
            for (const op of ops) {
              candidates.push([String(numbers[i]), op, String(numbers[j])]);
            }
          }
        }
      } else {
        for (const [i, j, k] of perms3) {
          for (const op1 of ops) {
            for (const op2 of ops) {
              candidates.push([String(numbers[i]), op1, String(numbers[j]), op2, String(numbers[k])]);
            }
          }
        }
      }
      for (const tokens of candidates) {
        const res = submitConnectFourExpression(
          {
            v: 1,
            mode,
            board: [...board],
            currentPlayer: "P1",
            numbers: [...numbers],
            tokens,
            lastMove: null,
            lastDropIndex: null,
            passedOnce: false,
          },
          stuckRng,
        );
        if (res.feedback.kind === "dropped") return tokens;
      }
      return null;
    }

    const safeFillPattern: readonly ("P1" | "P2")[][] = [
      ["P1", "P1", "P2", "P1", "P1", "P2", "P1"],
      ["P2", "P2", "P1", "P2", "P2", "P1", "P2"],
      ["P1", "P1", "P2", "P1", "P1", "P2", "P1"],
      ["P2", "P2", "P1", "P2", "P2", "P1", "P2"],
      ["P1", "P1", "P2", "P1", "P1", "P2", "P1"],
      ["P2", "P2", "P1", "P2", "P2", "P1", "P2"],
    ];

    for (let openCol = 0; openCol < CONNECT_FOUR_COLS; openCol += 1) {
      const board = emptyBoard();
      for (let col = 0; col < CONNECT_FOUR_COLS; col += 1) {
        if (col === openCol) continue;
        for (let r = 0; r < CONNECT_FOUR_ROWS; r += 1) {
          board[connectFourCellIndex(r, col)] = safeFillPattern[r][col];
        }
      }
      expect(getConnectFourOutcome(board).isOver).toBe(false);

      const juniorHand = dealConnectFourNumbers(stuckRng, { mode: "junior", board });
      expect(canMakeAnyConnectFourColumn(juniorHand, board, "junior")).toBe(true);
      expect(findSubmittableTokens(juniorHand, board, "junior")).not.toBeNull();

      const classicHand = dealConnectFourNumbers(stuckRng, { mode: "classic", board });
      expect(canMakeAnyConnectFourColumn(classicHand, board, "classic")).toBe(true);
      expect(findSubmittableTokens(classicHand, board, "classic")).not.toBeNull();
    }

    // Wild uses pure random deals without re-rolling even when only col 4 is open
    const onlyCol4Open = emptyBoard();
    for (let col = 0; col < CONNECT_FOUR_COLS; col += 1) {
      if (col === 3) continue;
      for (let r = 0; r < CONNECT_FOUR_ROWS; r += 1) {
        onlyCol4Open[connectFourCellIndex(r, col)] = "P1";
      }
    }
    const wildHand = dealConnectFourNumbers(stuckRng, { mode: "wild", board: onlyCol4Open });
    expect(wildHand).toEqual([6, 6, 6]);
  });

  it("implements shared-hand pass and double-pass re-roll, and edits draft tokens cleanly", () => {
    let state = createNewConnectFourGame(seqRng([0.0, 0.2, 0.5]), "classic"); // [1, 2, 4]
    expect(state.numbers).toEqual([1, 2, 4]);
    expect(hasConnectFourProgress(state)).toBe(false);

    const a1 = appendConnectFourToken(state, "4");
    expect(a1.error).toBeNull();
    state = a1.state;
    expect(hasConnectFourProgress(state)).toBe(true);
    expect(backspaceConnectFourToken(state).tokens).toEqual([]);
    expect(clearConnectFourTokens(state).tokens).toEqual([]);

    // First pass: same numbers handed to P2, passedOnce = true, tokens cleared
    const pass1 = passConnectFourTurn(state, seqRng([0.5, 0.5, 0.5]));
    expect(pass1.feedback?.kind).toBe("passed");
    expect(pass1.state.currentPlayer).toBe("P2");
    expect(pass1.state.numbers).toEqual([1, 2, 4]);
    expect(pass1.state.tokens).toEqual([]);
    expect(pass1.state.passedOnce).toBe(true);

    // Second consecutive pass: fresh numbers dealt back to P1, passedOnce = false
    const pass2 = passConnectFourTurn(pass1.state, seqRng([0.4, 0.6, 0.8])); // [3, 4, 5]
    expect(pass2.feedback?.kind).toBe("passed");
    expect(pass2.state.currentPlayer).toBe("P1");
    expect(pass2.state.numbers).toEqual([3, 4, 5]);
    expect(pass2.state.passedOnce).toBe(false);
  });

  it("strictly validates persisted states (including gravity and lastDropIndex) and detects CAS conflicts", () => {
    const storage = makeMemoryStorage();
    const state = createNewConnectFourGame(seqRng([0.0, 0.2, 0.5]), "junior");
    expect(hasResumableConnectFour(storage)).toBe(false);

    const snap0 = loadConnectFourSnapshot(storage);
    expect(snap0.state).toBeNull();
    expect(snap0.raw).toBeNull();

    const moved = submitConnectFourExpression(
      { ...state, tokens: ["4", "+", "2"] },
      seqRng([0.1, 0.3, 0.5]),
    ).state;

    const save1 = saveConnectFourStateChecked(moved, snap0.raw, storage);
    expect(save1.status).toBe("saved");
    expect(hasResumableConnectFour(storage)).toBe(true);
    expect(loadConnectFourState(storage)).toEqual(moved);

    // Stale write returns conflict
    const stale = saveConnectFourStateChecked(state, null, storage);
    expect(stale.status).toBe("conflict");

    // Reject floating disc (gravity violation)
    const floatingBoard = emptyBoard();
    floatingBoard[connectFourCellIndex(0, 0)] = "P1";
    expect(parseConnectFourState({ ...moved, board: floatingBoard, lastDropIndex: 0 })).toBeNull();

    // Reject lastDropIndex pointing to an empty cell
    expect(parseConnectFourState({ ...moved, lastDropIndex: 0 })).toBeNull();

    // Reject disallowed operator in Junior / Classic
    expect(parseConnectFourState({ ...state, tokens: ["2", "*", "1"] })).toBeNull();

    // Reject 3 numbers in Junior draft
    expect(
      parseConnectFourState({ ...state, tokens: ["1", "+", "2", "+", "4"] }),
    ).toBeNull();

    // Reject extra keys and out-of-range numbers
    expect(parseConnectFourState({ ...state, extra: 1 })).toBeNull();
    expect(parseConnectFourState({ ...state, numbers: [1, 2, 7] })).toBeNull();

    // Valid direct save works
    expect(saveConnectFourState(moved, storage)).toBe(true);
    expect(storage.getItem(CONNECT_FOUR_STORAGE_KEY)).not.toBeNull();
  });
});
