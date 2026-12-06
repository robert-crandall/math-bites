import {
  hasOnlyKeys,
  isPlainObject,
  isSafeInt,
  isSafeNonNegInt,
  PlayError,
  simpleOutcome,
  verifyError,
  type DigitsOp,
  type DigitsPuzzle,
  type DigitsSolution,
  type DigitsState,
  type DigitsStep,
  type PlayAction,
  type PlayOutcome,
  type VerifyError,
} from "./types.ts";

export const NUMBERS_COUNT = 6;
export const MAX_STEPS = 5;
export const MAX_START_NUMBER = 999;
export const MAX_TARGET = 99_999;
export const MAX_INTERMEDIATE = 1_000_000_000_000;

function isDigitsOp(v: unknown): v is DigitsOp {
  return v === "+" || v === "-" || v === "*" || v === "/";
}

function isCommutative(op: DigitsOp): boolean {
  return op === "+" || op === "*";
}

function opDisplaySymbol(op: DigitsOp): string {
  switch (op) {
    case "+":
      return "+";
    case "-":
      return "−";
    case "*":
      return "×";
    case "/":
      return "÷";
  }
}

export function parseDigitsPuzzle(raw: unknown): DigitsPuzzle | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["numbers", "target"]) !== null) return null;
  if (!Array.isArray(raw.numbers) || !isSafeInt(raw.target)) return null;
  const numbers: number[] = [];
  for (const n of raw.numbers) {
    if (!isSafeInt(n)) return null;
    numbers.push(n);
  }
  return { numbers, target: raw.target };
}

function parseDigitsStep(raw: unknown): DigitsStep | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["left", "op", "right"]) !== null) return null;
  if (!isSafeNonNegInt(raw.left) || !isDigitsOp(raw.op) || !isSafeNonNegInt(raw.right)) {
    return null;
  }
  return { left: raw.left, op: raw.op, right: raw.right };
}

export function parseDigitsSolution(raw: unknown): DigitsSolution | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["steps"]) !== null) return null;
  if (!Array.isArray(raw.steps)) return null;
  const steps: DigitsStep[] = [];
  for (const item of raw.steps) {
    const step = parseDigitsStep(item);
    if (!step) return null;
    steps.push(step);
  }
  return { steps };
}

export function parseDigitsState(raw: unknown, puzzle: DigitsPuzzle): DigitsState | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["steps"]) !== null) return null;
  const steps: DigitsStep[] = [];
  if (raw.steps !== undefined) {
    if (!Array.isArray(raw.steps)) return null;
    for (const item of raw.steps) {
      const step = parseDigitsStep(item);
      if (!step) return null;
      steps.push(step);
    }
  }
  const replay = replayDigitsStrict(puzzle, steps);
  if (!replay.ok) return null;
  return { steps };
}

export interface ReplayedStep {
  leftVal: number;
  op: DigitsOp;
  rightVal: number;
  result: number;
}

export interface ReplayOutcome {
  tiles: Array<number | null>;
  replayed: ReplayedStep[];
  reachedTarget: boolean;
}

export function evalDigitsStepStrict(
  a: number,
  op: DigitsOp,
  b: number,
): { ok: true; value: number } | { ok: false; error: string } {
  let bigRes: bigint;
  const ba = BigInt(a);
  const bb = BigInt(b);
  switch (op) {
    case "+":
      bigRes = ba + bb;
      break;
    case "-": {
      bigRes = ba - bb;
      if (bigRes <= 0n) {
        return {
          ok: false,
          error: `subtraction ${a} - ${b} must produce a positive whole number`,
        };
      }
      break;
    }
    case "*":
      bigRes = ba * bb;
      break;
    case "/":
      if (bb <= 0n || ba % bb !== 0n) {
        return {
          ok: false,
          error: `division ${a} / ${b} must be an exact whole number`,
        };
      }
      bigRes = ba / bb;
      break;
  }
  if (bigRes <= 0n) {
    return { ok: false, error: "intermediate result must be a positive whole number" };
  }
  if (bigRes > BigInt(MAX_INTERMEDIATE)) {
    return {
      ok: false,
      error: `intermediate result ${bigRes.toString()} exceeds limit (${MAX_INTERMEDIATE})`,
    };
  }
  return { ok: true, value: Number(bigRes) };
}

