import type { components } from "./api/schema";

export type GameType = components["schemas"]["GameType"];
export type Difficulty = components["schemas"]["Difficulty"];
export type PuzzleSummary = components["schemas"]["PuzzleSummary"];
export type InventoryBucket = components["schemas"]["InventoryBucket"];
export type OverviewResponse = components["schemas"]["OverviewResponse"];
export type PlaySessionResponse = components["schemas"]["PlaySessionResponse"];
export type PlayPuzzleRequest = components["schemas"]["PlayPuzzleRequest"];

export type NerdlePuzzle = components["schemas"]["NerdlePuzzle"];
export type NerdleSolution = components["schemas"]["NerdleSolution"];
export type NerdleState = components["schemas"]["NerdleState"];
export type NerdleMark = components["schemas"]["NerdleMark"];

export type MiniSudokuPuzzle = components["schemas"]["MiniSudokuPuzzle"];
export type MiniSudokuSolution = components["schemas"]["MiniSudokuSolution"];
export type MiniSudokuState = components["schemas"]["MiniSudokuState"];

export type KenKenPuzzle = components["schemas"]["KenKenPuzzle"];
export type KenKenSolution = components["schemas"]["KenKenSolution"];
export type KenKenState = components["schemas"]["KenKenState"];

export type CrossmathPuzzle = components["schemas"]["CrossmathPuzzle"];
export type CrossmathSolution = components["schemas"]["CrossmathSolution"];
export type CrossmathState = components["schemas"]["CrossmathState"];

export type NoTouchPuzzle = components["schemas"]["NoTouchPuzzle"];
export type NoTouchSolution = components["schemas"]["NoTouchSolution"];
export type NoTouchState = components["schemas"]["NoTouchState"];

export type EquationSearchPuzzle = components["schemas"]["EquationSearchPuzzle"];
export type EquationSearchSolution = components["schemas"]["EquationSearchSolution"];
export type EquationSearchState = components["schemas"]["EquationSearchState"];
export type EquationPlacement = components["schemas"]["EquationPlacement"];

export type DigitsOp = components["schemas"]["DigitsOp"];
export type DigitsStep = components["schemas"]["DigitsStep"];
export type DigitsPuzzle = components["schemas"]["DigitsPuzzle"];
export type DigitsSolution = components["schemas"]["DigitsSolution"];
export type DigitsState = components["schemas"]["DigitsState"];

export type Make1Puzzle = components["schemas"]["Make1Puzzle"];
export type Make1Solution = components["schemas"]["Make1Solution"];
export type Make1State = components["schemas"]["Make1State"];

export interface GameMeta {
  type: GameType;
  label: string;
  glyph: string;
  tagline: string;
  rules: string[];
}

