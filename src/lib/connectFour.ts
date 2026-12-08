import { Rat, type Result } from "../puzzles/expr";
import { hasOnlyKeys, isPlainObject } from "../puzzles/types";
import { formatTokenSequence } from "./games";
import { createPassAndPlayStore, type PassAndPlaySaveResult } from "./passAndPlayStorage";
import type { StorageLike } from "./storage";

export type ConnectFourPlayer = "P1" | "P2";
export type ConnectFourCell = ConnectFourPlayer | null;
export type ConnectFourMode = "junior" | "classic" | "wild";

export interface ConnectFourModeMeta {
  value: ConnectFourMode;
  label: string;
  description: string;
  requiredNumbers: 2 | 3;
  guaranteedMatch: boolean;
  allowMulDiv: boolean;
}

export const CONNECT_FOUR_MODES: readonly ConnectFourModeMeta[] = [
  {
    value: "junior",
    label: "Junior",
    description: "Pick 2 of 3 tiles · + − · guaranteed match",
    requiredNumbers: 2,
    guaranteedMatch: true,
    allowMulDiv: false,
  },
  {
    value: "classic",
    label: "Classic",
    description: "All 3 tiles · + − · guaranteed match",
    requiredNumbers: 3,
    guaranteedMatch: true,
    allowMulDiv: false,
  },
  {
    value: "wild",
    label: "Wild",
    description: "All 3 tiles · + − × ÷ ( ) · pure random",
    requiredNumbers: 3,
    guaranteedMatch: false,
    allowMulDiv: true,
  },
];

export function connectFourModeMeta(mode: ConnectFourMode): ConnectFourModeMeta {
  return CONNECT_FOUR_MODES.find((m) => m.value === mode) ?? CONNECT_FOUR_MODES[1];
}

export const CONNECT_FOUR_ROWS = 6;
export const CONNECT_FOUR_COLS = 7;
export const CONNECT_FOUR_CELL_COUNT = CONNECT_FOUR_ROWS * CONNECT_FOUR_COLS;
export const CONNECT_FOUR_NUMBER_COUNT = 3;
export const CONNECT_FOUR_MIN_NUMBER = 1;
export const CONNECT_FOUR_MAX_NUMBER = 6;
export const CONNECT_FOUR_MAX_TOKENS = 24;
export const CONNECT_FOUR_STORAGE_KEY = "mathBites.v1.connectFour";

const MAX_GUARANTEED_DEAL_ATTEMPTS = 64;
// Together these cover every single column 1–7 in both Junior and Classic.
const GUARANTEED_FALLBACK_HANDS: readonly (readonly [number, number, number])[] = [
  [1, 2, 4],
  [1, 2, 3],
  [1, 5, 6],
];

const ADD_SUB_OPS = new Set(["+", "-"]);
const WILD_OPS = new Set(["+", "-", "*", "/", "(", ")"]);

export interface ConnectFourState {
  v: 1;
  mode: ConnectFourMode;
  board: ConnectFourCell[];
  currentPlayer: ConnectFourPlayer;
  numbers: number[];
  tokens: string[];
  lastMove: string | null;
  lastDropIndex: number | null;
  passedOnce: boolean;
}

export interface ConnectFourOutcome {
  winner: ConnectFourPlayer | null;
  winningLine: readonly number[] | null;
  isDraw: boolean;
  isOver: boolean;
}

export type ConnectFourFeedback =
  | { kind: "dropped"; message: string; column: number; row: number; cellIndex: number }
  | { kind: "passed"; message: string }
  | { kind: "error"; message: string };

export const CONNECT_FOUR_RULES: readonly string[] = [
  "Columns 1 through 7 form a classic 6-row Connect Four board.",
  "On your turn, you get 3 random numbers (1–6). Combine tiles to make an open column number (1–7), then tap Drop Disc.",
  "Junior uses any 2 of your 3 numbers with + or − (guaranteed match). Classic uses all 3 numbers with + or − (guaranteed match). Wild uses all 3 numbers with +, −, ×, ÷, and ( ) on pure random deals.",
  "If your expression misses or hits a full column, you see what it evaluated to and can keep editing.",
  "Stuck? Tap Pass Turn to hand the exact same 3 numbers to the other player. If they pass too, 3 fresh numbers are dealt back to the first player. First to 4 in a row wins!",
];

