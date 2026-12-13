import {
  DIGITS_CLOSE_ONE_STAR,
  DIGITS_CLOSE_TWO_STARS,
  digitsStarsForDistance,
  digitsTierLabel,
  formatDigitsDiff,
  formatDigitsStars,
  type DigitsStars,
} from "../puzzles";
import type { DigitsOp, DigitsPuzzle, DigitsStep } from "./games";

export {
  DIGITS_CLOSE_ONE_STAR,
  DIGITS_CLOSE_TWO_STARS,
  digitsStarsForDistance,
  digitsTierLabel,
  formatDigitsDiff,
  formatDigitsStars,
  type DigitsStars,
};

export const DIGITS_MAX_STEPS = 5;
export const DIGITS_MAX_INTERMEDIATE = 1_000_000_000_000;

export interface DigitsSlotTile {
  id: number;
  value: number;
  isDerived: boolean;
}

export function closestDerivedSlot(
  slots: ReadonlyArray<DigitsSlotTile | null>,
  target: number,
): { tile: DigitsSlotTile; distance: number; stars: DigitsStars } | null {
  let best: { tile: DigitsSlotTile; distance: number; stars: DigitsStars } | null = null;
  for (const slot of slots) {
    if (!slot || !slot.isDerived) continue;
    const distance = Math.abs(slot.value - target);
    if (!best || distance < best.distance || (distance === best.distance && slot.id > best.tile.id)) {
      best = {
        tile: slot,
        distance,
        stars: digitsStarsForDistance(distance),
      };
    }
  }
  return best;
}

export interface ReplayedDigitsStep {
  stepIndex: number;
  leftId: number;
  leftVal: number;
  op: DigitsOp;
  rightId: number;
  rightVal: number;
  resultId: number;
  result: number;
}

export interface DigitsReplay {
  slots: Array<DigitsSlotTile | null>;
  history: ReplayedDigitsStep[];
  reachedTarget: boolean;
  lastResultId: number | null;
}

export function evalDigitsStep(
  a: number,
  op: DigitsOp,
  b: number,
): { ok: true; value: number } | { ok: false; error: string } {
  let value: number;
  switch (op) {
    case "+":
      value = a + b;
      break;
    case "-":
      value = a - b;
      if (value <= 0) {
        return { ok: false, error: "Result must be a positive whole number" };
      }
      break;
    case "*":
      value = a * b;
      break;
    case "/":
      if (b <= 0 || a % b !== 0) {
        return { ok: false, error: "Division must be exact (whole number)" };
      }
      value = a / b;
      break;
  }
  if (!Number.isSafeInteger(value) || value <= 0) {
    return { ok: false, error: "Result must be a positive whole number" };
  }
  if (value > DIGITS_MAX_INTERMEDIATE) {
    return { ok: false, error: "Intermediate result is too large" };
  }
  return { ok: true, value };
}

export function replayDigits(puzzle: DigitsPuzzle, steps: DigitsStep[]): DigitsReplay {
  const slots: Array<DigitsSlotTile | null> = puzzle.numbers.map((value, idx) => ({
    id: idx,
    value,
    isDerived: false,
  }));
  const tileSlot = new Map<number, number>();
  puzzle.numbers.forEach((_, idx) => tileSlot.set(idx, idx));

  const history: ReplayedDigitsStep[] = [];
  let reachedTarget = false;
  let lastResultId: number | null = null;

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (reachedTarget) break;
    if (step.left === step.right) break;
    const leftSlot = tileSlot.get(step.left);
    const rightSlot = tileSlot.get(step.right);
    if (leftSlot === undefined || rightSlot === undefined) break;
    const leftTile = slots[leftSlot];
    const rightTile = slots[rightSlot];
    if (!leftTile || !rightTile) break;

    const evalRes = evalDigitsStep(leftTile.value, step.op, rightTile.value);
    if (!evalRes.ok) break;

    const resultId = puzzle.numbers.length + i;
    slots[leftSlot] = null;
    slots[rightSlot] = {
      id: resultId,
      value: evalRes.value,
      isDerived: true,
    };
    tileSlot.delete(step.left);
    tileSlot.delete(step.right);
    tileSlot.set(resultId, rightSlot);

    if (evalRes.value === puzzle.target) {
      reachedTarget = true;
    }
    lastResultId = resultId;
    history.push({
      stepIndex: i,
      leftId: step.left,
      leftVal: leftTile.value,
      op: step.op,
      rightId: step.right,
      rightVal: rightTile.value,
      resultId,
      result: evalRes.value,
    });
  }

  return { slots, history, reachedTarget, lastResultId };
}