export function replayDigitsStrict(
  puzzle: DigitsPuzzle,
  steps: readonly DigitsStep[],
): { ok: true; value: ReplayOutcome } | { ok: false; stepIndex: number; error: string } {
  if (steps.length > MAX_STEPS) {
    return {
      ok: false,
      stepIndex: MAX_STEPS,
      error: `Digits allows at most ${MAX_STEPS} steps, got ${steps.length}`,
    };
  }

  const tiles: Array<number | null> = puzzle.numbers.map((n) => n);
  const replayed: ReplayedStep[] = [];
  let reachedTarget = false;

  for (let idx = 0; idx < steps.length; idx += 1) {
    const step = steps[idx];
    if (reachedTarget) {
      return {
        ok: false,
        stepIndex: idx,
        error: "target was already reached on an earlier step; trailing steps are not allowed",
      };
    }
    if (step.left === step.right) {
      return {
        ok: false,
        stepIndex: idx,
        error: `step cannot combine tile ${step.left} with itself`,
      };
    }
    const leftVal = step.left < tiles.length ? tiles[step.left] : null;
    if (leftVal === null || leftVal === undefined) {
      return { ok: false, stepIndex: idx, error: `left tile ${step.left} is not available` };
    }
    const rightVal = step.right < tiles.length ? tiles[step.right] : null;
    if (rightVal === null || rightVal === undefined) {
      return { ok: false, stepIndex: idx, error: `right tile ${step.right} is not available` };
    }

    const evalRes = evalDigitsStepStrict(leftVal, step.op, rightVal);
    if (!evalRes.ok) {
      return { ok: false, stepIndex: idx, error: evalRes.error };
    }

    tiles[step.left] = null;
    tiles[step.right] = null;
    tiles.push(evalRes.value);

    if (evalRes.value === puzzle.target) {
      reachedTarget = true;
    }
    replayed.push({
      leftVal,
      op: step.op,
      rightVal,
      result: evalRes.value,
    });
  }

  return { ok: true, value: { tiles, replayed, reachedTarget } };
}

export function verifyDigits(puzzle: DigitsPuzzle, solution: DigitsSolution): VerifyError[] {
  const errors: VerifyError[] = [];

  if (puzzle.numbers.length !== NUMBERS_COUNT) {
    errors.push(
      verifyError(
        "/puzzleData/numbers",
        "invalid_numbers_count",
        `Digits requires exactly ${NUMBERS_COUNT} starting numbers, got ${puzzle.numbers.length}`,
      ),
    );
  }
  for (let idx = 0; idx < puzzle.numbers.length; idx += 1) {
    const n = puzzle.numbers[idx];
    if (n < 1 || n > MAX_START_NUMBER) {
      errors.push(
        verifyError(
          `/puzzleData/numbers/${idx}`,
          "number_out_of_range",
          `starting number must be in 1..=${MAX_START_NUMBER}, got ${n}`,
        ),
      );
    }
  }
  if (puzzle.target < 1 || puzzle.target > MAX_TARGET) {
    errors.push(
      verifyError(
        "/puzzleData/target",
        "target_out_of_range",
        `target must be in 1..=${MAX_TARGET}, got ${puzzle.target}`,
      ),
    );
  }
  if (puzzle.numbers.includes(puzzle.target)) {
    errors.push(
      verifyError(
        "/puzzleData/target",
        "trivial_target",
        `target ${puzzle.target} is already present in starting numbers`,
      ),
    );
  }
  if (solution.steps.length === 0 || solution.steps.length > MAX_STEPS) {
    errors.push(
      verifyError(
        "/solutionData/steps",
        "invalid_step_count",
        `Digits solution must have 1..=${MAX_STEPS} steps, got ${solution.steps.length}`,
      ),
    );
  }
  if (errors.length > 0) return errors;

  const replay = replayDigitsStrict(puzzle, solution.steps);
  if (replay.ok) {
    if (!replay.value.reachedTarget) {
      errors.push(
        verifyError(
          "/solutionData/steps",
          "target_not_reached",
          `solution steps did not produce target ${puzzle.target}`,
        ),
      );
    }
  } else {
    errors.push(
      verifyError(`/solutionData/steps/${replay.stepIndex}`, "invalid_step", replay.error),
    );
  }

  return errors;
}

