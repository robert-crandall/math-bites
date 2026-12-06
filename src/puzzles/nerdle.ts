import { evaluateEquationStr } from "./expr.ts";
import {
  hasOnlyKeys,
  isPlainObject,
  isSafeNonNegInt,
  PlayError,
  simpleOutcome,
  verifyError,
  type NerdleGuessRow,
  type NerdleMark,
  type NerdlePuzzle,
  type NerdleSolution,
  type NerdleState,
  type PlayAction,
  type PlayOutcome,
  type VerifyError,
} from "./types.ts";

export function parseNerdlePuzzle(raw: unknown): NerdlePuzzle | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["length", "maxGuesses"]) !== null) return null;
  if (!isSafeNonNegInt(raw.length) || !isSafeNonNegInt(raw.maxGuesses)) return null;
  return { length: raw.length, maxGuesses: raw.maxGuesses };
}

export function parseNerdleSolution(raw: unknown): NerdleSolution | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["equation"]) !== null) return null;
  if (typeof raw.equation !== "string") return null;
  return { equation: raw.equation };
}

export function parseNerdleState(raw: unknown, puzzle: NerdlePuzzle): NerdleState | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["guesses", "revealedHints"]) !== null) return null;
  const guesses: NerdleGuessRow[] = [];
  if (raw.guesses !== undefined) {
    if (!Array.isArray(raw.guesses)) return null;
    for (const row of raw.guesses) {
      if (!isPlainObject(row) || hasOnlyKeys(row, ["guess", "marks"]) !== null) return null;
      if (typeof row.guess !== "string" || !Array.isArray(row.marks)) return null;
      if (row.guess.length !== puzzle.length || row.marks.length !== puzzle.length) return null;
      const marks: NerdleMark[] = [];
      for (const m of row.marks) {
        if (m !== "correct" && m !== "present" && m !== "absent") return null;
        marks.push(m);
      }
      guesses.push({ guess: row.guess, marks });
    }
  }
  const revealedHints: Record<string, string> = {};
  if (raw.revealedHints !== undefined) {
    if (!isPlainObject(raw.revealedHints)) return null;
    for (const [k, v] of Object.entries(raw.revealedHints)) {
      const idx = Number(k);
      if (
        !Number.isInteger(idx) ||
        idx < 0 ||
        idx >= puzzle.length ||
        String(idx) !== k ||
        typeof v !== "string" ||
        v.length !== 1
      ) {
        return null;
      }
      revealedHints[k] = v;
    }
  }
  return { guesses, revealedHints };
}

export function verifyNerdle(puzzle: NerdlePuzzle, solution: NerdleSolution): VerifyError[] {
  const errors: VerifyError[] = [];
  if (puzzle.length < 6 || puzzle.length > 8) {
    errors.push(
      verifyError(
        "/puzzleData/length",
        "invalid_length",
        `length must be between 6 and 8, got ${puzzle.length}`,
      ),
    );
  }
  if (puzzle.maxGuesses < 4 || puzzle.maxGuesses > 8) {
    errors.push(
      verifyError(
        "/puzzleData/maxGuesses",
        "invalid_max_guesses",
        `maxGuesses must be between 4 and 8, got ${puzzle.maxGuesses}`,
      ),
    );
  }
  if (solution.equation.length !== puzzle.length) {
    errors.push(
      verifyError(
        "/solutionData/equation",
        "equation_length_mismatch",
        `equation '${solution.equation}' has length ${solution.equation.length}, expected ${puzzle.length}`,
      ),
    );
  }
  const evalRes = evaluateEquationStr(solution.equation);
  if (!evalRes.ok) {
    errors.push(verifyError("/solutionData/equation", "invalid_equation", evalRes.error));
  }
  return errors;
}

export function initialNerdleState(_puzzle: NerdlePuzzle): NerdleState {
  return { guesses: [], revealedHints: {} };
}

/** Two-pass green-then-yellow scoring so duplicate characters are counted accurately. */
export function scoreNerdleGuess(guess: string, target: string): NerdleMark[] {
  const marks: NerdleMark[] = Array(guess.length).fill("absent");
  const remaining = new Map<string, number>();

  for (let i = 0; i < guess.length; i += 1) {
    if (i < target.length && guess[i] === target[i]) {
      marks[i] = "correct";
    } else if (i < target.length) {
      remaining.set(target[i], (remaining.get(target[i]) ?? 0) + 1);
    }
  }

  for (let i = 0; i < guess.length; i += 1) {
    if (marks[i] === "correct") continue;
    const count = remaining.get(guess[i]) ?? 0;
    if (count > 0) {
      marks[i] = "present";
      remaining.set(guess[i], count - 1);
    }
  }
  return marks;
}

export function applyNerdleAction(
  puzzle: NerdlePuzzle,
  solution: NerdleSolution,
  state: NerdleState,
  action: PlayAction,
): [NerdleState, PlayOutcome] {
  const next: NerdleState = {
    guesses: state.guesses.map((g) => ({ guess: g.guess, marks: [...g.marks] })),
    revealedHints: { ...state.revealedHints },
  };

  switch (action.action) {
    case "submit_guess": {
      if (action.guessIndex !== next.guesses.length) {
        throw PlayError.conflict(
          `stale guessIndex ${action.guessIndex}; expected ${next.guesses.length}`,
        );
      }
      if (next.guesses.length >= puzzle.maxGuesses) {
        throw PlayError.conflict("no guesses remaining");
      }
      if (action.guess.length !== puzzle.length) {
        throw PlayError.badRequest(`guess must be ${puzzle.length} characters long`);
      }
      const evalRes = evaluateEquationStr(action.guess);
      if (!evalRes.ok) {
        throw PlayError.badRequest(evalRes.error);
      }

      const marks = scoreNerdleGuess(action.guess, solution.equation);
      const isWin = action.guess === solution.equation;
      next.guesses.push({ guess: action.guess, marks });

      const status = isWin
        ? "solved"
        : next.guesses.length >= puzzle.maxGuesses
          ? "given_up"
          : "in_progress";
      return [next, simpleOutcome(status)];
    }
    case "hint": {
      const knownGreen = Array(puzzle.length).fill(false);
      for (const row of next.guesses) {
        for (let i = 0; i < row.marks.length && i < knownGreen.length; i += 1) {
          if (row.marks[i] === "correct") knownGreen[i] = true;
        }
      }
      let pos = -1;
      for (let i = 0; i < puzzle.length; i += 1) {
        if (!knownGreen[i] && !(String(i) in next.revealedHints)) {
          pos = i;
          break;
        }
      }
      if (pos === -1) {
        throw PlayError.badRequest("all slots are already revealed");
      }
      const ch = solution.equation[pos];
      next.revealedHints[String(pos)] = ch;
      const out = simpleOutcome("in_progress");
      out.hintsDelta = 1;
      out.hintMessage = `Slot ${pos + 1} is '${ch}'`;
      return [next, out];
    }
    case "give_up":
      return [next, simpleOutcome("given_up")];
    default:
      throw PlayError.badRequest("action not supported for nerdle");
  }
}