const STATE_KEYS = [
  "v",
  "mode",
  "board",
  "currentPlayer",
  "numbers",
  "tokens",
  "lastMove",
  "lastDropIndex",
  "passedOnce",
] as const;

function nextPlayerOf(player: ConnectFourPlayer): ConnectFourPlayer {
  return player === "P1" ? "P2" : "P1";
}

export function connectFourPlayerLabel(player: ConnectFourPlayer): string {
  return player === "P1" ? "Player 1" : "Player 2";
}

export function connectFourCellIndex(row: number, col: number): number {
  return row * CONNECT_FOUR_COLS + col;
}

export function findConnectFourDropRow(
  board: readonly ConnectFourCell[],
  colIndex: number,
): number {
  if (colIndex < 0 || colIndex >= CONNECT_FOUR_COLS) return -1;
  for (let row = CONNECT_FOUR_ROWS - 1; row >= 0; row -= 1) {
    if (board[connectFourCellIndex(row, colIndex)] === null) {
      return row;
    }
  }
  return -1;
}

export function isConnectFourColumnFull(
  board: readonly ConnectFourCell[],
  colIndex: number,
): boolean {
  return findConnectFourDropRow(board, colIndex) === -1;
}

function openColumnMask(board: readonly ConnectFourCell[]): number {
  let mask = 0;
  for (let col = 0; col < CONNECT_FOUR_COLS; col += 1) {
    if (findConnectFourDropRow(board, col) !== -1) {
      mask |= 1 << col;
    }
  }
  return mask;
}

function drawUniformConnectFourNumbers(rng: () => number): number[] {
  const span = CONNECT_FOUR_MAX_NUMBER - CONNECT_FOUR_MIN_NUMBER + 1;
  const out: number[] = [];
  for (let i = 0; i < CONNECT_FOUR_NUMBER_COUNT; i += 1) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
    const n = CONNECT_FOUR_MIN_NUMBER + Math.floor(clamped * span);
    out.push(Math.min(CONNECT_FOUR_MAX_NUMBER, Math.max(CONNECT_FOUR_MIN_NUMBER, n)));
  }
  return out;
}

function addColumnBit(mask: number, value: number): number {
  if (Number.isInteger(value) && value >= 1 && value <= CONNECT_FOUR_COLS) {
    return mask | (1 << (value - 1));
  }
  return mask;
}

const PERMS_3: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

export function getReachableConnectFourColumnMask(
  numbers: readonly number[],
  mode: ConnectFourMode,
): number {
  if (numbers.length !== CONNECT_FOUR_NUMBER_COUNT) return 0;

  if (mode === "junior") {
    let mask = 0;
    for (let i = 0; i < CONNECT_FOUR_NUMBER_COUNT; i += 1) {
      for (let j = 0; j < CONNECT_FOUR_NUMBER_COUNT; j += 1) {
        if (i === j) continue;
        mask = addColumnBit(mask, numbers[i] + numbers[j]);
        mask = addColumnBit(mask, numbers[i] - numbers[j]);
      }
    }
    return mask;
  }

  if (mode === "classic") {
    let mask = 0;
    for (const [i, j, k] of PERMS_3) {
      const a = numbers[i];
      const b = numbers[j];
      const c = numbers[k];
      mask = addColumnBit(mask, a + b + c);
      mask = addColumnBit(mask, a + b - c);
      mask = addColumnBit(mask, a - b + c);
      mask = addColumnBit(mask, a - b - c);
    }
    return mask;
  }

  // Wild: all 3 tiles with +, -, *, /, ( )
  const fullMask = (1 << CONNECT_FOUR_NUMBER_COUNT) - 1;
  const dp: Map<string, Rat>[] = Array.from({ length: fullMask + 1 }, () => new Map());
  for (let i = 0; i < CONNECT_FOUR_NUMBER_COUNT; i += 1) {
    const val = Rat.fromInt(numbers[i]);
    dp[1 << i].set(`${val.num}/${val.den}`, val);
  }
  for (let subset = 1; subset <= fullMask; subset += 1) {
    if ((subset & (subset - 1)) === 0) continue;
    const targetMap = dp[subset];
    for (let left = (subset - 1) & subset; left > 0; left = (left - 1) & subset) {
      const right = subset ^ left;
      const doCommutative = left < right;
      for (const a of dp[left].values()) {
        for (const b of dp[right].values()) {
          if (doCommutative) {
            const sum = a.add(b);
            if (sum.ok) targetMap.set(`${sum.value.num}/${sum.value.den}`, sum.value);
            const prod = a.mul(b);
            if (prod.ok) targetMap.set(`${prod.value.num}/${prod.value.den}`, prod.value);
          }
          const diff = a.sub(b);
          if (diff.ok) targetMap.set(`${diff.value.num}/${diff.value.den}`, diff.value);
          if (b.num !== 0n) {
            const quot = a.div(b);
            if (quot.ok) targetMap.set(`${quot.value.num}/${quot.value.den}`, quot.value);
          }
        }
      }
    }
  }

  let mask = 0;
  const fullMap = dp[fullMask];
  for (let col = 1; col <= CONNECT_FOUR_COLS; col += 1) {
    if (fullMap.has(`${col}/1`)) {
      mask |= 1 << (col - 1);
    }
  }
  return mask;
}

