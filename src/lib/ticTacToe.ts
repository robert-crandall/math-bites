import {
  evaluateMake1Tokens,
  MAX_NUMBER,
  MAX_TOKENS,
  MIN_NUMBER,
  validateMake1DraftTokens,
} from "../puzzles/make1";
import { hasOnlyKeys, isPlainObject } from "../puzzles/types";
import { formatTokenSequence } from "./games";
import type { StorageLike } from "./storage";

export type TicTacToePlayer = "X" | "O";
export type TicTacToeCell = TicTacToePlayer | null;

export interface TicTacToeState {
  v: 1;
  board: TicTacToeCell[];
  currentPlayer: TicTacToePlayer;
  numbers: number[];
  tokens: string[];
  lastMove: string | null;
}

export interface TicTacToeOutcome {
  winner: TicTacToePlayer | null;
  winningLine: readonly [number, number, number] | null;
  isDraw: boolean;
  isOver: boolean;
}

export type TicTacToeFeedback =
  | { kind: "claimed"; message: string; square: number }
  | { kind: "passed"; message: string }
  | { kind: "error"; message: string };

export const TIC_TAC_TOE_STORAGE_KEY = "mathBites.v1.ticTacToe";
export const TIC_TAC_TOE_NUMBER_COUNT = 4;

export const TIC_TAC_TOE_RULES: readonly string[] = [
  "Squares 1 through 9 form a standard 3×3 Tic-Tac-Toe board.",
  "On your turn, combine all 4 random numbers (1–10) once into an expression equal to an open square (1–9), then tap Claim Square.",
  "Make 1 rules apply: +, −, ×, ÷, ( ), integer exponents (^, |e| ≤ 32), exact rational square roots (√), and factorials (!, 0–20); no unary minus, digit concatenation, or implicit multiplication.",
  "If your expression misses or hits a claimed square, you see what it evaluated to and can keep editing.",
  "Stuck? Tap Pass Turn to hand the board over with 4 fresh numbers. Three in a row wins!",
];

const WIN_LINES: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

const STATE_KEYS = ["v", "board", "currentPlayer", "numbers", "tokens", "lastMove"] as const;

function nextPlayerOf(player: TicTacToePlayer): TicTacToePlayer {
  return player === "X" ? "O" : "X";
}

export function dealTicTacToeNumbers(rng: () => number = Math.random): number[] {
  const span = MAX_NUMBER - MIN_NUMBER + 1;
  const out: number[] = [];
  for (let i = 0; i < TIC_TAC_TOE_NUMBER_COUNT; i += 1) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
    const n = MIN_NUMBER + Math.floor(clamped * span);
    out.push(Math.min(MAX_NUMBER, Math.max(MIN_NUMBER, n)));
  }
  return out;
}

export function getTicTacToeOutcome(board: readonly TicTacToeCell[]): TicTacToeOutcome {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    const mark = board[a];
    if (mark !== null && mark === board[b] && mark === board[c]) {
      return {
        winner: mark,
        winningLine: line,
        isDraw: false,
        isOver: true,
      };
    }
  }
  const isDraw = board.length === 9 && board.every((cell) => cell !== null);
  return {
    winner: null,
    winningLine: null,
    isDraw,
    isOver: isDraw,
  };
}

export function countRemainingTicTacToeNumbers(
  numbers: readonly number[],
  tokens: readonly string[],
): number {
  const usedCounts = new Map<number, number>();
  for (const tok of tokens) {
    const n = Number(tok);
    if (Number.isInteger(n) && String(n) === tok) {
      usedCounts.set(n, (usedCounts.get(n) ?? 0) + 1);
    }
  }
  const availCounts = new Map<number, number>();
  for (const n of numbers) {
    availCounts.set(n, (availCounts.get(n) ?? 0) + 1);
  }
  let usedTotal = 0;
  for (const [n, avail] of availCounts.entries()) {
    usedTotal += Math.min(avail, usedCounts.get(n) ?? 0);
  }
  return numbers.length - usedTotal;
}

export function hasTicTacToeProgress(state: TicTacToeState): boolean {
  return (
    state.board.some((cell) => cell !== null) ||
    state.tokens.length > 0 ||
    state.lastMove !== null
  );
}

