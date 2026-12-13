import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALL_GAME_TYPES,
  applyPlayAction,
  closestActiveDerivedValue,
  closestDerivedTile,
  dedupePayload,
  digitsStarsForDistance,
  evaluateEquationStr,
  evaluateEquationTokens,
  evaluateMake1Tokens,
  fingerprintPayload,
  initialState,
  lexMake1Expression,
  PlayError,
  Rat,
  replayDigitsStrict,
  scoreNerdleGuess,
  validateStateForPuzzle,
  verifyPuzzle,
  type Difficulty,
} from "./index";

function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

describe("expr & Rat arithmetic", () => {
  it("evaluates precedence and exact rationals", () => {
    expect(evaluateEquationStr("2+3*4=14")).toEqual({ ok: true, value: 14 });
    expect(evaluateEquationStr("10-6/2=7")).toEqual({ ok: true, value: 7 });
    expect(evaluateEquationStr("3/2*4=6")).toEqual({ ok: true, value: 6 });
    expect(evaluateEquationStr("0+9*0=0")).toEqual({ ok: true, value: 0 });
    expect(evaluateEquationTokens(["12", "+", "3", "*", "4", "=", "24"])).toEqual({
      ok: true,
      value: 24,
    });
  });

  it("rejects invalid syntax and math", () => {
    for (const bad of [
      "2+3*4=20",
      "05+1=6",
      "-1+2=1",
      "5=5",
      "6/0=0",
      "2×3=6",
      "1+2=3=3",
    ]) {
      expect(evaluateEquationStr(bad).ok).toBe(false);
    }
    expect(evaluateEquationTokens(["1", "2", "+", "3", "=", "15"]).ok).toBe(false);
    expect(evaluateEquationTokens(["3", "+", "4"]).ok).toBe(false);
  });

  it("handles pow, sqrt, factorial, cross-cancellation, and signed 128-bit bounds", () => {
    expect(Rat.fromInt(2).powInt(3)).toEqual({ ok: true, value: Rat.fromInt(8) });
    expect(Rat.fromInt(2).powInt(-2)).toEqual({ ok: true, value: new Rat(1n, 4n) });
    expect(Rat.fromInt(5).powInt(0)).toEqual({ ok: true, value: Rat.fromInt(1) });
    expect(Rat.fromInt(0).powInt(0).ok).toBe(false);
    expect(Rat.fromInt(0).powInt(-1).ok).toBe(false);
    expect(Rat.fromInt(2).powInt(33).ok).toBe(false);

    expect(Rat.fromInt(9).sqrtExact()).toEqual({ ok: true, value: Rat.fromInt(3) });
    expect(new Rat(9n, 4n).sqrtExact()).toEqual({ ok: true, value: new Rat(3n, 2n) });
    expect(Rat.fromInt(2).sqrtExact().ok).toBe(false);
    expect(Rat.fromInt(-4).sqrtExact().ok).toBe(false);

    expect(Rat.fromInt(0).factorial()).toEqual({ ok: true, value: Rat.fromInt(1) });
    expect(Rat.fromInt(5).factorial()).toEqual({ ok: true, value: Rat.fromInt(120) });
    expect(Rat.fromInt(20).factorial()).toEqual({
      ok: true,
      value: new Rat(2_432_902_008_176_640_000n, 1n),
    });
    expect(Rat.fromInt(21).factorial().ok).toBe(false);
    expect(Rat.fromInt(-1).factorial().ok).toBe(false);
    expect(new Rat(3n, 2n).factorial().ok).toBe(false);

    const f4 = Rat.fromInt(4).factorial();
    const f9 = Rat.fromInt(9).factorial();
    if (!f4.ok || !f9.ok) throw new Error("expected factorials");
    const powMul = f4.value.div(Rat.fromInt(5));
    if (!powMul.ok) throw new Error("div failed");
    const pow24 = powMul.value.powInt(24);
    if (!pow24.ok) throw new Error("pow failed");
    const prod = pow24.value.mul(f9.value);
    expect(prod.ok).toBe(true);
    if (prod.ok) expect(prod.value.den).toBe(5n ** 23n);

    const minRat = new Rat(-(1n << 127n), 1n);
    expect(minRat.div(minRat)).toEqual({ ok: true, value: Rat.fromInt(1) });
    expect(minRat.mul(new Rat(1n, 2n))).toEqual({ ok: true, value: new Rat(-(1n << 126n), 1n) });
    expect(minRat.mul(Rat.fromInt(-1)).ok).toBe(false);
    expect(Rat.fromInt(6).div(Rat.fromInt(-2))).toEqual({ ok: true, value: Rat.fromInt(-3) });
    expect(Rat.fromInt(-6).div(Rat.fromInt(-2))).toEqual({ ok: true, value: Rat.fromInt(3) });
    expect(Rat.fromInt(0).div(minRat)).toEqual({ ok: true, value: Rat.fromInt(0) });
    expect(Rat.fromInt(0).div(Rat.fromInt(0)).ok).toBe(false);
  });
});

