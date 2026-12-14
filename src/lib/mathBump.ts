import { hasOnlyKeys, isPlainObject } from "../puzzles/types";
import { createPassAndPlayStore, type PassAndPlaySaveResult } from "./passAndPlayStorage";
import type { StorageLike } from "./storage";

export type MathBumpPlayer = "P1" | "P2";
export type MathBumpMode = "junior" | "classic" | "wild";

export interface MathBumpCellToken {
  owner: MathBumpPlayer;
  count: 1 | 2;
}

export type MathBumpCell = MathBumpCellToken | null;

export interface MathBumpModeMeta {
  value: MathBumpMode;
  label: string;
  description: string;
  operatorsLabel: string;
  squares: readonly number[];
  tokensPerPlayer: number;
  guaranteedMatch: boolean;
  allowSub: boolean;
  allowMul: boolean;
  allowDiv: boolean;
}

const SQUARES_2_TO_12: readonly number[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const SQUARES_1_TO_12: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

export const MATH_BUMP_MODES: readonly MathBumpModeMeta[] = [
  {
    value: "junior",
    label: "Junior",
    description: "2 dice · + only · 2–12 · 6 tokens · guaranteed match",
    operatorsLabel: "+ only",
    squares: SQUARES_2_TO_12,
    tokensPerPlayer: 6,
    guaranteedMatch: true,
    allowSub: false,
    allowMul: false,
    allowDiv: false,
  },
  {
    value: "classic",
    label: "Classic",
    description: "2 dice · + or − · 1–12 · 8 tokens · guaranteed match",
    operatorsLabel: "+ or −",
    squares: SQUARES_1_TO_12,
    tokensPerPlayer: 8,
    guaranteedMatch: true,
    allowSub: true,
    allowMul: false,
    allowDiv: false,
  },
  {
    value: "wild",
    label: "Wild",
    description: "2 dice · + − × ÷ · 1–12 · 8 tokens · pure random",
    operatorsLabel: "+ − × ÷",
    squares: SQUARES_1_TO_12,
    tokensPerPlayer: 8,
    guaranteedMatch: false,
    allowSub: true,
    allowMul: true,
    allowDiv: true,
  },
];

export function mathBumpModeMeta(mode: MathBumpMode): MathBumpModeMeta {
  return MATH_BUMP_MODES.find((m) => m.value === mode) ?? MATH_BUMP_MODES[1];
}

export const MATH_BUMP_DIE_MIN = 1;
export const MATH_BUMP_DIE_MAX = 6;
export const MATH_BUMP_STORAGE_KEY = "mathBites.v1.mathBump";

const MAX_GUARANTEED_ROLL_ATTEMPTS = 64;

export interface MathBumpState {
  v: 1;
  mode: MathBumpMode;
  board: MathBumpCell[];
  currentPlayer: MathBumpPlayer;
  dice: [number, number];
  lastMove: string | null;
  lastSquareIndex: number | null;
  passedOnce: boolean;
}

export interface MathBumpOutcome {
  winner: MathBumpPlayer | null;
  isOver: boolean;
}

export type MathBumpMoveAction = "placed" | "bumped" | "locked";

export type MathBumpFeedback =
  | {
      kind: MathBumpMoveAction;
      message: string;
      square: number;
      squareIndex: number;
      expression: string;
    }
  | { kind: "passed"; message: string }
  | { kind: "error"; message: string };

export const MATH_BUMP_RULES: readonly string[] = [
  "Combine your 2 rolled dice to match a target number on the board, then tap that square to place one of your tokens.",
  "Landing on an opponent's single token bumps it off the board back to their supply.",
  "Landing on your own single token stacks a second token and locks that square for the rest of the game.",
  "Junior uses + only on 2–12 (6 tokens, guaranteed match). Classic uses + or − on 1–12 (8 tokens, guaranteed match). Wild uses +, −, ×, or ÷ on 1–12 (8 tokens, pure random rolls).",
  "Stuck or all matches locked? Tap Pass Turn to hand the exact same dice to the other player. If both players pass in a row, fresh dice roll back to the first player. First to place all their tokens wins!",
];

const STATE_KEYS = [
  "v",
  "mode",
  "board",
  "currentPlayer",
  "dice",
  "lastMove",
  "lastSquareIndex",
  "passedOnce",
] as const;

const CELL_KEYS = ["owner", "count"] as const;

function nextPlayerOf(player: MathBumpPlayer): MathBumpPlayer {
  return player === "P1" ? "P2" : "P1";
}

export function mathBumpPlayerLabel(player: MathBumpPlayer): string {
  return player === "P1" ? "Player 1" : "Player 2";
}

export function countMathBumpTokensOnBoard(
  board: readonly MathBumpCell[],
  player: MathBumpPlayer,
): number {
  let total = 0;
  for (const cell of board) {
    if (cell && cell.owner === player) {
      total += cell.count;
    }
  }
  return total;
}

export function getMathBumpTokensRemaining(
  state: Pick<MathBumpState, "mode" | "board">,
  player: MathBumpPlayer,
): number {
  const limit = mathBumpModeMeta(state.mode).tokensPerPlayer;
  return Math.max(0, limit - countMathBumpTokensOnBoard(state.board, player));
}

export function isMathBumpSquareLocked(cell: MathBumpCell): boolean {
  return cell !== null && cell.count === 2;
}

export function getMathBumpOutcome(
  state: Pick<MathBumpState, "mode" | "board">,
): MathBumpOutcome {
  const limit = mathBumpModeMeta(state.mode).tokensPerPlayer;
  if (countMathBumpTokensOnBoard(state.board, "P1") >= limit) {
    return { winner: "P1", isOver: true };
  }
  if (countMathBumpTokensOnBoard(state.board, "P2") >= limit) {
    return { winner: "P2", isOver: true };
  }
  return { winner: null, isOver: false };
}

export function findMathBumpExpression(
  dice: readonly [number, number],
  target: number,
  mode: MathBumpMode,
): string | null {
  const [a, b] = dice;
  const meta = mathBumpModeMeta(mode);
  if (!meta.squares.includes(target)) return null;

  if (a + b === target) {
    return `${a} + ${b}`;
  }
  if (meta.allowSub) {
    if (a - b === target) return `${a} − ${b}`;
    if (b - a === target) return `${b} − ${a}`;
  }
  if (meta.allowMul && a * b === target) {
    return `${a} × ${b}`;
  }
  if (meta.allowDiv) {
    if (b > 0 && a % b === 0 && a / b === target) return `${a} ÷ ${b}`;
    if (a > 0 && b % a === 0 && b / a === target) return `${b} ÷ ${a}`;
  }
  return null;
}

export function getReachableMathBumpTargets(
  dice: readonly [number, number],
  mode: MathBumpMode,
): number[] {
  const [a, b] = dice;
  const meta = mathBumpModeMeta(mode);
  const allowed = new Set(meta.squares);
  const found = new Set<number>();

  if (allowed.has(a + b)) found.add(a + b);
  if (meta.allowSub) {
    const diff = Math.abs(a - b);
    if (allowed.has(diff)) found.add(diff);
  }
  if (meta.allowMul) {
    const prod = a * b;
    if (allowed.has(prod)) found.add(prod);
  }
  if (meta.allowDiv) {
    if (b > 0 && a % b === 0 && allowed.has(a / b)) found.add(a / b);
    if (a > 0 && b % a === 0 && allowed.has(b / a)) found.add(b / a);
  }

  return Array.from(found).sort((x, y) => x - y);
}

export function canReachAnyUnlockedMathBumpSquare(
  dice: readonly [number, number],
  board: readonly MathBumpCell[],
  mode: MathBumpMode,
): boolean {
  const meta = mathBumpModeMeta(mode);
  if (board.length !== meta.squares.length) return false;
  const reachable = new Set(getReachableMathBumpTargets(dice, mode));
  for (let i = 0; i < board.length; i += 1) {
    if (!isMathBumpSquareLocked(board[i]) && reachable.has(meta.squares[i])) {
      return true;
    }
  }
  return false;
}

function drawDie(rng: () => number): number {
  const span = MATH_BUMP_DIE_MAX - MATH_BUMP_DIE_MIN + 1;
  const raw = rng();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
  const n = MATH_BUMP_DIE_MIN + Math.floor(clamped * span);
  return Math.min(MATH_BUMP_DIE_MAX, Math.max(MATH_BUMP_DIE_MIN, n));
}

function drawUniformDice(rng: () => number): [number, number] {
  return [drawDie(rng), drawDie(rng)];
}

function fallbackDiceForTarget(target: number): [number, number] {
  if (target === 1) return [2, 1];
  const d1 = Math.max(MATH_BUMP_DIE_MIN, target - MATH_BUMP_DIE_MAX);
  const d2 = target - d1;
  return [d1, d2];
}

export function rollMathBumpDice(
  rng: () => number = Math.random,
  options?: { mode: MathBumpMode; board: readonly MathBumpCell[] },
): [number, number] {
  if (!options) return drawUniformDice(rng);
  const meta = mathBumpModeMeta(options.mode);
  if (!meta.guaranteedMatch) {
    return drawUniformDice(rng);
  }

  const unlockedTargets: number[] = [];
  for (let i = 0; i < options.board.length && i < meta.squares.length; i += 1) {
    if (!isMathBumpSquareLocked(options.board[i])) {
      unlockedTargets.push(meta.squares[i]);
    }
  }
  if (unlockedTargets.length === 0) {
    return drawUniformDice(rng);
  }

  for (let attempt = 0; attempt < MAX_GUARANTEED_ROLL_ATTEMPTS; attempt += 1) {
    const candidate = drawUniformDice(rng);
    if (canReachAnyUnlockedMathBumpSquare(candidate, options.board, options.mode)) {
      return candidate;
    }
  }

  return fallbackDiceForTarget(unlockedTargets[0]);
}

export function hasMathBumpProgress(state: MathBumpState): boolean {
  return state.board.some((cell) => cell !== null) || state.lastMove !== null;
}

export function createNewMathBumpGame(
  rng: () => number = Math.random,
  mode: MathBumpMode = "classic",
): MathBumpState {
  const meta = mathBumpModeMeta(mode);
  const board = Array<MathBumpCell>(meta.squares.length).fill(null);
  return {
    v: 1,
    mode: meta.value,
    board,
    currentPlayer: "P1",
    dice: rollMathBumpDice(rng, { mode: meta.value, board }),
    lastMove: null,
    lastSquareIndex: null,
    passedOnce: false,
  };
}

function operatorHintForMode(mode: MathBumpMode): string {
  if (mode === "junior") return "+";
  if (mode === "classic") return "+ or −";
  return "+, −, ×, or ÷";
}

export function playMathBumpSquare(
  state: MathBumpState,
  squareIndex: number,
  rng: () => number = Math.random,
): { state: MathBumpState; feedback: MathBumpFeedback } {
  if (getMathBumpOutcome(state).isOver) {
    return {
      state,
      feedback: { kind: "error", message: "Game is already over." },
    };
  }

  const meta = mathBumpModeMeta(state.mode);
  if (
    !Number.isInteger(squareIndex) ||
    squareIndex < 0 ||
    squareIndex >= meta.squares.length ||
    state.board.length !== meta.squares.length
  ) {
    return {
      state,
      feedback: { kind: "error", message: "Invalid board square." },
    };
  }

  const target = meta.squares[squareIndex];
  const existing = state.board[squareIndex];
  const expr = findMathBumpExpression(state.dice, target, state.mode);

  if (isMathBumpSquareLocked(existing)) {
    const ownerLabel = mathBumpPlayerLabel(existing!.owner);
    return {
      state,
      feedback: {
        kind: "error",
        message: expr
          ? `Square ${target} is locked by ${ownerLabel} - try another match or tap Pass Turn.`
          : `Square ${target} is locked by ${ownerLabel} - pick an unlocked square.`,
      },
    };
  }

  if (expr === null) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `Can't make ${target} from ${state.dice[0]} and ${state.dice[1]} using ${operatorHintForMode(state.mode)}.`,
      },
    };
  }

  const nextBoard = [...state.board];
  const player = state.currentPlayer;
  const playerLabel = mathBumpPlayerLabel(player);
  let action: MathBumpMoveAction;
  let lastMove: string;

  if (existing === null) {
    nextBoard[squareIndex] = { owner: player, count: 1 };
    action = "placed";
    lastMove = `${playerLabel} placed on ${target} (${expr})`;
  } else if (existing.owner === player) {
    nextBoard[squareIndex] = { owner: player, count: 2 };
    action = "locked";
    lastMove = `${playerLabel} locked ${target} (${expr})`;
  } else {
    const oppLabel = mathBumpPlayerLabel(existing.owner);
    nextBoard[squareIndex] = { owner: player, count: 1 };
    action = "bumped";
    lastMove = `${playerLabel} bumped ${oppLabel} off ${target} (${expr})`;
  }

  const outcome = getMathBumpOutcome({ mode: state.mode, board: nextBoard });
  const nextState: MathBumpState = outcome.isOver
    ? {
        ...state,
        board: nextBoard,
        lastMove,
        lastSquareIndex: squareIndex,
        passedOnce: false,
      }
    : {
        ...state,
        board: nextBoard,
        currentPlayer: nextPlayerOf(player),
        dice: rollMathBumpDice(rng, { mode: state.mode, board: nextBoard }),
        lastMove,
        lastSquareIndex: squareIndex,
        passedOnce: false,
      };

  return {
    state: nextState,
    feedback: {
      kind: action,
      message: lastMove,
      square: target,
      squareIndex,
      expression: expr,
    },
  };
}

