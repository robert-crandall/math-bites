import { hasOnlyKeys, isPlainObject } from "../puzzles/types";
import { createPassAndPlayStore, type PassAndPlaySaveResult } from "./passAndPlayStorage";
import type { StorageLike } from "./storage";

export type Make15Player = "P1" | "P2";
export type Make15Owner = Make15Player | null;
export type Make15Mode = "make_15" | "make_34";

export interface Make15ModeMeta {
  readonly value: Make15Mode;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly maxCard: 9 | 16;
  readonly pickCount: 3 | 4;
  readonly targetSum: 15 | 34;
  readonly magicSquareSize: 3 | 4;
  readonly magicSquare: readonly number[];
  readonly magicSquareNote: string;
}

const MAGIC_SQUARE_3X3: readonly number[] = [8, 1, 6, 3, 5, 7, 4, 9, 2];

const MAGIC_SQUARE_4X4: readonly number[] = [
  1, 14, 4, 15,
  8, 11, 5, 10,
  13, 2, 16, 3,
  12, 7, 9, 6,
];

export const MAKE_15_MODES: readonly Make15ModeMeta[] = [
  {
    value: "make_15",
    label: "Make 15",
    shortLabel: "1–9",
    description: "Cards 1–9 · first to 3 cards summing to 15",
    maxCard: 9,
    pickCount: 3,
    targetSum: 15,
    magicSquareSize: 3,
    magicSquare: MAGIC_SQUARE_3X3,
    magicSquareNote:
      "Every row, column, and diagonal sums to 15 - making Make 15 the exact same game as Tic-Tac-Toe!",
  },
  {
    value: "make_34",
    label: "Make 34",
    shortLabel: "1–16",
    description: "Cards 1–16 · first to 4 cards summing to 34",
    maxCard: 16,
    pickCount: 4,
    targetSum: 34,
    magicSquareSize: 4,
    magicSquare: MAGIC_SQUARE_4X4,
    magicSquareNote:
      "Every row, column, diagonal, corner set, and 2×2 block on this 4×4 magic square sums to 34 (plus other 4-card combinations).",
  },
];

export function make15ModeMeta(mode: Make15Mode): Make15ModeMeta {
  return MAKE_15_MODES.find((m) => m.value === mode) ?? MAKE_15_MODES[0];
}

export const MAKE_15_STORAGE_KEY = "mathBites.v1.make15";

export const MAKE_15_RULES: readonly string[] = [
  "Players take turns drafting one available number card from the shared pool into their hand.",
  "First player holding any 3 cards that add up to 15 wins (or any 4 cards adding up to 34 in Make 34).",
  "Any matching combination in your hand counts - you do not have to use all of your cards.",
  "If all cards are claimed with no winning combination, the round ends in a draw.",
  "After a round ends, open the Magic Square view to see the 3×3 or 4×4 magic square (Make 15 is the exact same game as Tic-Tac-Toe).",
];

export interface Make15State {
  v: 1;
  mode: Make15Mode;
  /** Ownership for cards 1..maxCard (index = card - 1). */
  cards: Make15Owner[];
  currentPlayer: Make15Player;
  lastCard: number | null;
  lastMove: string | null;
}

export interface Make15Outcome {
  winner: Make15Player | null;
  winningCards: readonly number[] | null;
  isDraw: boolean;
  isOver: boolean;
}

export type Make15Feedback =
  | { kind: "picked"; card: number; message: string }
  | { kind: "error"; message: string };

const STATE_KEYS = ["v", "mode", "cards", "currentPlayer", "lastCard", "lastMove"] as const;

function nextPlayerOf(player: Make15Player): Make15Player {
  return player === "P1" ? "P2" : "P1";
}

export function make15PlayerLabel(player: Make15Player): string {
  return player === "P1" ? "Player 1" : "Player 2";
}

export function getMake15Hand(
  cards: readonly Make15Owner[],
  player: Make15Player,
): number[] {
  const hand: number[] = [];
  for (let i = 0; i < cards.length; i += 1) {
    if (cards[i] === player) {
      hand.push(i + 1);
    }
  }
  return hand;
}

