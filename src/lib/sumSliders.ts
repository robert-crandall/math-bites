import { hasOnlyKeys, isPlainObject } from "../puzzles/types";
import { createPassAndPlayStore, type PassAndPlaySaveResult } from "./passAndPlayStorage";
import type { StorageLike } from "./storage";

export type SumSlidersPlayer = "P1" | "P2";
export type SumSlidersCell = SumSlidersPlayer | null;
export type SumSlidersMode = "junior" | "classic" | "multiply";
export type SumSlidersOp = "+" | "*";
export type SumSlidersPin = 0 | 1;

export interface SumSlidersModeMeta {
  value: SumSlidersMode;
  label: string;
  description: string;
  gridSize: 3 | 4;
  winLength: 3 | 4;
  trackMin: number;
  trackMax: number;
  op: SumSlidersOp;
  opSymbol: "+" | "×";
  targets: readonly number[];
  initialPins: readonly [number, number];
}

export const SUM_SLIDERS_MODES: readonly SumSlidersModeMeta[] = [
  {
    value: "junior",
    label: "Junior",
    description: "3×3 sums · 1–5 track · 3 in a row",
    gridSize: 3,
    winLength: 3,
    trackMin: 1,
    trackMax: 5,
    op: "+",
    opSymbol: "+",
    targets: [2, 3, 4, 5, 6, 7, 8, 9, 10],
    initialPins: [1, 5],
  },
  {
    value: "classic",
    label: "Classic",
    description: "4×4 sums · 1–9 track · 4 in a row",
    gridSize: 4,
    winLength: 4,
    trackMin: 1,
    trackMax: 9,
    op: "+",
    opSymbol: "+",
    targets: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
    initialPins: [1, 9],
  },
  {
    value: "multiply",
    label: "Multiply",
    description: "4×4 products · 1–6 track · 4 in a row",
    gridSize: 4,
    winLength: 4,
    trackMin: 1,
    trackMax: 6,
    op: "*",
    opSymbol: "×",
    targets: [3, 4, 5, 6, 8, 9, 10, 12, 15, 16, 18, 20, 24, 25, 30, 36],
    initialPins: [1, 6],
  },
];

export function sumSlidersModeMeta(mode: SumSlidersMode): SumSlidersModeMeta {
  return SUM_SLIDERS_MODES.find((m) => m.value === mode) ?? SUM_SLIDERS_MODES[1];
}

export interface SumSlidersState {
  v: 1;
  mode: SumSlidersMode;
  board: SumSlidersCell[];
  pins: [number, number];
  currentPlayer: SumSlidersPlayer;
  lastMove: string | null;
}

export interface SumSlidersOutcome {
  winner: SumSlidersPlayer | null;
  winningLine: readonly number[] | null;
  isDraw: boolean;
  drawReason: "full" | "stuck" | null;
  isOver: boolean;
}

export interface SumSlidersLegalMove {
  pin: SumSlidersPin;
  to: number;
  targetIndex: number;
  value: number;
}

export type SumSlidersFeedback =
  | { kind: "claimed"; message: string; squareValue: number; targetIndex: number }
  | { kind: "error"; message: string };

export const SUM_SLIDERS_STORAGE_KEY = "mathBites.v1.sumSliders";

export const SUM_SLIDERS_RULES: readonly string[] = [
  "Two slider pins (Pin A and Pin B) sit on the shared number track below the board.",
  "On your turn, pick Pin A or Pin B, then tap a different number on the track to slide it there.",
  "Your move claims the matching square for Pin A + Pin B (or Pin A × Pin B in Multiply). Both pins can sit on the same number for doubles.",
  "If your sum or product is already claimed or not on the board, you see the equation and keep your turn.",
  "First player to get 4 in a row wins (3 in a row in Junior). If neither pin has a legal move to an open square, the game ends in a draw.",
];

const WIN_LINES_3: readonly (readonly number[])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

const WIN_LINES_4: readonly (readonly number[])[] = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [8, 9, 10, 11],
  [12, 13, 14, 15],
  [0, 4, 8, 12],
  [1, 5, 9, 13],
  [2, 6, 10, 14],
  [3, 7, 11, 15],
  [0, 5, 10, 15],
  [3, 6, 9, 12],
];