describe("fingerprint canonicalization", () => {
  it("normalizes order-insensitive collections and strips Digits/Make1 witnesses", () => {
    const nodes = Array.from({ length: 9 }, (_, i) => ({
      id: i,
      x: i % 3,
      y: Math.floor(i / 3),
      given: null,
    }));
    const sol = { values: [1, 5, 9, 4, 8, 2, 7, 3, 6] };
    expect(
      sha256Hex(fingerprintPayload("no_touch", { nodes, edges: [[0, 1], [2, 3]] }, sol)),
    ).toBe(sha256Hex(fingerprintPayload("no_touch", { nodes, edges: [[3, 2], [1, 0]] }, sol)));

    expect(
      sha256Hex(
        fingerprintPayload("crossmath", { rows: 3, cols: 3, grid: [], tiles: ["7", "3", "5"] }, { values: {} }),
      ),
    ).toBe(
      sha256Hex(
        fingerprintPayload("crossmath", { rows: 3, cols: 3, grid: [], tiles: ["3", "5", "7"] }, { values: {} }),
      ),
    );

    // Digits keeps number order in persistence IDs (so reordered numbers never silently shift saved step indices)
    // while dedupePayload still detects reordered duplicates and alternate witnesses.
    const digA = { numbers: [25, 11, 7, 5, 3, 2], target: 230 };
    const digB = { numbers: [2, 3, 5, 7, 11, 25], target: 230 };
    const digC = { numbers: [2, 3, 5, 7, 11, 25], target: 231 };
    expect(
      sha256Hex(fingerprintPayload("digits", digA, { steps: [{ left: 0, op: "-", right: 5 }] })),
    ).not.toBe(
      sha256Hex(fingerprintPayload("digits", digB, { steps: [{ left: 5, op: "*", right: 3 }] })),
    );
    expect(
      sha256Hex(fingerprintPayload("digits", digB, { steps: [{ left: 0, op: "-", right: 5 }] })),
    ).toBe(
      sha256Hex(fingerprintPayload("digits", digB, { steps: [{ left: 5, op: "*", right: 3 }] })),
    );
    expect(
      sha256Hex(dedupePayload("digits", digA, { steps: [{ left: 0, op: "-", right: 5 }] })),
    ).toBe(
      sha256Hex(dedupePayload("digits", digB, { steps: [{ left: 5, op: "*", right: 3 }] })),
    );
    expect(
      sha256Hex(dedupePayload("digits", digB, { steps: [{ left: 0, op: "-", right: 5 }] })),
    ).not.toBe(
      sha256Hex(dedupePayload("digits", digC, { steps: [{ left: 0, op: "-", right: 5 }] })),
    );

    expect(
      sha256Hex(
        fingerprintPayload("make_1", { numbers: [10, 8, 6, 4] }, { expression: "(10 - 8) / (6 - 4)" }),
      ),
    ).toBe(
      sha256Hex(
        fingerprintPayload("make_1", { numbers: [4, 6, 8, 10] }, { expression: "(10 - 6) / (8 - 4)" }),
      ),
    );
  });
});

