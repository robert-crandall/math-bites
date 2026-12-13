export type GameType =
  | "nerdle"
  | "crossmath"
  | "no_touch"
  | "equation_search"
  | "kenken"
  | "mini_sudoku"
  | "digits"
  | "make_1";

export const ALL_GAME_TYPES: readonly GameType[] = [
  "nerdle",
  "crossmath",
  "no_touch",
  "equation_search",
  "kenken",
  "mini_sudoku",
  "digits",
  "make_1",
] as const;

export type Difficulty = "easy" | "medium" | "hard";

export const ALL_DIFFICULTIES: readonly Difficulty[] = ["easy", "medium", "hard"] as const;

export type ProgressStatus = "in_progress" | "solved" | "given_up";

export function isTerminalStatus(status: ProgressStatus): boolean {
  return status === "solved" || status === "given_up";
}

export function isGameType(v: unknown): v is GameType {
  return typeof v === "string" && (ALL_GAME_TYPES as readonly string[]).includes(v);
}

export function isDifficulty(v: unknown): v is Difficulty {
  return typeof v === "string" && (ALL_DIFFICULTIES as readonly string[]).includes(v);
}

export function allowedActions(gameType: GameType): string[] {
  switch (gameType) {
    case "nerdle":
      return ["submit_guess", "hint", "give_up"];
    case "equation_search":
      return ["select_line", "hint", "give_up"];
    case "digits":
      return ["save_state", "submit_close", "hint", "reset", "give_up"];
    case "crossmath":
    case "no_touch":
    case "kenken":
    case "mini_sudoku":
    case "make_1":
      return ["save_state", "check", "hint", "reset", "give_up"];
  }
}

export interface VerifyError {
  path: string;
  code: string;
  message: string;
}

export function verifyError(path: string, code: string, message: string): VerifyError {
  return { path, code, message };
}

export class BudgetExceededError extends Error {
  constructor() {
    super("solver budget exceeded");
    this.name = "BudgetExceededError";
  }
}

export class SolverBudget {
  private remaining: number;

  constructor(limit: number) {
    this.remaining = limit;
  }

  tick(): void {
    if (this.remaining <= 0) {
      throw new BudgetExceededError();
    }
    this.remaining -= 1;
  }
}

export class PlayError extends Error {
  readonly kind: "bad_request" | "conflict";

  constructor(kind: "bad_request" | "conflict", message: string) {
    super(message);
    this.name = "PlayError";
    this.kind = kind;
  }

  static badRequest(message: string): PlayError {
    return new PlayError("bad_request", message);
  }

  static conflict(message: string): PlayError {
    return new PlayError("conflict", message);
  }
}

export type PlayAction =
  | { action: "save_state"; stateData: unknown }
  | { action: "submit_close" }
  | { action: "submit_guess"; guess: string; guessIndex: number }
  | { action: "select_line"; start: [number, number]; end: [number, number] }
  | { action: "check" }
  | { action: "hint" }
  | { action: "reset" }
  | { action: "give_up" };

export interface PlayOutcome {
  status: ProgressStatus;
  hintsDelta: number;
  checksDelta: number;
  wrongCells?: string[];
  hintMessage?: string;
  previousStateData?: unknown;
}

export function simpleOutcome(status: ProgressStatus): PlayOutcome {
  return {
    status,
    hintsDelta: 0,
    checksDelta: 0,
  };
}

// --- Per-game puzzle, solution, and state schemas ---

export interface NerdlePuzzle {
  length: number;
  maxGuesses: number;
}

export interface NerdleSolution {
  equation: string;
}

export type NerdleMark = "correct" | "present" | "absent";

export interface NerdleGuessRow {
  guess: string;
  marks: NerdleMark[];
}

export interface NerdleState {
  guesses: NerdleGuessRow[];
  revealedHints: Record<string, string>;
}

export interface MiniSudokuPuzzle {
  size: number;
  givens: Array<Array<number | null>>;
}

export interface MiniSudokuSolution {
  grid: number[][];
}

export interface MiniSudokuState {
  grid: Array<Array<number | null>>;
  notes?: Record<string, number[]>;
}

export interface KenKenCage {
  target: number;
  op: string;
  cells: Array<[number, number]>;
}

export interface KenKenPuzzle {
  size: number;
  cages: KenKenCage[];
}

export interface KenKenSolution {
  grid: number[][];
}

export interface KenKenState {
  grid: Array<Array<number | null>>;
  notes?: Record<string, number[]>;
}

export interface CrossmathPuzzle {
  rows: number;
  cols: number;
  grid: Array<Array<string | null>>;
  tiles: string[];
}

export interface CrossmathSolution {
  values: Record<string, string>;
}