export function canMakeAnyConnectFourColumn(
  numbers: readonly number[],
  board: readonly ConnectFourCell[],
  mode: ConnectFourMode,
): boolean {
  const open = openColumnMask(board);
  if (open === 0) return false;
  return (getReachableConnectFourColumnMask(numbers, mode) & open) !== 0;
}

export function dealConnectFourNumbers(
  rng: () => number = Math.random,
  options?: { mode: ConnectFourMode; board: readonly ConnectFourCell[] },
): number[] {
  if (
    !options ||
    !connectFourModeMeta(options.mode).guaranteedMatch ||
    openColumnMask(options.board) === 0
  ) {
    return drawUniformConnectFourNumbers(rng);
  }
  for (let attempt = 0; attempt < MAX_GUARANTEED_DEAL_ATTEMPTS; attempt += 1) {
    const candidate = drawUniformConnectFourNumbers(rng);
    if (canMakeAnyConnectFourColumn(candidate, options.board, options.mode)) {
      return candidate;
    }
  }
  for (const fallback of GUARANTEED_FALLBACK_HANDS) {
    if (canMakeAnyConnectFourColumn(fallback, options.board, options.mode)) {
      return [...fallback];
    }
  }
  return [...GUARANTEED_FALLBACK_HANDS[0]];
}

const WIN_DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, 1], // horizontal
  [1, 0], // vertical
  [1, 1], // diagonal down-right
  [1, -1], // diagonal down-left
];

export function getConnectFourOutcome(board: readonly ConnectFourCell[]): ConnectFourOutcome {
  let winner: ConnectFourPlayer | null = null;
  const winCells = new Set<number>();

  for (let row = 0; row < CONNECT_FOUR_ROWS; row += 1) {
    for (let col = 0; col < CONNECT_FOUR_COLS; col += 1) {
      const mark = board[connectFourCellIndex(row, col)];
      if (mark === null) continue;
      for (const [dr, dc] of WIN_DIRECTIONS) {
        const endRow = row + dr * 3;
        const endCol = col + dc * 3;
        if (
          endRow < 0 ||
          endRow >= CONNECT_FOUR_ROWS ||
          endCol < 0 ||
          endCol >= CONNECT_FOUR_COLS
        ) {
          continue;
        }
        const i0 = connectFourCellIndex(row, col);
        const i1 = connectFourCellIndex(row + dr, col + dc);
        const i2 = connectFourCellIndex(row + dr * 2, col + dc * 2);
        const i3 = connectFourCellIndex(endRow, endCol);
        if (board[i1] === mark && board[i2] === mark && board[i3] === mark) {
          if (winner === null) {
            winner = mark;
          }
          if (winner === mark) {
            winCells.add(i0);
            winCells.add(i1);
            winCells.add(i2);
            winCells.add(i3);
          }
        }
      }
    }
  }

  if (winner !== null) {
    return {
      winner,
      winningLine: Array.from(winCells).sort((a, b) => a - b),
      isDraw: false,
      isOver: true,
    };
  }

  const isDraw =
    board.length === CONNECT_FOUR_CELL_COUNT && board.every((cell) => cell !== null);
  return {
    winner: null,
    winningLine: null,
    isDraw,
    isOver: isDraw,
  };
}