export function getMagicSquareLines(mode: Make15Mode): number[][] {
  const { magicSquare, magicSquareSize: n } = make15ModeMeta(mode);
  const lines: number[][] = [];
  for (let r = 0; r < n; r += 1) {
    const row: number[] = [];
    for (let c = 0; c < n; c += 1) {
      row.push(magicSquare[r * n + c]);
    }
    lines.push(row.sort((a, b) => a - b));
  }
  for (let c = 0; c < n; c += 1) {
    const col: number[] = [];
    for (let r = 0; r < n; r += 1) {
      col.push(magicSquare[r * n + c]);
    }
    lines.push(col.sort((a, b) => a - b));
  }
  const diag1: number[] = [];
  const diag2: number[] = [];
  for (let i = 0; i < n; i += 1) {
    diag1.push(magicSquare[i * n + i]);
    diag2.push(magicSquare[i * n + (n - 1 - i)]);
  }
  lines.push(diag1.sort((a, b) => a - b));
  lines.push(diag2.sort((a, b) => a - b));
  return lines;
}

const MAGIC_LINE_KEYS: Record<Make15Mode, Set<string>> = {
  make_15: new Set(getMagicSquareLines("make_15").map((line) => line.join(","))),
  make_34: new Set(getMagicSquareLines("make_34").map((line) => line.join(","))),
};

export function findMake15WinningCombo(
  hand: readonly number[],
  mode: Make15Mode,
  preferredCard?: number | null,
): number[] | null {
  const { pickCount, targetSum } = make15ModeMeta(mode);
  if (hand.length < pickCount) return null;

  const sorted = [...hand].sort((a, b) => a - b);
  const matches: number[][] = [];
  const current: number[] = [];

  function search(start: number, remainingCount: number, remainingSum: number) {
    if (remainingCount === 0) {
      if (remainingSum === 0) {
        matches.push([...current]);
      }
      return;
    }
    const maxStart = sorted.length - remainingCount;
    for (let i = start; i <= maxStart; i += 1) {
      const value = sorted[i];
      if (value > remainingSum) break;
      current.push(value);
      search(i + 1, remainingCount - 1, remainingSum - value);
      current.pop();
    }
  }

  search(0, pickCount, targetSum);
  if (matches.length === 0) return null;

  const lineKeys = MAGIC_LINE_KEYS[mode];
  const withPreferred =
    preferredCard != null ? matches.filter((combo) => combo.includes(preferredCard)) : [];
  const pool = withPreferred.length > 0 ? withPreferred : matches;
  const lineMatch = pool.find((combo) => lineKeys.has(combo.join(",")));
  return lineMatch ?? pool[0];
}

export function getMake15Outcome(
  state: Pick<Make15State, "mode" | "cards" | "currentPlayer" | "lastCard">,
): Make15Outcome {
  const meta = make15ModeMeta(state.mode);
  const checkOrder: Make15Player[] = [state.currentPlayer, nextPlayerOf(state.currentPlayer)];

  for (const player of checkOrder) {
    const hand = getMake15Hand(state.cards, player);
    const preferredCard =
      state.lastCard !== null && state.cards[state.lastCard - 1] === player
        ? state.lastCard
        : null;
    const winningCards = findMake15WinningCombo(hand, state.mode, preferredCard);
    if (winningCards) {
      return {
        winner: player,
        winningCards,
        isDraw: false,
        isOver: true,
      };
    }
  }

  if (state.cards.length === meta.maxCard && state.cards.every((owner) => owner !== null)) {
    return {
      winner: null,
      winningCards: null,
      isDraw: true,
      isOver: true,
    };
  }

  return {
    winner: null,
    winningCards: null,
    isDraw: false,
    isOver: false,
  };
}

export function formatMake15WinningEquation(
  winningCards: readonly number[],
  targetSum: number,
): string {
  return `${winningCards.join(" + ")} = ${targetSum}`;
}

export function hasMake15Progress(state: Pick<Make15State, "cards">): boolean {
  return state.cards.some((owner) => owner !== null);
}

export function createNewMake15Game(mode: Make15Mode = "make_15"): Make15State {
  const meta = make15ModeMeta(mode);
  return {
    v: 1,
    mode: meta.value,
    cards: Array<Make15Owner>(meta.maxCard).fill(null),
    currentPlayer: "P1",
    lastCard: null,
    lastMove: null,
  };
}

export function pickMake15Card(
  state: Make15State,
  card: number,
): { state: Make15State; feedback: Make15Feedback } {
  if (getMake15Outcome(state).isOver) {
    return {
      state,
      feedback: { kind: "error", message: "Game is already over." },
    };
  }

  const meta = make15ModeMeta(state.mode);
  if (!Number.isInteger(card) || card < 1 || card > meta.maxCard || state.cards.length !== meta.maxCard) {
    return {
      state,
      feedback: { kind: "error", message: `Pick a card from 1 to ${meta.maxCard}.` },
    };
  }

  const existing = state.cards[card - 1];
  if (existing !== null) {
    return {
      state,
      feedback: {
        kind: "error",
        message: `Card ${card} is already claimed by ${make15PlayerLabel(existing)}.`,
      },
    };
  }

  const nextCards = [...state.cards];
  nextCards[card - 1] = state.currentPlayer;
  const lastMove = `${make15PlayerLabel(state.currentPlayer)} picked ${card}`;

  const candidate: Make15State = {
    ...state,
    cards: nextCards,
    lastCard: card,
    lastMove,
  };
  const outcome = getMake15Outcome(candidate);
  const nextState: Make15State = outcome.isOver
    ? candidate
    : {
        ...candidate,
        currentPlayer: nextPlayerOf(state.currentPlayer),
      };

  return {
    state: nextState,
    feedback: { kind: "picked", card, message: lastMove },
  };
}