const STATE_KEYS = ["v", "mode", "board", "pins", "currentPlayer", "lastMove"] as const;

function nextPlayerOf(player: SumSlidersPlayer): SumSlidersPlayer {
  return player === "P1" ? "P2" : "P1";
}

export function pinLabel(pin: SumSlidersPin): "A" | "B" {
  return pin === 0 ? "A" : "B";
}

export function playerLabel(player: SumSlidersPlayer): string {
  return player === "P1" ? "Player 1" : "Player 2";
}

export function evaluateSumSlidersPins(
  mode: SumSlidersMode,
  pins: readonly [number, number],
): number {
  return sumSlidersModeMeta(mode).op === "+" ? pins[0] + pins[1] : pins[0] * pins[1];
}

export function getTrackNumbers(mode: SumSlidersMode): number[] {
  const { trackMin, trackMax } = sumSlidersModeMeta(mode);
  const out: number[] = [];
  for (let n = trackMin; n <= trackMax; n += 1) {
    out.push(n);
  }
  return out;
}

export function getLegalSumSlidersMoves(state: SumSlidersState): SumSlidersLegalMove[] {
  const meta = sumSlidersModeMeta(state.mode);
  const moves: SumSlidersLegalMove[] = [];
  for (const pin of [0, 1] as const) {
    const current = state.pins[pin];
    for (let to = meta.trackMin; to <= meta.trackMax; to += 1) {
      if (to === current) continue;
      const nextPins: [number, number] =
        pin === 0 ? [to, state.pins[1]] : [state.pins[0], to];
      const value = evaluateSumSlidersPins(state.mode, nextPins);
      const targetIndex = meta.targets.indexOf(value);
      if (targetIndex !== -1 && state.board[targetIndex] === null) {
        moves.push({ pin, to, targetIndex, value });
      }
    }
  }
  return moves;
}

export function getSumSlidersOutcome(state: SumSlidersState): SumSlidersOutcome {
  const meta = sumSlidersModeMeta(state.mode);
  const lines = meta.gridSize === 3 ? WIN_LINES_3 : WIN_LINES_4;
  for (const line of lines) {
    const mark = state.board[line[0]];
    if (mark !== null && line.every((idx) => state.board[idx] === mark)) {
      return {
        winner: mark,
        winningLine: line,
        isDraw: false,
        drawReason: null,
        isOver: true,
      };
    }
  }

  if (state.board.length === meta.targets.length && state.board.every((cell) => cell !== null)) {
    return {
      winner: null,
      winningLine: null,
      isDraw: true,
      drawReason: "full",
      isOver: true,
    };
  }

  if (getLegalSumSlidersMoves(state).length === 0) {
    return {
      winner: null,
      winningLine: null,
      isDraw: true,
      drawReason: "stuck",
      isOver: true,
    };
  }

  return {
    winner: null,
    winningLine: null,
    isDraw: false,
    drawReason: null,
    isOver: false,
  };
}

export function hasSumSlidersProgress(state: SumSlidersState): boolean {
  return state.board.some((cell) => cell !== null);
}

export function createNewSumSlidersGame(mode: SumSlidersMode = "classic"): SumSlidersState {
  const meta = sumSlidersModeMeta(mode);
  return {
    v: 1,
    mode: meta.value,
    board: Array<SumSlidersCell>(meta.targets.length).fill(null),
    pins: [meta.initialPins[0], meta.initialPins[1]],
    currentPlayer: "P1",
    lastMove: null,
  };
}

