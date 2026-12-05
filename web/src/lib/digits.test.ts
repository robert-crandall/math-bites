import { describe, expect, it } from "vitest";
import { evalDigitsStep, replayDigits } from "./digits";
import type { DigitsPuzzle } from "./games";

describe("digits replay helper", () => {
  const puzzle: DigitsPuzzle = {
    numbers: [2, 3, 5, 7, 11, 25],
    target: 230,
  };

  it("replays valid merges into deterministic IDs and stable slots", () => {
    const res = replayDigits(puzzle, [
      { left: 5, op: "-", right: 0 }, // 25 - 2 = 23 (id 6 in slot 0)
      { left: 3, op: "+", right: 1 }, // 7 + 3 = 10 (id 7 in slot 1)
      { left: 6, op: "*", right: 7 }, // 23 * 10 = 230 (id 8 in slot 1)
    ]);
    expect(res.reachedTarget).toBe(true);
    expect(res.history.map((h) => h.result)).toEqual([23, 10, 230]);
    expect(res.slots[0]).toBeNull();
    expect(res.slots[1]).toEqual({ id: 8, value: 230, isDerived: true });
    expect(res.slots[5]).toBeNull();
  });

  it("rejects non-positive subtraction and non-exact division", () => {
    expect(evalDigitsStep(5, "-", 5).ok).toBe(false);
    expect(evalDigitsStep(3, "-", 7).ok).toBe(false);
    expect(evalDigitsStep(7, "/", 2).ok).toBe(false);
    expect(evalDigitsStep(16, "/", 8)).toEqual({ ok: true, value: 2 });
  });
});