type ParsedTok =
  | { kind: "num"; value: number }
  | { kind: "+" | "-" | "*" | "/" | "(" | ")" };

function parseConnectFourToken(raw: string, mode: ConnectFourMode): Result<ParsedTok> {
  const meta = connectFourModeMeta(mode);
  if (meta.allowMulDiv ? WILD_OPS.has(raw) : ADD_SUB_OPS.has(raw)) {
    return { ok: true, value: { kind: raw as "+" | "-" | "*" | "/" | "(" | ")" } };
  }
  if (!meta.allowMulDiv && WILD_OPS.has(raw)) {
    return { ok: false, error: `${meta.label} mode uses + and − only.` };
  }
  if (/^[1-6]$/.test(raw)) {
    return { ok: true, value: { kind: "num", value: Number(raw) } };
  }
  return { ok: false, error: `Invalid token '${raw}'.` };
}

function checkConnectFourNumberUsage(
  numbers: readonly number[],
  tokens: readonly ParsedTok[],
  mode: ConnectFourMode,
  requireExactCount: boolean,
): Result<void> {
  const meta = connectFourModeMeta(mode);
  const available = new Map<number, number>();
  for (const n of numbers) {
    available.set(n, (available.get(n) ?? 0) + 1);
  }

  const used = new Map<number, number>();
  let usedTotal = 0;
  for (const tok of tokens) {
    if (tok.kind !== "num") continue;
    const limit = available.get(tok.value) ?? 0;
    if (limit === 0) {
      return { ok: false, error: `Number ${tok.value} is not in this hand.` };
    }
    const nextCount = (used.get(tok.value) ?? 0) + 1;
    if (nextCount > limit) {
      return {
        ok: false,
        error: `Number ${tok.value} is only in this hand ${limit} ${limit === 1 ? "time" : "times"}.`,
      };
    }
    used.set(tok.value, nextCount);
    usedTotal += 1;
    if (usedTotal > meta.requiredNumbers) {
      return {
        ok: false,
        error: `${meta.label} mode uses any ${meta.requiredNumbers} of the ${CONNECT_FOUR_NUMBER_COUNT} numbers.`,
      };
    }
  }

  if (requireExactCount && usedTotal !== meta.requiredNumbers) {
    if (meta.requiredNumbers === 2) {
      const need = 2 - usedTotal;
      return {
        ok: false,
        error: `Pick 2 of your 3 numbers (${need} more needed).`,
      };
    }
    const missing: string[] = [];
    const sortedNums = Array.from(available.keys()).sort((a, b) => a - b);
    for (const n of sortedNums) {
      const limit = available.get(n)!;
      const count = used.get(n) ?? 0;
      for (let k = count; k < limit; k += 1) {
        missing.push(String(n));
      }
    }
    return {
      ok: false,
      error: `Use all 3 numbers (missing: ${missing.join(", ")}).`,
    };
  }

  return { ok: true, value: undefined };
}

class ConnectFourParser {
  private readonly tokens: readonly ParsedTok[];
  pos = 0;

  constructor(tokens: readonly ParsedTok[]) {
    this.tokens = tokens;
  }

  private peek(): ParsedTok | undefined {
    return this.tokens[this.pos];
  }

  private next(): ParsedTok | undefined {
    const tok = this.tokens[this.pos];
    if (tok !== undefined) this.pos += 1;
    return tok;
  }

  parseExpr(): Result<Rat> {
    let accRes = this.parseTerm();
    if (!accRes.ok) return accRes;
    let acc = accRes.value;

    while (true) {
      const p = this.peek();
      if (!p || (p.kind !== "+" && p.kind !== "-")) break;
      this.next();
      const rhsRes = this.parseTerm();
      if (!rhsRes.ok) return rhsRes;
      accRes = p.kind === "+" ? acc.add(rhsRes.value) : acc.sub(rhsRes.value);
      if (!accRes.ok) return accRes;
      acc = accRes.value;
    }
    return { ok: true, value: acc };
  }