export function createNewTicTacToeGame(rng: () => number = Math.random): TicTacToeState {
  return {
    v: 1,
    board: Array<TicTacToeCell>(9).fill(null),
    currentPlayer: "X",
    numbers: dealTicTacToeNumbers(rng),
    tokens: [],
    lastMove: null,
  };
}

export function appendTicTacToeToken(
  state: TicTacToeState,
  token: string,
): { state: TicTacToeState; error: string | null } {
  if (getTicTacToeOutcome(state.board).isOver) {
    return { state, error: null };
  }
  if (state.tokens.length >= MAX_TOKENS) {
    return { state, error: `Expression reached the ${MAX_TOKENS}-token limit.` };
  }
  const nextTokens = [...state.tokens, token];
  const valid = validateMake1DraftTokens({ numbers: state.numbers }, nextTokens);
  if (!valid.ok) {
    return { state, error: valid.error };
  }
  return {
    state: { ...state, tokens: nextTokens },
    error: null,
  };
}

export function backspaceTicTacToeToken(state: TicTacToeState): TicTacToeState {
  if (getTicTacToeOutcome(state.board).isOver || state.tokens.length === 0) {
    return state;
  }
  return {
    ...state,
    tokens: state.tokens.slice(0, -1),
  };
}

export function clearTicTacToeTokens(state: TicTacToeState): TicTacToeState {
  if (getTicTacToeOutcome(state.board).isOver || state.tokens.length === 0) {
    return state;
  }
  return {
    ...state,
    tokens: [],
  };
}

export function submitTicTacToeExpression(
  state: TicTacToeState,
  rng: () => number = Math.random,
): { state: TicTacToeState; feedback: TicTacToeFeedback } {
  if (getTicTacToeOutcome(state.board).isOver) {
    return {
      state,
      feedback: { kind: "error", message: "Game is already over." },
    };
  }
  if (state.tokens.length === 0) {
    return {
      state,
      feedback: {
        kind: "error",
        message: "Build an expression using all 4 numbers to claim a square (1–9).",
      },
    };
  }

  const evalRes = evaluateMake1Tokens({ numbers: state.numbers }, state.tokens);
  if (!evalRes.ok) {
    return {
      state,
      feedback: { kind: "error", message: evalRes.error },
    };
  }

  const val = evalRes.value;
  if (val.den !== 1n || val.num < 1n || val.num > 9n) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `Evaluates to ${val.formatDisplay()} - need a whole number from 1 to 9.`,
      },
    };
  }

  const square = Number(val.num);
  const existingOwner = state.board[square - 1];
  if (existingOwner !== null) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `Evaluates to ${square} - square ${square} is already claimed by ${existingOwner}.`,
      },
    };
  }

  const nextBoard = [...state.board];
  nextBoard[square - 1] = state.currentPlayer;
  const exprDisplay = formatTokenSequence(state.tokens);
  const lastMove = `Player ${state.currentPlayer} claimed ${square} with ${exprDisplay}`;
  const outcome = getTicTacToeOutcome(nextBoard);

  const nextState: TicTacToeState = outcome.isOver
    ? {
        ...state,
        board: nextBoard,
        tokens: [],
        lastMove,
      }
    : {
        ...state,
        board: nextBoard,
        currentPlayer: nextPlayerOf(state.currentPlayer),
        numbers: dealTicTacToeNumbers(rng),
        tokens: [],
        lastMove,
      };

  return {
    state: nextState,
    feedback: { kind: "claimed", message: lastMove, square },
  };
}

export function passTicTacToeTurn(
  state: TicTacToeState,
  rng: () => number = Math.random,
): { state: TicTacToeState; feedback: TicTacToeFeedback | null } {
  if (getTicTacToeOutcome(state.board).isOver) {
    return { state, feedback: null };
  }
  const nextPlayer = nextPlayerOf(state.currentPlayer);
  const lastMove = `Player ${state.currentPlayer} passed - Player ${nextPlayer}'s turn`;
  return {
    state: {
      ...state,
      currentPlayer: nextPlayer,
      numbers: dealTicTacToeNumbers(rng),
      tokens: [],
      lastMove,
    },
    feedback: { kind: "passed", message: lastMove },
  };
}