export function moveSumSlidersPin(
  state: SumSlidersState,
  pin: SumSlidersPin,
  to: number,
): { state: SumSlidersState; feedback: SumSlidersFeedback } {
  if (getSumSlidersOutcome(state).isOver) {
    return {
      state,
      feedback: { kind: "error", message: "Game is already over." },
    };
  }

  const meta = sumSlidersModeMeta(state.mode);
  if (!Number.isInteger(to) || to < meta.trackMin || to > meta.trackMax) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `Pick a number from ${meta.trackMin} to ${meta.trackMax}.`,
      },
    };
  }

  if (to === state.pins[pin]) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `Pin ${pinLabel(pin)} is already on ${to} - move it to a different number.`,
      },
    };
  }

  const nextPins: [number, number] =
    pin === 0 ? [to, state.pins[1]] : [state.pins[0], to];
  const value = evaluateSumSlidersPins(state.mode, nextPins);
  const expr = `${nextPins[0]} ${meta.opSymbol} ${nextPins[1]} = ${value}`;
  const targetIndex = meta.targets.indexOf(value);

  if (targetIndex === -1) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `${expr} - ${value} is not on this board.`,
      },
    };
  }

  const existingOwner = state.board[targetIndex];
  if (existingOwner !== null) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `${expr} - square ${value} is already claimed by ${playerLabel(existingOwner)}.`,
      },
    };
  }

  const nextBoard = [...state.board];
  nextBoard[targetIndex] = state.currentPlayer;
  const lastMove = `${playerLabel(state.currentPlayer)} slid Pin ${pinLabel(pin)} to ${to} (${expr})`;

  const candidate: SumSlidersState = {
    ...state,
    board: nextBoard,
    pins: nextPins,
    lastMove,
  };
  const outcome = getSumSlidersOutcome(candidate);
  const nextState: SumSlidersState = outcome.isOver
    ? candidate
    : {
        ...candidate,
        currentPlayer: nextPlayerOf(state.currentPlayer),
      };

  return {
    state: nextState,
    feedback: {
      kind: "claimed",
      message: lastMove,
      squareValue: value,
      targetIndex,
    },
  };
}

export function parseSumSlidersState(raw: unknown): SumSlidersState | null {
  if (!isPlainObject(raw)) return null;
  if (raw.v !== 1) return null;
  if (hasOnlyKeys(raw, STATE_KEYS) !== null) return null;
  if (raw.mode !== "junior" && raw.mode !== "classic" && raw.mode !== "multiply") {
    return null;
  }
  if (raw.currentPlayer !== "P1" && raw.currentPlayer !== "P2") return null;

  const meta = sumSlidersModeMeta(raw.mode);

  if (!Array.isArray(raw.board) || raw.board.length !== meta.targets.length) return null;
  const board: SumSlidersCell[] = [];
  for (const cell of raw.board) {
    if (cell !== "P1" && cell !== "P2" && cell !== null) return null;
    board.push(cell);
  }

  if (!Array.isArray(raw.pins) || raw.pins.length !== 2) return null;
  const [pinA, pinB] = raw.pins;
  if (
    typeof pinA !== "number" ||
    !Number.isInteger(pinA) ||
    pinA < meta.trackMin ||
    pinA > meta.trackMax ||
    typeof pinB !== "number" ||
    !Number.isInteger(pinB) ||
    pinB < meta.trackMin ||
    pinB > meta.trackMax
  ) {
    return null;
  }

  if (raw.lastMove !== null && typeof raw.lastMove !== "string") return null;

  return {
    v: 1,
    mode: raw.mode,
    board,
    pins: [pinA, pinB],
    currentPlayer: raw.currentPlayer,
    lastMove: raw.lastMove,
  };
}

export type SumSlidersSaveResult = PassAndPlaySaveResult<SumSlidersState>;

export const sumSlidersStore = createPassAndPlayStore<SumSlidersState>({
  storageKey: SUM_SLIDERS_STORAGE_KEY,
  parse: parseSumSlidersState,
  isResumable: (state) => !getSumSlidersOutcome(state).isOver && hasSumSlidersProgress(state),
});

export function loadSumSlidersSnapshot(storage?: StorageLike) {
  return sumSlidersStore.loadSnapshot(storage);
}

export function loadSumSlidersState(storage?: StorageLike): SumSlidersState | null {
  return sumSlidersStore.loadState(storage);
}

export function saveSumSlidersStateChecked(
  state: SumSlidersState,
  expectedRaw: string | null | undefined,
  storage?: StorageLike,
): SumSlidersSaveResult {
  return sumSlidersStore.saveStateChecked(state, expectedRaw, storage);
}

export function saveSumSlidersState(state: SumSlidersState, storage?: StorageLike): boolean {
  return sumSlidersStore.saveState(state, storage);
}

export function clearMemorySumSlidersFallback(): void {
  sumSlidersStore.clearMemoryFallback();
}

export function hasResumableSumSliders(storage?: StorageLike): boolean {
  return sumSlidersStore.hasResumable(storage);
}