export function initialDigitsState(_puzzle: DigitsPuzzle): DigitsState {
  return { steps: [] };
}

function stepMatches(a: DigitsStep, b: DigitsStep): boolean {
  if (a.op !== b.op) return false;
  return (
    (a.left === b.left && a.right === b.right) ||
    (isCommutative(a.op) && a.left === b.right && a.right === b.left)
  );
}

export function applyDigitsAction(
  puzzle: DigitsPuzzle,
  solution: DigitsSolution,
  state: DigitsState,
  action: PlayAction,
): [DigitsState, PlayOutcome] {
  const next: DigitsState = {
    steps: state.steps.map((s) => ({ ...s })),
  };

  switch (action.action) {
    case "save_state": {
      const raw = action.stateData;
      if (!isPlainObject(raw) || hasOnlyKeys(raw, ["steps"]) !== null) {
        throw PlayError.badRequest("invalid digits state");
      }
      const steps: DigitsStep[] = [];
      if (raw.steps !== undefined) {
        if (!Array.isArray(raw.steps)) {
          throw PlayError.badRequest("invalid digits state");
        }
        for (const item of raw.steps) {
          const step = parseDigitsStep(item);
          if (!step) throw PlayError.badRequest("invalid digits state");
          steps.push(step);
        }
      }
      const replay = replayDigitsStrict(puzzle, steps);
      if (!replay.ok) {
        throw PlayError.badRequest(replay.error);
      }
      return [{ steps }, simpleOutcome(replay.value.reachedTarget ? "solved" : "in_progress")];
    }
    case "hint": {
      const onWitnessPath =
        next.steps.length < solution.steps.length &&
        next.steps.every((s, idx) => stepMatches(s, solution.steps[idx]));

      if (onWitnessPath) {
        next.steps.push({ ...solution.steps[next.steps.length] });
        const replay = replayDigitsStrict(puzzle, next.steps);
        if (!replay.ok) {
          throw PlayError.badRequest(replay.error);
        }
        const last = replay.value.replayed[replay.value.replayed.length - 1];
        const out = simpleOutcome(replay.value.reachedTarget ? "solved" : "in_progress");
        out.hintsDelta = 1;
        out.hintMessage = `Combined ${last.leftVal} ${opDisplaySymbol(last.op)} ${last.rightVal} = ${last.result}`;
        return [next, out];
      }

      const witnessReplay = replayDigitsStrict(puzzle, solution.steps);
      if (!witnessReplay.ok) {
        throw PlayError.badRequest(witnessReplay.error);
      }
      const first = witnessReplay.value.replayed[0];
      const out = simpleOutcome("in_progress");
      out.hintsDelta = 1;
      out.hintMessage = `Restart clue: try ${first.leftVal} ${opDisplaySymbol(first.op)} ${first.rightVal} = ${first.result}`;
      return [next, out];
    }
    case "reset": {
      const prev: DigitsState = { steps: state.steps.map((s) => ({ ...s })) };
      const out = simpleOutcome("in_progress");
      out.previousStateData = prev;
      return [initialDigitsState(puzzle), out];
    }
    case "give_up":
      return [next, simpleOutcome("given_up")];
    default:
      throw PlayError.badRequest("unsupported action for digits");
  }
}