export const GAME_LIST: GameMeta[] = [
  {
    type: "nerdle",
    label: "Nerdle",
    glyph: "±=",
    tagline: "Guess the hidden equation",
    rules: [
      "Enter a valid math equation of exact length using +, −, ×, ÷, and =.",
      "Standard order of operations applies (× and ÷ before + and −).",
      "Green = right spot; amber = in the equation elsewhere; gray = not used.",
    ],
  },
  {
    type: "kenken",
    label: "KenKen",
    glyph: "⊞",
    tagline: "Latin square with math cages",
    rules: [
      "Use digits 1 through N once per row and once per column.",
      "Each outlined cage's digits must combine with its operator to hit the target.",
      "Single-cell cages are fixed starting values.",
      "Toggle Notes (or press P) to jot candidate numbers inside empty cells.",
    ],
  },
  {
    type: "mini_sudoku",
    label: "Mini Sudoku",
    glyph: "4×",
    tagline: "Fast 4×4 and 6×6 grids",
    rules: [
      "Place digits 1 through N once in every row, column, and bold box.",
      "4×4 boards use 2×2 boxes; 6×6 boards use 2×3 boxes.",
      "Toggle Notes (or press P) to jot candidate numbers inside empty cells.",
    ],
  },
  {
    type: "crossmath",
    label: "Crossmath",
    glyph: "┼",
    tagline: "Intersecting math crossword",
    rules: [
      "Tap a blank slot, then tap a tile from the bank to place it.",
      "Every horizontal and vertical equation must be true.",
      "Standard precedence applies (× and ÷ bind tighter than + and −).",
    ],
  },
  {
    type: "no_touch",
    label: "No-Touch 1-9",
    glyph: "◇",
    tagline: "No ±1 neighbors allowed",
    rules: [
      "Place each digit 1 through 9 once across the 9 circles.",
      "Connected circles cannot hold consecutive numbers (no ±1 neighbors).",
      "Toggle Notes (or press P) to jot candidate numbers inside empty circles.",
    ],
  },
  {
    type: "equation_search",
    label: "Equation Search",
    glyph: "⌕",
    tagline: "Find equations in the grid",
    rules: [
      "Find straight horizontal, vertical, or diagonal equations matching each target (= N).",
      "Drag across a line, or tap the first cell and then the last cell.",
    ],
  },
  {
    type: "digits",
    label: "Digits",
    glyph: "⊕",
    tagline: "Combine tiles to hit the target",
    rules: [
      "Start with 6 numbers and combine any subset with +, −, ×, and ÷ to hit the exact target.",
      "Tap a tile, pick an operator, then tap a second tile to merge them into a new tile.",
      "Every step must stay a positive whole number (exact division only) and tiles cannot be reused.",
      "Use Undo to step back one merge at a time.",
    ],
  },
  {
    type: "make_1",
    label: "Make 1",
    glyph: "=1",
    tagline: "Use every number once to make 1",
    rules: [
      "Build an expression using every starting number (1–10) once that evaluates to 1.",
      "Easy and medium use 4 numbers; hard uses 5 numbers.",
      "Allowed operators: +, −, ×, ÷, ( ), integer exponents (^, |e| ≤ 32), exact rational square roots (√), and factorials (!, 0–20); intermediate values must stay within signed 128-bit integer range.",
      "No unary minus, digit concatenation, or implicit multiplication. Tap Check to evaluate your expression.",
    ],
  },
];

export function gameMeta(type: GameType): GameMeta {
  return GAME_LIST.find((g) => g.type === type) ?? GAME_LIST[0];
}

export function formatMathSymbol(token: string): string {
  switch (token) {
    case "*":
      return "×";
    case "/":
      return "÷";
    case "-":
      return "−";
    case "sqrt":
      return "√";
    default:
      return token;
  }
}

export function formatEquationDisplay(eq: string): string {
  return eq
    .replaceAll("sqrt", "√")
    .replaceAll("*", "×")
    .replaceAll("/", "÷")
    .replaceAll("-", "−");
}

export function localDateISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function extractApiError(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "error" in error) {
    const msg = (error as { error?: unknown }).error;
    if (typeof msg === "string" && msg.length > 0) return msg;
  }
  return fallback;
}

export type CellNotesMap = Record<string, number[]>;

export function toggleCellNote(
  notes: CellNotesMap | undefined,
  key: string,
  digit: number,
): CellNotesMap | undefined {
  const current = notes?.[key] ?? [];
  const nextDigits = current.includes(digit)
    ? current.filter((d) => d !== digit)
    : [...current, digit].sort((a, b) => a - b);
  const next: CellNotesMap = { ...(notes ?? {}) };
  if (nextDigits.length === 0) {
    delete next[key];
  } else {
    next[key] = nextDigits;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

export function clearCellNotes(
  notes: CellNotesMap | undefined,
  key: string,
): CellNotesMap | undefined {
  if (!notes || !(key in notes)) {
    return notes && Object.keys(notes).length > 0 ? notes : undefined;
  }
  const next: CellNotesMap = { ...notes };
  delete next[key];
  return Object.keys(next).length > 0 ? next : undefined;
}
