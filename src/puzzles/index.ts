import {
  applyCrossmathAction,
  initialCrossmathState,
  parseCrossmathPuzzle,
  parseCrossmathSolution,
  parseCrossmathState,
  verifyCrossmath,
} from "./crossmath.ts";
import {
  applyDigitsAction,
  initialDigitsState,
  parseDigitsPuzzle,
  parseDigitsSolution,
  parseDigitsState,
  verifyDigits,
} from "./digits.ts";
import {
  applyEquationSearchAction,
  initialEquationSearchState,
  parseEquationSearchPuzzle,
  parseEquationSearchSolution,
  parseEquationSearchState,
  verifyEquationSearch,
} from "./eqsearch.ts";
import {
  applyKenKenAction,
  initialKenKenState,
  parseKenKenPuzzle,
  parseKenKenSolution,
  parseKenKenState,
  verifyKenKen,
} from "./kenken.ts";
import {
  applyMake1Action,
  initialMake1State,
  parseMake1Puzzle,
  parseMake1Solution,
  parseMake1State,
  verifyMake1,
} from "./make1.ts";
import {
  applyNerdleAction,
  initialNerdleState,
  parseNerdlePuzzle,
  parseNerdleSolution,
  parseNerdleState,
  verifyNerdle,
} from "./nerdle.ts";
import {
  applyNoTouchAction,
  initialNoTouchState,
  parseNoTouchPuzzle,
  parseNoTouchSolution,
  parseNoTouchState,
  verifyNoTouch,
} from "./notouch.ts";
import {
  applyMiniSudokuAction,
  initialMiniSudokuState,
  parseMiniSudokuPuzzle,
  parseMiniSudokuSolution,
  parseMiniSudokuState,
  verifyMiniSudoku,
} from "./sudoku.ts";
import {
  PlayError,
  verifyError,
  type Difficulty,
  type GameType,
  type PlayAction,
  type PlayOutcome,
  type VerifyError,
} from "./types.ts";

export * from "./types.ts";
export * from "./expr.ts";
export { scoreNerdleGuess } from "./nerdle.ts";
export { boxDims } from "./sudoku.ts";
export {
  closestActiveDerivedValue,
  DIGITS_CLOSE_ONE_STAR,
  DIGITS_CLOSE_TWO_STARS,
  digitsStarsForDistance,
  digitsTierLabel,
  evalDigitsStepStrict,
  formatDigitsDiff,
  formatDigitsStars,
  isSolvedDigitsLocked,
  parseDigitsPuzzle,
  parseDigitsState,
  replayDigitsStrict,
  type DigitsStars,
} from "./digits.ts";
export { evaluateMake1Tokens, lexMake1Expression, expectedMake1NumberCount } from "./make1.ts";

export function verifyPuzzle(
  gameType: GameType,
  difficulty: Difficulty,
  puzzleRaw: unknown,
  solutionRaw: unknown,
): VerifyError[] {
  const schemaErrors: VerifyError[] = [];

  function checkTyped<P, S>(
    parseP: (raw: unknown) => P | null,
    parseS: (raw: unknown) => S | null,
    verifier: (p: P, s: S) => VerifyError[],
  ): VerifyError[] {
    const p = parseP(puzzleRaw);
    if (p === null) {
      schemaErrors.push(
        verifyError(
          "/puzzleData",
          "schema_error",
          `invalid puzzleData for ${gameType}`,
        ),
      );
    }
    const s = parseS(solutionRaw);
    if (s === null) {
      schemaErrors.push(
        verifyError(
          "/solutionData",
          "schema_error",
          `invalid solutionData for ${gameType}`,
        ),
      );
    }
    if (schemaErrors.length > 0) return schemaErrors;
    return verifier(p!, s!);
  }

  switch (gameType) {
    case "nerdle":
      return checkTyped(parseNerdlePuzzle, parseNerdleSolution, verifyNerdle);
    case "crossmath":
      return checkTyped(parseCrossmathPuzzle, parseCrossmathSolution, verifyCrossmath);
    case "no_touch":
      return checkTyped(parseNoTouchPuzzle, parseNoTouchSolution, verifyNoTouch);
    case "equation_search":
      return checkTyped(
        parseEquationSearchPuzzle,
        parseEquationSearchSolution,
        verifyEquationSearch,
      );
    case "kenken":
      return checkTyped(parseKenKenPuzzle, parseKenKenSolution, verifyKenKen);
    case "mini_sudoku":
      return checkTyped(parseMiniSudokuPuzzle, parseMiniSudokuSolution, verifyMiniSudoku);
    case "digits":
      return checkTyped(parseDigitsPuzzle, parseDigitsSolution, verifyDigits);
    case "make_1":
      return checkTyped(parseMake1Puzzle, parseMake1Solution, (p, s) =>
        verifyMake1(p, s, difficulty),
      );
  }
}

export function initialState(gameType: GameType, puzzleRaw: unknown): unknown {
  switch (gameType) {
    case "nerdle": {
      const p = parseNerdlePuzzle(puzzleRaw);
      if (!p) throw new Error("invalid nerdle puzzleData");
      return initialNerdleState(p);
    }
    case "crossmath": {
      const p = parseCrossmathPuzzle(puzzleRaw);
      if (!p) throw new Error("invalid crossmath puzzleData");
      return initialCrossmathState(p);
    }
    case "no_touch": {
      const p = parseNoTouchPuzzle(puzzleRaw);
      if (!p) throw new Error("invalid no_touch puzzleData");
      return initialNoTouchState(p);
    }
    case "equation_search": {
      const p = parseEquationSearchPuzzle(puzzleRaw);
      if (!p) throw new Error("invalid equation_search puzzleData");
      return initialEquationSearchState(p);
    }
    case "kenken": {
      const p = parseKenKenPuzzle(puzzleRaw);
      if (!p) throw new Error("invalid kenken puzzleData");
      return initialKenKenState(p);
    }
    case "mini_sudoku": {
      const p = parseMiniSudokuPuzzle(puzzleRaw);
      if (!p) throw new Error("invalid mini_sudoku puzzleData");
      return initialMiniSudokuState(p);
    }
    case "digits": {
      const p = parseDigitsPuzzle(puzzleRaw);
      if (!p) throw new Error("invalid digits puzzleData");
      return initialDigitsState(p);
    }
    case "make_1": {
      const p = parseMake1Puzzle(puzzleRaw);
      if (!p) throw new Error("invalid make_1 puzzleData");
      return initialMake1State(p);
    }
  }
}