export function passMathBumpTurn(
  state: MathBumpState,
  rng: () => number = Math.random,
): { state: MathBumpState; feedback: MathBumpFeedback | null } {
  if (getMathBumpOutcome(state).isOver) {
    return { state, feedback: null };
  }

  const nextPlayer = nextPlayerOf(state.currentPlayer);
  if (!state.passedOnce) {
    const lastMove = `${mathBumpPlayerLabel(state.currentPlayer)} passed - same dice for ${mathBumpPlayerLabel(nextPlayer)}`;
    return {
      state: {
        ...state,
        currentPlayer: nextPlayer,
        lastMove,
        passedOnce: true,
      },
      feedback: { kind: "passed", message: lastMove },
    };
  }

  const lastMove = `Both players passed - fresh roll for ${mathBumpPlayerLabel(nextPlayer)}`;
  return {
    state: {
      ...state,
      currentPlayer: nextPlayer,
      dice: rollMathBumpDice(rng, { mode: state.mode, board: state.board }),
      lastMove,
      passedOnce: false,
    },
    feedback: { kind: "passed", message: lastMove },
  };
}

export function parseMathBumpState(raw: unknown): MathBumpState | null {
  if (!isPlainObject(raw)) return null;
  if (raw.v !== 1) return null;
  if (hasOnlyKeys(raw, STATE_KEYS) !== null) return null;
  if (raw.mode !== "junior" && raw.mode !== "classic" && raw.mode !== "wild") return null;
  if (raw.currentPlayer !== "P1" && raw.currentPlayer !== "P2") return null;

  const meta = mathBumpModeMeta(raw.mode);
  if (!Array.isArray(raw.board) || raw.board.length !== meta.squares.length) return null;

  const board: MathBumpCell[] = [];
  for (const cell of raw.board) {
    if (cell === null) {
      board.push(null);
      continue;
    }
    if (!isPlainObject(cell) || hasOnlyKeys(cell, CELL_KEYS) !== null) return null;
    if (cell.owner !== "P1" && cell.owner !== "P2") return null;
    if (cell.count !== 1 && cell.count !== 2) return null;
    board.push({ owner: cell.owner, count: cell.count });
  }

  const p1Count = countMathBumpTokensOnBoard(board, "P1");
  const p2Count = countMathBumpTokensOnBoard(board, "P2");
  if (p1Count > meta.tokensPerPlayer || p2Count > meta.tokensPerPlayer) return null;
  if (p1Count === meta.tokensPerPlayer && p2Count === meta.tokensPerPlayer) return null;

  if (!Array.isArray(raw.dice) || raw.dice.length !== 2) return null;
  const d0 = raw.dice[0];
  const d1 = raw.dice[1];
  if (
    typeof d0 !== "number" ||
    !Number.isInteger(d0) ||
    d0 < MATH_BUMP_DIE_MIN ||
    d0 > MATH_BUMP_DIE_MAX ||
    typeof d1 !== "number" ||
    !Number.isInteger(d1) ||
    d1 < MATH_BUMP_DIE_MIN ||
    d1 > MATH_BUMP_DIE_MAX
  ) {
    return null;
  }

  if (raw.lastMove !== null && typeof raw.lastMove !== "string") return null;
  if (raw.lastSquareIndex !== null) {
    if (
      typeof raw.lastSquareIndex !== "number" ||
      !Number.isInteger(raw.lastSquareIndex) ||
      raw.lastSquareIndex < 0 ||
      raw.lastSquareIndex >= board.length ||
      board[raw.lastSquareIndex] === null
    ) {
      return null;
    }
  }
  if (typeof raw.passedOnce !== "boolean") return null;

  return {
    v: 1,
    mode: raw.mode,
    board,
    currentPlayer: raw.currentPlayer,
    dice: [d0, d1],
    lastMove: raw.lastMove,
    lastSquareIndex: raw.lastSquareIndex,
    passedOnce: raw.passedOnce,
  };
}

export type MathBumpSaveResult = PassAndPlaySaveResult<MathBumpState>;

export const mathBumpStore = createPassAndPlayStore<MathBumpState>({
  storageKey: MATH_BUMP_STORAGE_KEY,
  parse: parseMathBumpState,
  isResumable: (state) => !getMathBumpOutcome(state).isOver && hasMathBumpProgress(state),
});

export function loadMathBumpSnapshot(storage?: StorageLike) {
  return mathBumpStore.loadSnapshot(storage);
}

export function loadMathBumpState(storage?: StorageLike): MathBumpState | null {
  return mathBumpStore.loadState(storage);
}

export function saveMathBumpStateChecked(
  state: MathBumpState,
  expectedRaw: string | null | undefined,
  storage?: StorageLike,
): MathBumpSaveResult {
  return mathBumpStore.saveStateChecked(state, expectedRaw, storage);
}

export function saveMathBumpState(state: MathBumpState, storage?: StorageLike): boolean {
  return mathBumpStore.saveState(state, storage);
}

export function clearMemoryMathBumpFallback(): void {
  mathBumpStore.clearMemoryFallback();
}

export function hasResumableMathBump(storage?: StorageLike): boolean {
  return mathBumpStore.hasResumable(storage);
}
