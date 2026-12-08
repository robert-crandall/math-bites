import { Rat } from "../puzzles/expr";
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
export type TicTacToeMode = "guaranteed" | "random";

export interface TicTacToeState {
  v: 2;
  board: TicTacToeCell[];
  currentPlayer: TicTacToePlayer;
  numbers: number[];
  tokens: string[];
  lastMove: string | null;
  mode: TicTacToeMode;
  passedOnce: boolean;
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

export const TIC_TAC_TOE_STORAGE_KEY = "mathBites.v2.ticTacToe";
export const LEGACY_TIC_TAC_TOE_STORAGE_KEY = "mathBites.v1.ticTacToe";
export const TIC_TAC_TOE_NUMBER_COUNT = 4;

const MAX_GUARANTEED_DEAL_ATTEMPTS = 64;
const GUARANTEED_FALLBACK_HAND: readonly number[] = [1, 2, 3, 4];

export const TIC_TAC_TOE_RULES: readonly string[] = [
  "Squares 1 through 9 form a standard 3×3 Tic-Tac-Toe board.",
  "On your turn, combine all 4 random numbers (1–10) once into an expression equal to an open square (1–9), then tap Claim Square.",
  "Make 1 rules apply: +, −, ×, ÷, ( ), integer exponents (^, |e| ≤ 32), exact rational square roots (√), and factorials (!, 0–20); no unary minus, digit concatenation, or implicit multiplication.",
  "If your expression misses or hits a claimed square, you see what it evaluated to and can keep editing.",
  "Stuck? Tap Pass Turn to hand the same 4 numbers to the other player. If they pass too, 4 fresh numbers are dealt back to the first player. Three in a row wins!",
  "When starting a new game, choose Guaranteed match (every deal can make an open square) or Match not guaranteed (pure random 1–10 deals).",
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

const V1_STATE_KEYS = ["v", "board", "currentPlayer", "numbers", "tokens", "lastMove"] as const;
const V2_STATE_KEYS = [...V1_STATE_KEYS, "mode", "passedOnce"] as const;

// Memoized by sorted 4-number multiset key (at most C(13, 4) = 715 entries).
const reachableMaskCache = new Map<string, number>();

function nextPlayerOf(player: TicTacToePlayer): TicTacToePlayer {
  return player === "X" ? "O" : "X";
}

function drawUniformTicTacToeNumbers(rng: () => number): number[] {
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

function openSquareMask(board: readonly TicTacToeCell[]): number {
  let mask = 0;
  for (let i = 0; i < 9; i += 1) {
    if (board[i] === null) {
      mask |= 1 << i;
    }
  }
  return mask;
}

function wrapCompoundTokens(tokens: readonly string[]): string[] {
  return tokens.length > 1 ? ["(", ...tokens, ")"] : [...tokens];
}

function getReachableSquareMask(numbers: readonly number[]): number {
  const sorted = [...numbers].sort((a, b) => a - b);
  const cacheKey = sorted.join(",");
  const cached = reachableMaskCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const count = sorted.length;
  const fullMask = (1 << count) - 1;
  const dp: Map<string, { val: Rat; tokens: string[] }>[] = Array.from(
    { length: fullMask + 1 },
    () => new Map(),
  );

  for (let i = 0; i < count; i += 1) {
    const val = Rat.fromInt(sorted[i]);
    dp[1 << i].set(`${val.num}/${val.den}`, { val, tokens: [String(sorted[i])] });
  }

  for (let mask = 1; mask <= fullMask; mask += 1) {
    if ((mask & (mask - 1)) === 0) continue;
    const targetMap = dp[mask];

    for (let left = (mask - 1) & mask; left > 0; left = (left - 1) & mask) {
      const right = mask ^ left;
      const leftMap = dp[left];
      const rightMap = dp[right];
      const doCommutative = left < right;

      for (const a of leftMap.values()) {
        for (const b of rightMap.values()) {
          if (doCommutative) {
            const sum = a.val.add(b.val);
            if (sum.ok) {
              const k = `${sum.value.num}/${sum.value.den}`;
              if (!targetMap.has(k)) {
                targetMap.set(k, {
                  val: sum.value,
                  tokens: [...wrapCompoundTokens(a.tokens), "+", ...wrapCompoundTokens(b.tokens)],
                });
              }
            }
            const prod = a.val.mul(b.val);
            if (prod.ok) {
              const k = `${prod.value.num}/${prod.value.den}`;
              if (!targetMap.has(k)) {
                targetMap.set(k, {
                  val: prod.value,
                  tokens: [...wrapCompoundTokens(a.tokens), "*", ...wrapCompoundTokens(b.tokens)],
                });
              }
            }
          }

          const diff = a.val.sub(b.val);
          if (diff.ok) {
            const k = `${diff.value.num}/${diff.value.den}`;
            if (!targetMap.has(k)) {
              targetMap.set(k, {
                val: diff.value,
                tokens: [...wrapCompoundTokens(a.tokens), "-", ...wrapCompoundTokens(b.tokens)],
              });
            }
          }

          if (b.val.num !== 0n) {
            const quot = a.val.div(b.val);
            if (quot.ok) {
              const k = `${quot.value.num}/${quot.value.den}`;
              if (!targetMap.has(k)) {
                targetMap.set(k, {
                  val: quot.value,
                  tokens: [...wrapCompoundTokens(a.tokens), "/", ...wrapCompoundTokens(b.tokens)],
                });
              }
            }
          }
        }
      }
    }
  }

  let reachable = 0;
  const fullMap = dp[fullMask];
  for (let sq = 1; sq <= 9; sq += 1) {
    const witness = fullMap.get(`${sq}/1`);
    if (!witness) continue;
    const verified = evaluateMake1Tokens({ numbers: sorted }, witness.tokens);
    if (verified.ok && verified.value.den === 1n && verified.value.num === BigInt(sq)) {
      reachable |= 1 << (sq - 1);
    }
  }

  reachableMaskCache.set(cacheKey, reachable);
  return reachable;
}

export function canMakeAnyTicTacToeSquare(
  numbers: readonly number[],
  board: readonly TicTacToeCell[],
): boolean {
  const open = openSquareMask(board);
  if (open === 0) return false;
  return (getReachableSquareMask(numbers) & open) !== 0;
}

export function dealTicTacToeNumbers(
  rng: () => number = Math.random,
  options?: { mode: TicTacToeMode; board: readonly TicTacToeCell[] },
): number[] {
  if (!options || options.mode === "random" || openSquareMask(options.board) === 0) {
    return drawUniformTicTacToeNumbers(rng);
  }
  for (let attempt = 0; attempt < MAX_GUARANTEED_DEAL_ATTEMPTS; attempt += 1) {
    const candidate = drawUniformTicTacToeNumbers(rng);
    if (canMakeAnyTicTacToeSquare(candidate, options.board)) {
      return candidate;
    }
  }
  return [...GUARANTEED_FALLBACK_HAND];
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

export function hasTicTacToeTurnActivity(state: TicTacToeState): boolean {
  return state.board.some((cell) => cell !== null) || state.lastMove !== null;
}

export function hasTicTacToeProgress(state: TicTacToeState): boolean {
  return hasTicTacToeTurnActivity(state) || state.tokens.length > 0;
}

export function createNewTicTacToeGame(
  rng: () => number = Math.random,
  mode: TicTacToeMode = "guaranteed",
): TicTacToeState {
  const board = Array<TicTacToeCell>(9).fill(null);
  return {
    v: 2,
    board,
    currentPlayer: "X",
    numbers: dealTicTacToeNumbers(rng, { mode, board }),
    tokens: [],
    lastMove: null,
    mode,
    passedOnce: false,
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
        passedOnce: false,
      }
    : {
        ...state,
        board: nextBoard,
        currentPlayer: nextPlayerOf(state.currentPlayer),
        numbers: dealTicTacToeNumbers(rng, { mode: state.mode, board: nextBoard }),
        tokens: [],
        lastMove,
        passedOnce: false,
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
  if (!state.passedOnce) {
    const lastMove = `Player ${state.currentPlayer} passed - same numbers for Player ${nextPlayer}`;
    return {
      state: {
        ...state,
        currentPlayer: nextPlayer,
        tokens: [],
        lastMove,
        passedOnce: true,
      },
      feedback: { kind: "passed", message: lastMove },
    };
  }
  const lastMove = `Both players passed - fresh numbers for Player ${nextPlayer}`;
  return {
    state: {
      ...state,
      currentPlayer: nextPlayer,
      numbers: dealTicTacToeNumbers(rng, { mode: state.mode, board: state.board }),
      tokens: [],
      lastMove,
      passedOnce: false,
    },
    feedback: { kind: "passed", message: lastMove },
  };
}

export function parseTicTacToeState(raw: unknown): TicTacToeState | null {
  if (!isPlainObject(raw)) return null;
  const isV1 = raw.v === 1;
  const isV2 = raw.v === 2;
  if (!isV1 && !isV2) return null;
  if (hasOnlyKeys(raw, isV1 ? V1_STATE_KEYS : V2_STATE_KEYS) !== null) return null;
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

  let mode: TicTacToeMode = "random";
  let passedOnce = false;
  if (isV2) {
    if (raw.mode !== "guaranteed" && raw.mode !== "random") return null;
    if (typeof raw.passedOnce !== "boolean") return null;
    mode = raw.mode;
    passedOnce = raw.passedOnce;
  }

  return {
    v: 2,
    board,
    currentPlayer: raw.currentPlayer,
    numbers,
    tokens,
    lastMove: raw.lastMove,
    mode,
    passedOnce,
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

export function loadTicTacToeSnapshot(
  storage?: StorageLike,
  options?: { allowLegacyFallback?: boolean },
): {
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
    if (raw !== null) {
      return { state: parseRawTicTacToeState(raw), raw };
    }
    if (options?.allowLegacyFallback !== false) {
      const legacyRaw = target.getItem(LEGACY_TIC_TAC_TOE_STORAGE_KEY);
      if (legacyRaw !== null) {
        const migrated = parseRawTicTacToeState(legacyRaw);
        if (migrated !== null) {
          return { state: migrated, raw: null };
        }
      }
    }
    return { state: null, raw: null };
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
    try {
      if (target.getItem(LEGACY_TIC_TAC_TOE_STORAGE_KEY) !== null) {
        target.removeItem(LEGACY_TIC_TAC_TOE_STORAGE_KEY);
      }
    } catch {
      // Non-fatal: v2 key is already written.
    }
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