export interface CrossmathState {
  values: Record<string, string>;
}

export interface NoTouchNode {
  id: number;
  x: number;
  y: number;
  given: number | null;
}

export interface NoTouchPuzzle {
  nodes: NoTouchNode[];
  edges: Array<[number, number]>;
}

export interface NoTouchSolution {
  values: number[];
}

export interface NoTouchState {
  values: Array<number | null>;
  notes?: Record<string, number[]>;
}

export interface EquationPlacement {
  text: string;
  start: [number, number];
  end: [number, number];
}

export interface EquationSearchPuzzle {
  rows: number;
  cols: number;
  grid: string[][];
  targets: number[];
}

export interface EquationSearchSolution {
  equations: EquationPlacement[];
}

export interface EquationSearchState {
  found: EquationPlacement[];
  hintedStarts: Array<[number, number]>;
}

export type DigitsOp = "+" | "-" | "*" | "/";

export interface DigitsStep {
  left: number;
  op: DigitsOp;
  right: number;
}

export interface DigitsPuzzle {
  numbers: number[];
  target: number;
}

export interface DigitsSolution {
  steps: DigitsStep[];
}

export interface DigitsState {
  steps: DigitsStep[];
  bankedValue?: number;
  revealed?: boolean;
}

export interface Make1Puzzle {
  numbers: number[];
}

export interface Make1Solution {
  expression: string;
}

export interface Make1State {
  tokens: string[];
}

export interface PuzzleFileEntry {
  difficulty: Difficulty;
  title?: string | null;
  authorNote?: string | null;
  tags?: string[];
  puzzleData: unknown;
  solutionData: unknown;
}

export interface CatalogEntry {
  id: string;
  gameType: GameType;
  difficulty: Difficulty;
  title: string | null;
}

export interface LoadedPuzzle extends CatalogEntry {
  authorNote: string | null;
  tags: string[];
  puzzleData: unknown;
  solutionData: unknown;
}

export interface PuzzleSummary {
  id: string;
  gameType: GameType;
  difficulty: Difficulty;
  title: string | null;
  authorNote?: string | null;
  tags?: string[];
  progressStatus?: ProgressStatus | null;
}

export interface InventoryBucket {
  gameType: GameType;
  difficulty: Difficulty;
  total: number;
  unsolved: number;
  inProgress: number;
  solved: number;
}

export interface StreakStats {
  currentStreak: number;
  bestStreak: number;
  solvedToday: number;
  totalSolved: number;
}

export interface OverviewResponse {
  stats: StreakStats;
  inventory: InventoryBucket[];
  resumePuzzle: PuzzleSummary | null;
}

export interface PlayProgressView {
  status: ProgressStatus;
  hasStarted: boolean;
  rev?: number;
  stateData: unknown;
  hintsUsed: number;
  checksUsed: number;
  solvedOn: string | null;
  completedAt: string | null;
  updatedAt: string | null;
}

export interface PlaySessionResponse {
  puzzle: PuzzleSummary;
  puzzleData: unknown;
  allowedActions: string[];
  progress: PlayProgressView;
  solution: unknown | null;
  wrongCells?: string[] | null;
  hintMessage?: string | null;
  previousStateData?: unknown | null;
}

// --- Shared validation & canonicalization helpers ---

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function hasOnlyKeys(obj: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      return key;
    }
  }
  return null;
}

export function isSafeNonNegInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && Number.isSafeInteger(v);
}

export function isSafeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && Number.isSafeInteger(v);
}

export function parseGridKey(key: string, size: number): [number, number] | null {
  const parts = key.split(",");
  if (parts.length !== 2) return null;
  const r = Number(parts[0]);
  const c = Number(parts[1]);
  if (!Number.isInteger(r) || !Number.isInteger(c)) return null;
  if (r < 0 || c < 0 || r >= size || c >= size) return null;
  if (`${r},${c}` !== key) return null;
  return [r, c];
}