  private parseTerm(): Result<Rat> {
    let accRes = this.parsePrimary();
    if (!accRes.ok) return accRes;
    let acc = accRes.value;

    while (true) {
      const p = this.peek();
      if (!p || (p.kind !== "*" && p.kind !== "/")) break;
      this.next();
      const rhsRes = this.parsePrimary();
      if (!rhsRes.ok) return rhsRes;
      if (p.kind === "/" && rhsRes.value.num === 0n) {
        return { ok: false, error: "Division by zero is not allowed." };
      }
      accRes = p.kind === "*" ? acc.mul(rhsRes.value) : acc.div(rhsRes.value);
      if (!accRes.ok) return accRes;
      acc = accRes.value;
    }
    return { ok: true, value: acc };
  }

  private parsePrimary(): Result<Rat> {
    const tok = this.next();
    if (!tok) {
      return { ok: false, error: "Expression is incomplete." };
    }
    if (tok.kind === "num") {
      return { ok: true, value: Rat.fromInt(tok.value) };
    }
    if (tok.kind === "(") {
      const inner = this.parseExpr();
      if (!inner.ok) return inner;
      if (this.next()?.kind !== ")") {
        return { ok: false, error: "Unclosed '(' - add a matching ')'." };
      }
      return inner;
    }
    if (tok.kind === "-") {
      return { ok: false, error: "Unary minus is not allowed; put a number first." };
    }
    if (tok.kind === ")") {
      return { ok: false, error: "Unexpected ')'." };
    }
    return { ok: false, error: "Put a number before an operator." };
  }
}

export function validateConnectFourDraftTokens(
  numbers: readonly number[],
  rawTokens: readonly string[],
  mode: ConnectFourMode,
): Result<void> {
  if (rawTokens.length > CONNECT_FOUR_MAX_TOKENS) {
    return { ok: false, error: `Expression reached the ${CONNECT_FOUR_MAX_TOKENS}-token limit.` };
  }
  const parsed: ParsedTok[] = [];
  for (const raw of rawTokens) {
    const t = parseConnectFourToken(raw, mode);
    if (!t.ok) return t;
    parsed.push(t.value);
  }
  return checkConnectFourNumberUsage(numbers, parsed, mode, false);
}

export function evaluateConnectFourTokens(
  numbers: readonly number[],
  rawTokens: readonly string[],
  mode: ConnectFourMode,
): Result<Rat> {
  if (rawTokens.length === 0) {
    const req = connectFourModeMeta(mode).requiredNumbers;
    return {
      ok: false,
      error:
        req === 2
          ? "Build an expression using 2 of your 3 numbers to drop into a column (1–7)."
          : "Build an expression using all 3 numbers to drop into a column (1–7).",
    };
  }
  if (rawTokens.length > CONNECT_FOUR_MAX_TOKENS) {
    return { ok: false, error: `Expression reached the ${CONNECT_FOUR_MAX_TOKENS}-token limit.` };
  }
  const parsed: ParsedTok[] = [];
  for (const raw of rawTokens) {
    const t = parseConnectFourToken(raw, mode);
    if (!t.ok) return t;
    parsed.push(t.value);
  }
  const usage = checkConnectFourNumberUsage(numbers, parsed, mode, true);
  if (!usage.ok) return usage;

  const parser = new ConnectFourParser(parsed);
  const val = parser.parseExpr();
  if (!val.ok) return val;
  if (parser.pos !== parsed.length) {
    return { ok: false, error: "Put an operator between numbers." };
  }
  return val;
}

export function countUsedConnectFourNumbers(tokens: readonly string[]): number {
  let count = 0;
  for (const tok of tokens) {
    if (/^[1-6]$/.test(tok)) {
      count += 1;
    }
  }
  return count;
}

export function hasConnectFourTurnActivity(state: ConnectFourState): boolean {
  return state.board.some((cell) => cell !== null) || state.lastMove !== null;
}

export function hasConnectFourProgress(state: ConnectFourState): boolean {
  return hasConnectFourTurnActivity(state) || state.tokens.length > 0;
}