export function parseMake15State(raw: unknown): Make15State | null {
  if (!isPlainObject(raw)) return null;
  if (raw.v !== 1) return null;
  if (hasOnlyKeys(raw, STATE_KEYS) !== null) return null;
  if (raw.mode !== "make_15" && raw.mode !== "make_34") return null;
  if (raw.currentPlayer !== "P1" && raw.currentPlayer !== "P2") return null;

  const meta = make15ModeMeta(raw.mode);
  if (!Array.isArray(raw.cards) || raw.cards.length !== meta.maxCard) return null;

  const cards: Make15Owner[] = [];
  let p1Count = 0;
  let p2Count = 0;
  for (const owner of raw.cards) {
    if (owner === "P1") {
      p1Count += 1;
      cards.push("P1");
    } else if (owner === "P2") {
      p2Count += 1;
      cards.push("P2");
    } else if (owner === null) {
      cards.push(null);
    } else {
      return null;
    }
  }

  if (p1Count !== p2Count && p1Count !== p2Count + 1) return null;

  const p1Won = findMake15WinningCombo(getMake15Hand(cards, "P1"), raw.mode) !== null;
  const p2Won = findMake15WinningCombo(getMake15Hand(cards, "P2"), raw.mode) !== null;
  if (p1Won && p2Won) return null;

  const totalPicked = p1Count + p2Count;
  const isFull = totalPicked === meta.maxCard;
  const lastActor: Make15Player | null =
    totalPicked === 0 ? null : p1Count === p2Count + 1 ? "P1" : "P2";

  if (p1Won) {
    if (lastActor !== "P1" || raw.currentPlayer !== "P1") return null;
  } else if (p2Won) {
    if (lastActor !== "P2" || raw.currentPlayer !== "P2") return null;
  } else if (isFull) {
    if (raw.currentPlayer !== lastActor) return null;
  } else {
    const expectedTurn: Make15Player = p1Count === p2Count ? "P1" : "P2";
    if (raw.currentPlayer !== expectedTurn) return null;
  }

  if (raw.lastCard !== null) {
    if (
      typeof raw.lastCard !== "number" ||
      !Number.isInteger(raw.lastCard) ||
      raw.lastCard < 1 ||
      raw.lastCard > meta.maxCard ||
      lastActor === null ||
      cards[raw.lastCard - 1] !== lastActor
    ) {
      return null;
    }
  } else if (totalPicked > 0) {
    // Allow null lastCard only when no cards have been picked.
    return null;
  }

  if (raw.lastMove !== null && typeof raw.lastMove !== "string") return null;

  return {
    v: 1,
    mode: raw.mode,
    cards,
    currentPlayer: raw.currentPlayer,
    lastCard: raw.lastCard,
    lastMove: raw.lastMove,
  };
}

export type Make15SaveResult = PassAndPlaySaveResult<Make15State>;

export const make15Store = createPassAndPlayStore<Make15State>({
  storageKey: MAKE_15_STORAGE_KEY,
  parse: parseMake15State,
  isResumable: (state) => !getMake15Outcome(state).isOver && hasMake15Progress(state),
});

export function loadMake15Snapshot(storage?: StorageLike) {
  return make15Store.loadSnapshot(storage);
}

export function loadMake15State(storage?: StorageLike): Make15State | null {
  return make15Store.loadState(storage);
}

export function saveMake15StateChecked(
  state: Make15State,
  expectedRaw: string | null | undefined,
  storage?: StorageLike,
): Make15SaveResult {
  return make15Store.saveStateChecked(state, expectedRaw, storage);
}

export function saveMake15State(state: Make15State, storage?: StorageLike): boolean {
  return make15Store.saveState(state, storage);
}

export function clearMemoryMake15Fallback(): void {
  make15Store.clearMemoryFallback();
}

export function hasResumableMake15(storage?: StorageLike): boolean {
  return make15Store.hasResumable(storage);
}