describe("all 8 games verification & gameplay", () => {
  it("nerdle: duplicate scoring, invalid guesses, hints, and loss becomes given_up", () => {
    expect(scoreNerdleGuess("11+2=13", "10+3=13")).toEqual([
      "correct",
      "absent",
      "correct",
      "absent",
      "correct",
      "correct",
      "correct",
    ]);
    const p = { length: 6, maxGuesses: 4 };
    const s = { equation: "9+8=17" };
    expect(verifyPuzzle("nerdle", "easy", p, s)).toEqual([]);

    let st = initialState("nerdle", p);
    expect(() =>
      applyPlayAction("nerdle", p, s, st, {
        action: "submit_guess",
        guess: "1+1=99",
        guessIndex: 0,
      }),
    ).toThrow(PlayError);

    // First guess matches '+', '=', '1' (slots 1, 3, 4) as green.
    const [afterGuess, guessOut] = applyPlayAction("nerdle", p, s, st, {
      action: "submit_guess",
      guess: "5+6=11",
      guessIndex: 0,
    });
    st = afterGuess;
    expect(guessOut.status).toBe("in_progress");

    // Hints skip green and previously revealed slots, revealing 0 ('9'), 2 ('8'), 5 ('7').
    for (const [slot, ch] of [
      ["0", "9"],
      ["2", "8"],
      ["5", "7"],
    ] as const) {
      const [hinted, hintOut] = applyPlayAction("nerdle", p, s, st, { action: "hint" });
      st = hinted;
      expect(hintOut.status).toBe("in_progress");
      expect(hintOut.hintsDelta).toBe(1);
      expect(hintOut.hintMessage).toBe(`Slot ${Number(slot) + 1} is '${ch}'`);
      expect((st as { revealedHints: Record<string, string> }).revealedHints[slot]).toBe(ch);
    }
    expect((st as { revealedHints: Record<string, string> }).revealedHints).toEqual({
      "0": "9",
      "2": "8",
      "5": "7",
    });

    expect(() => applyPlayAction("nerdle", p, s, st, { action: "hint" })).toThrow(
      PlayError.badRequest("all slots are already revealed"),
    );

    for (let idx = 1; idx < 4; idx += 1) {
      const [next, out] = applyPlayAction("nerdle", p, s, st, {
        action: "submit_guess",
        guess: "5+6=11",
        guessIndex: idx,
      });
      st = next;
      expect(out.status).toBe(idx < 3 ? "in_progress" : "given_up");
    }
  });

  it("mini_sudoku: uniqueness, pencil notes sanitization, check, hint, reset, solve", () => {
    const sol = {
      grid: [
        [1, 2, 3, 4],
        [3, 4, 1, 2],
        [2, 1, 4, 3],
        [4, 3, 2, 1],
      ],
    };
    const p = {
      size: 4,
      givens: [
        [1, null, null, 4],
        [null, 4, 1, null],
        [null, 1, null, 3],
        [4, null, 2, null],
      ],
    };
    expect(verifyPuzzle("mini_sudoku", "easy", p, sol)).toEqual([]);

    const ambig = {
      size: 4,
      givens: [
        [1, null, null, null],
        [null, null, null, null],
        [null, null, null, null],
        [null, null, null, 1],
      ],
    };
    expect(verifyPuzzle("mini_sudoku", "easy", ambig, sol).some((e) => e.code === "non_unique_solution")).toBe(
      true,
    );

    const [st1, out1] = applyPlayAction("mini_sudoku", p, sol, initialState("mini_sudoku", p), {
      action: "save_state",
      stateData: {
        grid: [
          [1, null, 2, 4],
          [null, 4, 1, null],
          [null, 1, null, 3],
          [4, null, 2, null],
        ],
        notes: { "0,0": [2], "0,1": [3, 2], "0,2": [3], "1,0": [3, 2], "1,3": [] },
      },
    });
    expect(out1.status).toBe("in_progress");
    expect((st1 as { notes?: Record<string, number[]> }).notes).toEqual({
      "0,1": [2, 3],
      "1,0": [2, 3],
    });

    const [st2, chk] = applyPlayAction("mini_sudoku", p, sol, st1, { action: "check" });
    expect(chk.wrongCells).toEqual(["0,2"]);

    const [st3, hint] = applyPlayAction("mini_sudoku", p, sol, st2, { action: "hint" });
    expect(hint.hintsDelta).toBe(1);
    expect((st3 as { grid: Array<Array<number | null>> }).grid[0][1]).toBe(2);
    expect((st3 as { notes?: Record<string, number[]> }).notes).toEqual({ "1,0": [2, 3] });

    const [resetSt, resetOut] = applyPlayAction("mini_sudoku", p, sol, st3, { action: "reset" });
    expect((resetSt as { notes?: Record<string, number[]> }).notes).toBeUndefined();
    expect((resetOut.previousStateData as { notes?: Record<string, number[]> }).notes).toEqual({
      "1,0": [2, 3],
    });

    // Invalid notes rejected
    for (const bad of [
      { grid: p.givens, notes: { "00,1": [2] } },
      { grid: p.givens, notes: { "4,0": [2] } },
      { grid: p.givens, notes: { "0,1": [0] } },
      { grid: p.givens, notes: { "0,1": [5] } },
      { grid: p.givens, notes: { "0,1": [2, 2] } },
      { grid: p.givens, extraField: true },
    ]) {
      expect(() =>
        applyPlayAction("mini_sudoku", p, sol, resetSt, { action: "save_state", stateData: bad }),
      ).toThrow(PlayError);
    }

    // Corrupt persisted state rejected by validateStateForPuzzle
    expect(validateStateForPuzzle("mini_sudoku", p, {})).toBeNull();
  });

  it("kenken: uniqueness, disconnected cage rejection, fixed '=' protection, and notes", () => {
    const p = {
      size: 3,
      cages: [
        { target: 3, op: "+", cells: [[0, 0], [0, 1]] },
        { target: 3, op: "=", cells: [[0, 2]] },
        { target: 6, op: "*", cells: [[1, 0], [2, 0]] },
        { target: 2, op: "-", cells: [[1, 1], [1, 2]] },
        { target: 3, op: "+", cells: [[2, 1], [2, 2]] },
      ],
    };
    const s = { grid: [[1, 2, 3], [2, 3, 1], [3, 1, 2]] };
    expect(verifyPuzzle("kenken", "easy", p, s)).toEqual([]);

    const bad = structuredClone(p);
    bad.cages[0].cells = [[0, 0], [1, 1]];
    expect(verifyPuzzle("kenken", "easy", bad, s).some((e) => e.code === "disconnected_cage")).toBe(
      true,
    );

    // Rejects all-'=' fixed KenKen grids with zero editable cells
    const allFixed = {
      size: 3,
      cages: s.grid.flatMap((row, r) =>
        row.map((val, c) => ({ target: val, op: "=", cells: [[r, c]] })),
      ),
    };
    expect(verifyPuzzle("kenken", "easy", allFixed, s).some((e) => e.code === "no_blanks")).toBe(
      true,
    );

    const st0 = initialState("kenken", p);
    expect(() =>
      applyPlayAction("kenken", p, s, st0, {
        action: "save_state",
        stateData: { grid: [[null, null, 1], [null, null, null], [null, null, null]] },
      }),
    ).toThrow(PlayError);

    const [, win] = applyPlayAction("kenken", p, s, st0, {
      action: "save_state",
      stateData: { grid: s.grid },
    });
    expect(win.status).toBe("solved");
  });

  it("crossmath: uniqueness, adjacent-number merge rejection, hint eviction", () => {
    const p = {
      rows: 5,
      cols: 5,
      grid: [
        ["", "+", "", "=", "10"],
        ["*", null, "-", null, null],
        ["2", null, "2", null, null],
        ["=", null, "=", null, null],
        ["6", "+", "", "=", "11"],
      ],
      tiles: ["3", "5", "7"],
    };
    const s = { values: { "0,0": "3", "0,2": "7", "4,2": "5" } };
    expect(verifyPuzzle("crossmath", "easy", p, s)).toEqual([]);

    const bad = structuredClone(p);
    bad.grid[2][1] = "9";
    expect(verifyPuzzle("crossmath", "easy", bad, s).some((e) => e.code === "invalid_equation_run")).toBe(
      true,
    );

    const [st1] = applyPlayAction("crossmath", p, s, initialState("crossmath", p), {
      action: "save_state",
      stateData: { values: { "0,2": "3" } },
    });
    const [st2, hint] = applyPlayAction("crossmath", p, s, st1, { action: "hint" });
    expect(hint.hintsDelta).toBe(1);
    expect((st2 as { values: Record<string, string> }).values).toEqual({ "0,0": "3" });
  });

  it("no_touch: rejects collinear edges, enforces unique placements, relocates hint, supports notes", () => {
    const nodes = Array.from({ length: 9 }, (_, i) => ({
      id: i,
      x: (i % 3) * 2,
      y: Math.floor(i / 3) * 2,
      given: i === 0 ? 1 : i === 2 ? 9 : null,
    }));
    const badCollinear = {
      nodes,
      edges: [[0, 2], [0, 3], [1, 4], [2, 5], [3, 4], [4, 5], [3, 6], [4, 7], [5, 8]],
    };
    const sol = { values: [1, 5, 9, 4, 8, 2, 7, 3, 6] };
    expect(
      verifyPuzzle("no_touch", "easy", badCollinear, sol).some((e) => e.code === "collinear_edge"),
    ).toBe(true);

    const p = {
      nodes: Array.from({ length: 9 }, (_, i) => ({
        id: i,
        x: (i % 3) * 3,
        y: Math.floor(i / 3) * 3,
        given: i === 0 ? 1 : null,
      })),
      edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8]],
    };
    const [st1] = applyPlayAction("no_touch", p, sol, initialState("no_touch", p), {
      action: "save_state",
      stateData: {
        values: [1, null, 5, null, null, null, null, null, null],
        notes: { "0": [2], "1": [9, 5], "2": [9], "3": [5, 4] },
      },
    });
    expect((st1 as { notes?: Record<string, number[]> }).notes).toEqual({
      "1": [5, 9],
      "3": [4, 5],
    });
    const [st2] = applyPlayAction("no_touch", p, sol, st1, { action: "hint" });
    expect((st2 as { values: Array<number | null> }).values[1]).toBe(5);
    expect((st2 as { values: Array<number | null> }).values[2]).toBeNull();
    expect((st2 as { notes?: Record<string, number[]> }).notes).toEqual({ "3": [4, 5] });
  });

  it("equation_search: reverse drag selection and remaining-target hint", () => {
    const grid = ["3+4=7", "*921-", "2568+", "=1034", "6+2=8"].map((r) => [...r]);
    const p = { rows: 5, cols: 5, grid, targets: [7, 6, 8] };
    const s = {
      equations: [
        { text: "3+4=7", start: [0, 0], end: [0, 4] },
        { text: "3*2=6", start: [0, 0], end: [4, 0] },
        { text: "6+2=8", start: [4, 0], end: [4, 4] },
      ],
    };
    expect(verifyPuzzle("equation_search", "easy", p, s)).toEqual([]);

    const [st1, out1] = applyPlayAction("equation_search", p, s, initialState("equation_search", p), {
      action: "select_line",
      start: [0, 4],
      end: [0, 0],
    });
    expect(out1.status).toBe("in_progress");
    expect((st1 as { found: Array<{ text: string }> }).found[0].text).toBe("3+4=7");

    const [, hintOut] = applyPlayAction("equation_search", p, s, st1, { action: "hint" });
    expect(hintOut.hintMessage?.includes("= 6") || hintOut.hintMessage?.includes("= 8")).toBe(true);
  });

  it("digits: strict replay rejects invalid/trailing steps and supports commutative hint", () => {
    const p = { numbers: [2, 3, 5, 7, 11, 25], target: 230 };
    const s = {
      steps: [
        { left: 5, op: "-", right: 0 },
        { left: 3, op: "+", right: 1 },
        { left: 6, op: "*", right: 7 },
      ],
    };
    expect(verifyPuzzle("digits", "medium", p, s)).toEqual([]);

    // Trailing step rejected strictly
    const trailing = {
      steps: [...s.steps, { left: 2, op: "+", right: 4 }],
    };
    expect(verifyPuzzle("digits", "medium", p, trailing).length).toBeGreaterThan(0);
    expect(() =>
      applyPlayAction("digits", p, s, initialState("digits", p), {
        action: "save_state",
        stateData: trailing,
      }),
    ).toThrow(PlayError);

    // Non-positive subtraction and inexact division rejected
    expect(replayDigitsStrict(p, [{ left: 0, op: "-", right: 2 }]).ok).toBe(false);
    expect(replayDigitsStrict(p, [{ left: 3, op: "/", right: 0 }]).ok).toBe(false);

    // Commutative prefix hint completes solve
    const p2 = { numbers: [5, 5, 2, 3, 4, 10], target: 100 };
    const s2 = {
      steps: [
        { left: 0, op: "+", right: 1 },
        { left: 6, op: "*", right: 5 },
      ],
    };
    const [next, out] = applyPlayAction("digits", p2, s2, { steps: [{ left: 1, op: "+", right: 0 }] }, {
      action: "hint",
    });
    expect(out.status).toBe("solved");
    expect((next as { steps: unknown[] }).steps).toHaveLength(2);

    // Reordering puzzle numbers invalidates incompatible saved step indices
    const reordered = { numbers: [25, 11, 7, 5, 3, 2], target: 230 };
    expect(validateStateForPuzzle("digits", reordered, { steps: [{ left: 5, op: "-", right: 0 }] })).toBeNull();
  });

  it("digits: close-enough banking (1-25), upgrades, preservation across actions, and exact/reveal locking", () => {
    const p = { numbers: [2, 4, 5, 8, 12, 20], target: 104 };
    const s = {
      steps: [
        { left: 5, op: "*", right: 2 }, // 20 * 5 = 100 (id 6)
        { left: 6, op: "+", right: 1 }, // 100 + 4 = 104 (id 7)
      ],
    };

    // Cannot bank before producing a derived tile within 25
    expect(() =>
      applyPlayAction("digits", p, s, { steps: [] }, { action: "submit_close" }),
    ).toThrow(PlayError);

    // 12 * 8 = 96 (8 under -> 2 stars) and 20 * 4 = 80 (24 under -> 1 star)
    const [afterOneStarMove] = applyPlayAction("digits", p, s, { steps: [] }, {
      action: "save_state",
      stateData: { steps: [{ left: 5, op: "*", right: 1 }] }, // 20 * 4 = 80 (24 under)
    });
    const [banked1, out1] = applyPlayAction("digits", p, s, afterOneStarMove, {
      action: "submit_close",
    });
    expect(out1.status).toBe("solved");
    expect(banked1).toEqual({
      steps: [{ left: 5, op: "*", right: 1 }],
      bankedValue: 80,
    });

    // Rejects banking equal or worse distance
    expect(() =>
      applyPlayAction("digits", p, s, banked1, { action: "submit_close" }),
    ).toThrow(PlayError);

    // Rejects client-supplied bankedValue through save_state
    expect(() =>
      applyPlayAction("digits", p, s, banked1, {
        action: "save_state",
        stateData: { steps: [], bankedValue: 103 },
      }),
    ).toThrow(PlayError);

    // Reset preserves bankedValue and keeps solved status
    const [afterReset, resetOut] = applyPlayAction("digits", p, s, banked1, { action: "reset" });
    expect(resetOut.status).toBe("solved");
    expect(afterReset).toEqual({ steps: [], bankedValue: 80 });
    expect(resetOut.previousStateData).toEqual({ steps: [{ left: 5, op: "*", right: 1 }] });

    // Hint preserves bankedValue when not yet exact
    const [afterHint, hintOut] = applyPlayAction("digits", p, s, afterReset, { action: "hint" });
    expect(hintOut.status).toBe("solved");
    expect(afterHint).toEqual({
      steps: [{ left: 5, op: "*", right: 2 }], // 20 * 5 = 100 (4 under -> 2 stars)
      bankedValue: 80,
    });

    // Upgrading banked score to strictly closer 2-star tile (100, 4 under)
    const [banked2, out2] = applyPlayAction("digits", p, s, afterHint, {
      action: "submit_close",
    });
    expect(out2.status).toBe("solved");
    expect(banked2).toEqual({
      steps: [{ left: 5, op: "*", right: 2 }],
      bankedValue: 100,
    });

    // Reveal after banking sets revealed: true and preserves banked solve
    const [revealed, revOut] = applyPlayAction("digits", p, s, banked2, { action: "give_up" });
    expect(revOut.status).toBe("solved");
    expect(revealed).toEqual({
      steps: [{ left: 5, op: "*", right: 2 }],
      bankedValue: 100,
      revealed: true,
    });

    // Reaching exact clears bankedValue
    const [exactState, exactOut] = applyPlayAction("digits", p, s, banked2, {
      action: "save_state",
      stateData: { steps: s.steps },
    });
    expect(exactOut.status).toBe("solved");
    expect(exactState).toEqual({ steps: s.steps });

    // Validation rejects out-of-range bankedValue, exact bankedValue, and revealed without bank
    expect(validateStateForPuzzle("digits", p, { steps: [], bankedValue: 78 })).toBeNull();
    expect(validateStateForPuzzle("digits", p, { steps: [], bankedValue: 104 })).toBeNull();
    expect(validateStateForPuzzle("digits", p, { steps: s.steps, bankedValue: 100 })).toBeNull();
    expect(validateStateForPuzzle("digits", p, { steps: [], revealed: true })).toBeNull();

    // Star cutoff boundaries (0, 1, 10, 11, 25, 26) and banking at exact distance 25 vs 26
    expect(
      [-1, 0, 1, 10, 11, 25, 26].map((d) => [d, digitsStarsForDistance(d)]),
    ).toEqual([
      [-1, 0],
      [0, 3],
      [1, 2],
      [10, 2],
      [11, 1],
      [25, 1],
      [26, 0],
    ]);

    const p25 = { numbers: [2, 4, 5, 8, 12, 20], target: 105 };
    const [b25] = applyPlayAction("digits", p25, s, { steps: [{ left: 5, op: "*", right: 1 }] }, {
      action: "submit_close",
    }); // 20 * 4 = 80 (distance 25 -> accepted)
    expect(b25).toEqual({ steps: [{ left: 5, op: "*", right: 1 }], bankedValue: 80 });

    const p26 = { numbers: [2, 4, 5, 8, 12, 20], target: 106 };
    expect(() =>
      applyPlayAction("digits", p26, s, { steps: [{ left: 5, op: "*", right: 1 }] }, {
        action: "submit_close",
      }),
    ).toThrow(PlayError); // distance 26 -> rejected

    // Multi-candidate derived tile selection: ignores closer starting tile, breaks equidistant ties toward newest
    const pTie = { numbers: [4, 6, 8, 10, 15, 99], target: 100 }; // starting tile 99 is distance 1 (must be ignored)
    const tieSteps = [
      { left: 3, op: "*" as const, right: 2 }, // 10 * 8 = 80 (id 6, dist 20)
      { left: 4, op: "*" as const, right: 1 }, // 15 * 6 = 90 (id 7, dist 10)
    ];
    const tieReplay = replayDigitsStrict(pTie, tieSteps);
    expect(tieReplay.ok).toBe(true);
    if (tieReplay.ok) {
      expect(closestActiveDerivedValue(pTie, tieReplay.value.tiles)).toEqual({
        value: 90,
        distance: 10,
        stars: 2,
      });
    }
    const equidistantSlots = [
      { id: 0, value: 99, isDerived: false },
      { id: 6, value: 95, isDerived: true },
      { id: 7, value: 105, isDerived: true },
    ];
    expect(closestDerivedTile(equidistantSlots, 100)?.tile.value).toBe(105);
    expect(
      closestActiveDerivedValue(pTie, [99, null, null, null, null, null, 95, 105])?.value,
    ).toBe(105);
  });

  it("make_1: difficulty counts, precedence, rational sqrt, overflow, and alternate solve", () => {
    const p = { numbers: [4, 6, 8, 10] };
    const s = { expression: "(10 - 8) / (6 - 4)" };
    expect(verifyPuzzle("make_1", "easy", p, s)).toEqual([]);
    expect(verifyPuzzle("make_1", "hard", p, s).length).toBeGreaterThan(0);

    const pPow = { numbers: [2, 2, 3, 8] };
    const lexPow = lexMake1Expression("2 ^ 3 ^ 2 / 8");
    expect(lexPow.ok).toBe(true);
    if (lexPow.ok) {
      expect(evaluateMake1Tokens(pPow, lexPow.value)).toEqual({ ok: true, value: Rat.fromInt(64) });
    }

    const pRat = { numbers: [2, 2, 4, 9] };
    const lexRat = lexMake1Expression("sqrt(9 / 4) * 2 - 2");
    expect(lexRat.ok).toBe(true);
    if (lexRat.ok) {
      expect(evaluateMake1Tokens(pRat, lexRat.value)).toEqual({ ok: true, value: Rat.fromInt(1) });
    }

    const pOverflow = { numbers: [10, 10, 10, 10] };
    const lexOv = lexMake1Expression("10! ^ 10 / 10! ^ 10");
    expect(lexOv.ok).toBe(true);
    if (lexOv.ok) {
      const ovRes = evaluateMake1Tokens(pOverflow, lexOv.value);
      expect(ovRes.ok).toBe(false);
      if (!ovRes.ok) expect(ovRes.error).toContain("128-bit");
    }

    const [, win] = applyPlayAction("make_1", p, s, initialState("make_1", p), {
      action: "save_state",
      stateData: { tokens: ["(", "10", "-", "6", ")", "/", "(", "8", "-", "4", ")"] },
    });
    expect(win.status).toBe("solved");
  });

  it("pins deterministic 16-char IDs on fixed fixtures and verifies every puzzle in puzzles/*.json", () => {
    const fixedFixtures: Array<{
      gameType: (typeof ALL_GAME_TYPES)[number];
      puzzleData: unknown;
      solutionData: unknown;
      expectedId: string;
    }> = [
      {
        gameType: "nerdle",
        puzzleData: { length: 6, maxGuesses: 6 },
        solutionData: { equation: "9+8=17" },
        expectedId: "3aeb7ebb224c4b2f",
      },
      {
        gameType: "crossmath",
        puzzleData: {
          rows: 5,
          cols: 5,
          grid: [
            ["", "+", "", "=", "10"],
            ["*", null, "-", null, null],
            ["2", null, "2", null, null],
            ["=", null, "=", null, null],
            ["6", "+", "", "=", "11"],
          ],
          tiles: ["3", "5", "7"],
        },
        solutionData: { values: { "0,0": "3", "0,2": "7", "4,2": "5" } },
        expectedId: sha256Hex(
          'crossmath\0{"cols":5,"grid":[["","+","","=","10"],["*",null,"-",null,null],["2",null,"2",null,null],["=",null,"=",null,null],["6","+","","=","11"]],"rows":5,"tiles":["3","5","7"]}\0{"values":{"0,0":"3","0,2":"7","4,2":"5"}}',
        ).slice(0, 16),
      },
      {
        gameType: "no_touch",
        puzzleData: {
          nodes: Array.from({ length: 9 }, (_, i) => ({
            id: i,
            x: i % 3,
            y: Math.floor(i / 3),
            given: i === 0 ? 1 : null,
          })),
          edges: [[0, 1], [1, 2]],
        },
        solutionData: { values: [1, 5, 9, 4, 8, 2, 7, 3, 6] },
        expectedId: sha256Hex(
          'no_touch\0{"edges":[[0,1],[1,2]],"nodes":[{"given":1,"id":0,"x":0,"y":0},{"given":null,"id":1,"x":1,"y":0},{"given":null,"id":2,"x":2,"y":0},{"given":null,"id":3,"x":0,"y":1},{"given":null,"id":4,"x":1,"y":1},{"given":null,"id":5,"x":2,"y":1},{"given":null,"id":6,"x":0,"y":2},{"given":null,"id":7,"x":1,"y":2},{"given":null,"id":8,"x":2,"y":2}]}\0{"values":[1,5,9,4,8,2,7,3,6]}',
        ).slice(0, 16),
      },
      {
        gameType: "equation_search",
        puzzleData: { rows: 5, cols: 5, grid: [["1"]], targets: [8, 6] },
        solutionData: { equations: [{ text: "3+3=6", start: [0, 0], end: [0, 4] }] },
        expectedId: sha256Hex(
          'equation_search\0{"cols":5,"grid":[["1"]],"rows":5,"targets":[6,8]}\0{"equations":[{"end":[0,4],"start":[0,0],"text":"3+3=6"}]}',
        ).slice(0, 16),
      },
      {
        gameType: "kenken",
        puzzleData: {
          size: 3,
          cages: [{ target: 3, op: "=", cells: [[0, 0]] }],
        },
        solutionData: { grid: [[3]] },
        expectedId: sha256Hex(
          'kenken\0{"cages":[{"cells":[[0,0]],"op":"=","target":3}],"size":3}\0{"grid":[[3]]}',
        ).slice(0, 16),
      },
      {
        gameType: "mini_sudoku",
        puzzleData: { size: 4, givens: [[1, null, null, 4]] },
        solutionData: { grid: [[1, 2, 3, 4]] },
        expectedId: sha256Hex(
          'mini_sudoku\0{"givens":[[1,null,null,4]],"size":4}\0{"grid":[[1,2,3,4]]}',
        ).slice(0, 16),
      },
      {
        gameType: "digits",
        puzzleData: { numbers: [2, 3, 5, 7, 11, 25], target: 230 },
        solutionData: { steps: [{ left: 5, op: "-", right: 0 }] },
        expectedId: sha256Hex('digits\0{"numbers":[2,3,5,7,11,25],"target":230}\0null').slice(0, 16),
      },
      {
        gameType: "make_1",
        puzzleData: { numbers: [10, 8, 6, 4] },
        solutionData: { expression: "(10 - 8) / (6 - 4)" },
        expectedId: sha256Hex('make_1\0{"numbers":[4,6,8,10]}\0null').slice(0, 16),
      },
    ];

    for (const fx of fixedFixtures) {
      const id = sha256Hex(fingerprintPayload(fx.gameType, fx.puzzleData, fx.solutionData)).slice(
        0,
        16,
      );
      expect(id, `pinned ID drift for ${fx.gameType}`).toBe(fx.expectedId);
    }

    const seenIds = new Set<string>();
    const seenDedupe = new Set<string>();
    let total = 0;

    for (const gt of ALL_GAME_TYPES) {
      const filePath = resolve(process.cwd(), "puzzles", `${gt}.json`);
      const items = JSON.parse(readFileSync(filePath, "utf8")) as Array<{
        difficulty: Difficulty;
        title?: string;
        puzzleData: unknown;
        solutionData: unknown;
      }>;
      expect(items.length).toBeGreaterThan(0);

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const errors = verifyPuzzle(gt, item.difficulty, item.puzzleData, item.solutionData);
        expect(errors, `puzzles/${gt}.json[${i}] failed verification`).toEqual([]);
        const id = sha256Hex(fingerprintPayload(gt, item.puzzleData, item.solutionData)).slice(0, 16);
        const dedupe = sha256Hex(dedupePayload(gt, item.puzzleData, item.solutionData));
        expect(seenIds.has(id), `duplicate ID for puzzles/${gt}.json[${i}]`).toBe(false);
        expect(seenDedupe.has(dedupe), `duplicate puzzle for puzzles/${gt}.json[${i}]`).toBe(false);
        seenIds.add(id);
        seenDedupe.add(dedupe);

        const init = initialState(gt, item.puzzleData);
        expect(validateStateForPuzzle(gt, item.puzzleData, init)).not.toBeNull();
        total += 1;
      }
    }

    expect(total).toBeGreaterThanOrEqual(ALL_GAME_TYPES.length);
  });
});