export function parseTicTacToeState(raw: unknown): TicTacToeState | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, STATE_KEYS) !== null) return null;
  if (raw.v !== 1) return null;
  if (raw.currentPlayer !== "X" && raw.currentPlayer !== "O") return null;

  if (!Array.isArray(raw.board) || raw.board.length !== 9) return null;
  const board: TicTacToeCell[] = [];
  for (const cell of raw.board) {
    if (cell !== "X" && cell !== "O" && cell !== null) return null;
    board.push(cell);
  }

  if (!Array.isArray(raw.numbers) || raw.numbers.length !== TIC_TAC_TOE_NUMBER_COUNT) return null;
  const numbers: number[] = [];
  for (const n of raw.numbers) {
    if (typeof n !== "number" || !Number.isInteger(n) || n < MIN_NUMBER || n > MAX_NUMBER) {
      return null;
    }
    numbers.push(n);
  }

  if (!Array.isArray(raw.tokens)) return null;
  const tokens: string[] = [];
  for (const tok of raw.tokens) {
    if (typeof tok !== "string") return null;
    tokens.push(tok);
  }
  if (!validateMake1DraftTokens({ numbers }, tokens).ok) return null;

  if (raw.lastMove !== null && typeof raw.lastMove !== "string") return null;

  return {
    v: 1,
    board,
    currentPlayer: raw.currentPlayer,
    numbers,
    tokens,
    lastMove: raw.lastMove,
  };
}

export type TicTacToeSaveResult =
  | { status: "saved"; raw: string }
  | { status: "conflict"; current: TicTacToeState | null; raw: string | null }
  | { status: "error" };

let memoryFallback: TicTacToeState | null = null;
let memoryFallbackBaseRaw: string | null | undefined = undefined;

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore unavailable storage.
  }
  return null;
}

function parseRawTicTacToeState(raw: string | null): TicTacToeState | null {
  if (raw === null) return null;
  try {
    return parseTicTacToeState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function loadTicTacToeSnapshot(storage?: StorageLike): {
  state: TicTacToeState | null;
  raw: string | null | undefined;
} {
  if (!storage && memoryFallback !== null) {
    return { state: memoryFallback, raw: memoryFallbackBaseRaw };
  }
  const target = resolveStorage(storage);
  if (!target) return { state: null, raw: undefined };
  try {
    const raw = target.getItem(TIC_TAC_TOE_STORAGE_KEY);
    return { state: parseRawTicTacToeState(raw), raw };
  } catch {
    return { state: null, raw: undefined };
  }
}

export function loadTicTacToeState(storage?: StorageLike): TicTacToeState | null {
  return loadTicTacToeSnapshot(storage).state;
}

export function saveTicTacToeStateChecked(
  state: TicTacToeState,
  expectedRaw: string | null | undefined,
  storage?: StorageLike,
): TicTacToeSaveResult {
  const target = resolveStorage(storage);
  if (!target) {
    if (!storage) {
      memoryFallback = state;
      memoryFallbackBaseRaw = undefined;
    }
    return { status: "error" };
  }
  try {
    if (expectedRaw !== undefined) {
      const currentRaw = target.getItem(TIC_TAC_TOE_STORAGE_KEY);
      if (currentRaw !== expectedRaw) {
        if (!storage) clearMemoryTicTacToeFallback();
        return {
          status: "conflict",
          current: parseRawTicTacToeState(currentRaw),
          raw: currentRaw,
        };
      }
    }
    const raw = JSON.stringify(state);
    target.setItem(TIC_TAC_TOE_STORAGE_KEY, raw);
    if (!storage) clearMemoryTicTacToeFallback();
    return { status: "saved", raw };
  } catch {
    if (!storage) {
      memoryFallback = state;
      memoryFallbackBaseRaw = expectedRaw;
    }
    return { status: "error" };
  }
}

export function saveTicTacToeState(state: TicTacToeState, storage?: StorageLike): boolean {
  return saveTicTacToeStateChecked(state, undefined, storage).status === "saved";
}

export function clearMemoryTicTacToeFallback(): void {
  memoryFallback = null;
  memoryFallbackBaseRaw = undefined;
}

export function hasResumableTicTacToe(storage?: StorageLike): boolean {
  const state = loadTicTacToeState(storage);
  if (!state) return false;
  return !getTicTacToeOutcome(state.board).isOver && hasTicTacToeProgress(state);
}