export function createNewConnectFourGame(
  rng: () => number = Math.random,
  mode: ConnectFourMode = "classic",
): ConnectFourState {
  const meta = connectFourModeMeta(mode);
  const board = Array<ConnectFourCell>(CONNECT_FOUR_CELL_COUNT).fill(null);
  return {
    v: 1,
    mode: meta.value,
    board,
    currentPlayer: "P1",
    numbers: dealConnectFourNumbers(rng, { mode: meta.value, board }),
    tokens: [],
    lastMove: null,
    lastDropIndex: null,
    passedOnce: false,
  };
}

export function appendConnectFourToken(
  state: ConnectFourState,
  token: string,
): { state: ConnectFourState; error: string | null } {
  if (getConnectFourOutcome(state.board).isOver) {
    return { state, error: null };
  }
  const nextTokens = [...state.tokens, token];
  const valid = validateConnectFourDraftTokens(state.numbers, nextTokens, state.mode);
  if (!valid.ok) {
    return { state, error: valid.error };
  }
  return {
    state: { ...state, tokens: nextTokens },
    error: null,
  };
}

export function backspaceConnectFourToken(state: ConnectFourState): ConnectFourState {
  if (getConnectFourOutcome(state.board).isOver || state.tokens.length === 0) {
    return state;
  }
  return {
    ...state,
    tokens: state.tokens.slice(0, -1),
  };
}

export function clearConnectFourTokens(state: ConnectFourState): ConnectFourState {
  if (getConnectFourOutcome(state.board).isOver || state.tokens.length === 0) {
    return state;
  }
  return {
    ...state,
    tokens: [],
  };
}

export function submitConnectFourExpression(
  state: ConnectFourState,
  rng: () => number = Math.random,
): { state: ConnectFourState; feedback: ConnectFourFeedback } {
  if (getConnectFourOutcome(state.board).isOver) {
    return {
      state,
      feedback: { kind: "error", message: "Game is already over." },
    };
  }

  const evalRes = evaluateConnectFourTokens(state.numbers, state.tokens, state.mode);
  if (!evalRes.ok) {
    return {
      state,
      feedback: { kind: "error", message: evalRes.error },
    };
  }

  const val = evalRes.value;
  if (val.den !== 1n || val.num < 1n || val.num > BigInt(CONNECT_FOUR_COLS)) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `Evaluates to ${val.formatDisplay()} - need a whole number from 1 to ${CONNECT_FOUR_COLS}.`,
      },
    };
  }

  const colNum = Number(val.num);
  const colIndex = colNum - 1;
  const dropRow = findConnectFourDropRow(state.board, colIndex);
  if (dropRow === -1) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `Evaluates to ${colNum} - column ${colNum} is full.`,
      },
    };
  }

  const cellIndex = connectFourCellIndex(dropRow, colIndex);
  const nextBoard = [...state.board];
  nextBoard[cellIndex] = state.currentPlayer;
  const exprDisplay = formatTokenSequence(state.tokens);
  const lastMove = `${connectFourPlayerLabel(state.currentPlayer)} dropped in column ${colNum} with ${exprDisplay}`;
  const outcome = getConnectFourOutcome(nextBoard);

  const nextState: ConnectFourState = outcome.isOver
    ? {
        ...state,
        board: nextBoard,
        tokens: [],
        lastMove,
        lastDropIndex: cellIndex,
        passedOnce: false,
      }
    : {
        ...state,
        board: nextBoard,
        currentPlayer: nextPlayerOf(state.currentPlayer),
        numbers: dealConnectFourNumbers(rng, { mode: state.mode, board: nextBoard }),
        tokens: [],
        lastMove,
        lastDropIndex: cellIndex,
        passedOnce: false,
      };

  return {
    state: nextState,
    feedback: { kind: "dropped", message: lastMove, column: colNum, row: dropRow, cellIndex },
  };
}