export function sanitizeNotes(
  rawNotes: unknown,
  maxDigit: number,
  cellStatus: (key: string) => boolean | null,
): Record<string, number[]> | undefined {
  if (rawNotes === undefined) return undefined;
  if (!isPlainObject(rawNotes)) {
    throw PlayError.badRequest("notes must be an object mapping cell keys to digit arrays");
  }
  const clean: Record<string, number[]> = {};
  const keys = Object.keys(rawNotes).sort();
  for (const key of keys) {
    const isEmpty = cellStatus(key);
    if (isEmpty === null) {
      throw PlayError.badRequest(`invalid note cell key '${key}'`);
    }
    const rawDigits = rawNotes[key];
    if (!Array.isArray(rawDigits)) {
      throw PlayError.badRequest(`note entry at cell '${key}' must be an array of digits`);
    }
    let seen = 0;
    const digits: number[] = [];
    for (const d of rawDigits) {
      if (typeof d !== "number" || !Number.isInteger(d) || d < 1 || d > maxDigit) {
        throw PlayError.badRequest(
          `note digit ${String(d)} at cell '${key}' out of range 1..=${maxDigit}`,
        );
      }
      const bit = 1 << d;
      if ((seen & bit) !== 0) {
        throw PlayError.badRequest(`duplicate note digit ${d} at cell '${key}'`);
      }
      seen |= bit;
      digits.push(d);
    }
    if (!isEmpty || digits.length === 0) {
      continue;
    }
    digits.sort((a, b) => a - b);
    clean[key] = digits;
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

/**
 * Deterministic canonical JSON serializer (sorted object keys, no whitespace).
 * Changing this output changes computed puzzle IDs and orphans saved `localStorage` progress.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const parts = keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`);
  return `{${parts.join(",")}}`;
}

function compareNumberTuples(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

function compareCellLists(
  a: ReadonlyArray<readonly [number, number]>,
  b: ReadonlyArray<readonly [number, number]>,
): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const cmp = compareNumberTuples(a[i], b[i]);
    if (cmp !== 0) return cmp;
  }
  return a.length - b.length;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function canonicalizeForFingerprint(
  gameType: GameType,
  puzzleData: unknown,
  solutionData: unknown,
): [unknown, unknown] {
  switch (gameType) {
    case "no_touch": {
      const p = puzzleData as NoTouchPuzzle;
      const edges = p.edges
        .map(([u, v]): [number, number] => (u <= v ? [u, v] : [v, u]))
        .sort(compareNumberTuples);
      return [{ nodes: p.nodes, edges }, solutionData];
    }
    case "kenken": {
      const p = puzzleData as KenKenPuzzle;
      const cages = p.cages
        .map((cage) => ({
          target: cage.target,
          op: cage.op,
          cells: [...cage.cells].map(([r, c]): [number, number] => [r, c]).sort(compareNumberTuples),
        }))
        .sort((a, b) => compareCellLists(a.cells, b.cells));
      return [{ size: p.size, cages }, solutionData];
    }
    case "crossmath": {
      const p = puzzleData as CrossmathPuzzle;
      return [{ rows: p.rows, cols: p.cols, grid: p.grid, tiles: [...p.tiles].sort(compareCodeUnits) }, solutionData];
    }
    case "equation_search": {
      const p = puzzleData as EquationSearchPuzzle;
      const s = solutionData as EquationSearchSolution;
      const targets = [...p.targets].sort((a, b) => a - b);
      const equations = [...s.equations].sort((a, b) => {
        const sc = compareNumberTuples(a.start, b.start);
        if (sc !== 0) return sc;
        const ec = compareNumberTuples(a.end, b.end);
        if (ec !== 0) return ec;
        return compareCodeUnits(a.text, b.text);
      });
      return [{ rows: p.rows, cols: p.cols, grid: p.grid, targets }, { equations }];
    }
    case "digits": {
      const p = puzzleData as DigitsPuzzle;
      // Preserve number order in persistence IDs because saved Digits steps index into `numbers`.
      return [{ numbers: p.numbers, target: p.target }, null];
    }
    case "make_1": {
      const p = puzzleData as Make1Puzzle;
      const numbers = [...p.numbers].sort((a, b) => a - b);
      return [{ numbers }, null];
    }
    case "nerdle":
    case "mini_sudoku":
      return [puzzleData, solutionData];
  }
}

export function fingerprintPayload(
  gameType: GameType,
  puzzleData: unknown,
  solutionData: unknown,
): string {
  const [normP, normS] = canonicalizeForFingerprint(gameType, puzzleData, solutionData);
  return `${gameType}\0${canonicalJsonStringify(normP)}\0${canonicalJsonStringify(normS)}`;
}

/**
 * Deduplication payload used by the corpus validator. Identical to `fingerprintPayload` except
 * Digits sorts `numbers` so reordered copies of the same Digits puzzle are still flagged as dupes.
 */
export function dedupePayload(
  gameType: GameType,
  puzzleData: unknown,
  solutionData: unknown,
): string {
  if (gameType === "digits") {
    const p = puzzleData as DigitsPuzzle;
    const normP = { numbers: [...p.numbers].sort((a, b) => a - b), target: p.target };
    return `${gameType}\0${canonicalJsonStringify(normP)}\0null`;
  }
  return fingerprintPayload(gameType, puzzleData, solutionData);
}