/**
 * Validate a persisted state payload against the current puzzle definition.
 * Returns the validated/sanitized state, or `null` if corrupt or incompatible
 * (e.g., if a Digits puzzle's number order changed or localStorage was hand-edited).
 */
export function validateStateForPuzzle(
  gameType: GameType,
  puzzleRaw: unknown,
  stateRaw: unknown,
): unknown | null {
  switch (gameType) {
    case "nerdle": {
      const p = parseNerdlePuzzle(puzzleRaw);
      return p ? parseNerdleState(stateRaw, p) : null;
    }
    case "crossmath": {
      const p = parseCrossmathPuzzle(puzzleRaw);
      return p ? parseCrossmathState(stateRaw, p) : null;
    }
    case "no_touch": {
      const p = parseNoTouchPuzzle(puzzleRaw);
      return p ? parseNoTouchState(stateRaw, p) : null;
    }
    case "equation_search": {
      const p = parseEquationSearchPuzzle(puzzleRaw);
      return p ? parseEquationSearchState(stateRaw, p) : null;
    }
    case "kenken": {
      const p = parseKenKenPuzzle(puzzleRaw);
      return p ? parseKenKenState(stateRaw, p) : null;
    }
    case "mini_sudoku": {
      const p = parseMiniSudokuPuzzle(puzzleRaw);
      return p ? parseMiniSudokuState(stateRaw, p) : null;
    }
    case "digits": {
      const p = parseDigitsPuzzle(puzzleRaw);
      return p ? parseDigitsState(stateRaw, p) : null;
    }
    case "make_1": {
      const p = parseMake1Puzzle(puzzleRaw);
      return p ? parseMake1State(stateRaw, p) : null;
    }
  }
}

export function applyPlayAction(
  gameType: GameType,
  puzzleRaw: unknown,
  solutionRaw: unknown,
  currentStateRaw: unknown,
  action: PlayAction,
): [unknown, PlayOutcome] {
  switch (gameType) {
    case "nerdle": {
      const p = parseNerdlePuzzle(puzzleRaw);
      const s = parseNerdleSolution(solutionRaw);
      const st = p ? parseNerdleState(currentStateRaw, p) : null;
      if (!p || !s || !st) throw PlayError.badRequest("invalid nerdle session state");
      return applyNerdleAction(p, s, st, action);
    }
    case "crossmath": {
      const p = parseCrossmathPuzzle(puzzleRaw);
      const s = parseCrossmathSolution(solutionRaw);
      const st = p ? parseCrossmathState(currentStateRaw, p) : null;
      if (!p || !s || !st) throw PlayError.badRequest("invalid crossmath session state");
      return applyCrossmathAction(p, s, st, action);
    }
    case "no_touch": {
      const p = parseNoTouchPuzzle(puzzleRaw);
      const s = parseNoTouchSolution(solutionRaw);
      const st = p ? parseNoTouchState(currentStateRaw, p) : null;
      if (!p || !s || !st) throw PlayError.badRequest("invalid no_touch session state");
      return applyNoTouchAction(p, s, st, action);
    }
    case "equation_search": {
      const p = parseEquationSearchPuzzle(puzzleRaw);
      const s = parseEquationSearchSolution(solutionRaw);
      const st = p ? parseEquationSearchState(currentStateRaw, p) : null;
      if (!p || !s || !st) throw PlayError.badRequest("invalid equation_search session state");
      return applyEquationSearchAction(p, s, st, action);
    }
    case "kenken": {
      const p = parseKenKenPuzzle(puzzleRaw);
      const s = parseKenKenSolution(solutionRaw);
      const st = p ? parseKenKenState(currentStateRaw, p) : null;
      if (!p || !s || !st) throw PlayError.badRequest("invalid kenken session state");
      return applyKenKenAction(p, s, st, action);
    }
    case "mini_sudoku": {
      const p = parseMiniSudokuPuzzle(puzzleRaw);
      const s = parseMiniSudokuSolution(solutionRaw);
      const st = p ? parseMiniSudokuState(currentStateRaw, p) : null;
      if (!p || !s || !st) throw PlayError.badRequest("invalid mini_sudoku session state");
      return applyMiniSudokuAction(p, s, st, action);
    }
    case "digits": {
      const p = parseDigitsPuzzle(puzzleRaw);
      const s = parseDigitsSolution(solutionRaw);
      const st = p ? parseDigitsState(currentStateRaw, p) : null;
      if (!p || !s || !st) throw PlayError.badRequest("invalid digits session state");
      return applyDigitsAction(p, s, st, action);
    }
    case "make_1": {
      const p = parseMake1Puzzle(puzzleRaw);
      const s = parseMake1Solution(solutionRaw);
      const st = p ? parseMake1State(currentStateRaw, p) : null;
      if (!p || !s || !st) throw PlayError.badRequest("invalid make_1 session state");
      return applyMake1Action(p, s, st, action);
    }
  }
}