export function passConnectFourTurn(
  state: ConnectFourState,
  rng: () => number = Math.random,
): { state: ConnectFourState; feedback: ConnectFourFeedback | null } {
  if (getConnectFourOutcome(state.board).isOver) {
    return { state, feedback: null };
  }
  const nextPlayer = nextPlayerOf(state.currentPlayer);
  if (!state.passedOnce) {
    const lastMove = `${connectFourPlayerLabel(state.currentPlayer)} passed - same numbers for ${connectFourPlayerLabel(nextPlayer)}`;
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
  const lastMove = `Both players passed - fresh numbers for ${connectFourPlayerLabel(nextPlayer)}`;
  return {
    state: {
      ...state,
      currentPlayer: nextPlayer,
      numbers: dealConnectFourNumbers(rng, { mode: state.mode, board: state.board }),
      tokens: [],
      lastMove,
      passedOnce: false,
    },
    feedback: { kind: "passed", message: lastMove },
  };
}

function hasValidGravity(board: readonly ConnectFourCell[]): boolean {
  for (let col = 0; col < CONNECT_FOUR_COLS; col += 1) {
    let sawDisc = false;
    for (let row = 0; row < CONNECT_FOUR_ROWS; row += 1) {
      const cell = board[connectFourCellIndex(row, col)];
      if (cell !== null) {
        sawDisc = true;
      } else if (sawDisc) {
        return false;
      }
    }
  }
  return true;
}

export function parseConnectFourState(raw: unknown): ConnectFourState | null {
  if (!isPlainObject(raw)) return null;
  if (raw.v !== 1) return null;
  if (hasOnlyKeys(raw, STATE_KEYS) !== null) return null;
  if (raw.mode !== "junior" && raw.mode !== "classic" && raw.mode !== "wild") return null;
  if (raw.currentPlayer !== "P1" && raw.currentPlayer !== "P2") return null;

  if (!Array.isArray(raw.board) || raw.board.length !== CONNECT_FOUR_CELL_COUNT) return null;
  const board: ConnectFourCell[] = [];
  for (const cell of raw.board) {
    if (cell !== "P1" && cell !== "P2" && cell !== null) return null;
    board.push(cell);
  }
  if (!hasValidGravity(board)) return null;

  if (!Array.isArray(raw.numbers) || raw.numbers.length !== CONNECT_FOUR_NUMBER_COUNT) return null;
  const numbers: number[] = [];
  for (const n of raw.numbers) {
    if (
      typeof n !== "number" ||
      !Number.isInteger(n) ||
      n < CONNECT_FOUR_MIN_NUMBER ||
      n > CONNECT_FOUR_MAX_NUMBER
    ) {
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
  if (!validateConnectFourDraftTokens(numbers, tokens, raw.mode).ok) return null;

  if (raw.lastMove !== null && typeof raw.lastMove !== "string") return null;
  if (raw.lastDropIndex !== null) {
    if (
      typeof raw.lastDropIndex !== "number" ||
      !Number.isInteger(raw.lastDropIndex) ||
      raw.lastDropIndex < 0 ||
      raw.lastDropIndex >= CONNECT_FOUR_CELL_COUNT ||
      board[raw.lastDropIndex] === null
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
    numbers,
    tokens,
    lastMove: raw.lastMove,
    lastDropIndex: raw.lastDropIndex,
    passedOnce: raw.passedOnce,
  };
}

export type ConnectFourSaveResult = PassAndPlaySaveResult<ConnectFourState>;

export const connectFourStore = createPassAndPlayStore<ConnectFourState>({
  storageKey: CONNECT_FOUR_STORAGE_KEY,
  parse: parseConnectFourState,
  isResumable: (state) => !getConnectFourOutcome(state.board).isOver && hasConnectFourProgress(state),
});

export function loadConnectFourSnapshot(storage?: StorageLike) {
  return connectFourStore.loadSnapshot(storage);
}

export function loadConnectFourState(storage?: StorageLike): ConnectFourState | null {
  return connectFourStore.loadState(storage);
}

export function saveConnectFourStateChecked(
  state: ConnectFourState,
  expectedRaw: string | null | undefined,
  storage?: StorageLike,
): ConnectFourSaveResult {
  return connectFourStore.saveStateChecked(state, expectedRaw, storage);
}

export function saveConnectFourState(state: ConnectFourState, storage?: StorageLike): boolean {
  return connectFourStore.saveState(state, storage);
}

export function clearMemoryConnectFourFallback(): void {
  connectFourStore.clearMemoryFallback();
}

export function hasResumableConnectFour(storage?: StorageLike): boolean {
  return connectFourStore.hasResumable(storage);
}
