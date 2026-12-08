import { describe, expect, it } from "vitest";
import {
  clearMemoryMake15Fallback,
  createNewMake15Game,
  findMake15WinningCombo,
  formatMake15WinningEquation,
  getMagicSquareLines,
  getMake15Hand,
  getMake15Outcome,
  hasMake15Progress,
  hasResumableMake15,
  loadMake15Snapshot,
  loadMake15State,
  MAKE_15_STORAGE_KEY,
  make15ModeMeta,
  parseMake15State,
  pickMake15Card,
  saveMake15State,
  saveMake15StateChecked,
  type Make15Owner,
  type Make15State,
} from "./make15";
import type { StorageLike } from "./storage";

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (idx) => Array.from(map.keys())[idx] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function playSequence(mode: "make_15" | "make_34", picks: number[]): Make15State {
  let state = createNewMake15Game(mode);
  for (const card of picks) {
    const res = pickMake15Card(state, card);
    expect(res.feedback.kind, `expected pick ${card} to succeed`).toBe("picked");
    state = res.state;
  }
  return state;
}

describe("Make 15 engine", () => {
  it("defines valid 3x3 and 4x4 magic squares where every row, column, and diagonal hits the target sum", () => {
    for (const mode of ["make_15", "make_34"] as const) {
      const meta = make15ModeMeta(mode);
      const sorted = [...meta.magicSquare].sort((a, b) => a - b);
      const expected = Array.from({ length: meta.maxCard }, (_, i) => i + 1);
      expect(sorted).toEqual(expected);

      const lines = getMagicSquareLines(mode);
      expect(lines).toHaveLength(meta.magicSquareSize * 2 + 2);
      for (const line of lines) {
        expect(line).toHaveLength(meta.pickCount);
        expect(line.reduce((acc, n) => acc + n, 0)).toBe(meta.targetSum);
      }
    }

    // Make 34 uses a panmagic 4x4 square: 4 corners and all 9 contiguous 2x2 blocks also sum to 34
    const sq4 = make15ModeMeta("make_34").magicSquare;
    expect(sq4[0] + sq4[3] + sq4[12] + sq4[15]).toBe(34);
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        const blockSum =
          sq4[r * 4 + c] +
          sq4[r * 4 + c + 1] +
          sq4[(r + 1) * 4 + c] +
          sq4[(r + 1) * 4 + c + 1];
        expect(blockSum, `2x2 block at (${r},${c})`).toBe(34);
      }
    }

    // In Make 15, the 8 magic-square lines match every possible 3-card subset of 1..9 summing to 15
    const allTriples: string[] = [];
    for (let a = 1; a <= 9; a += 1) {
      for (let b = a + 1; b <= 9; b += 1) {
        for (let c = b + 1; c <= 9; c += 1) {
          if (a + b + c === 15) allTriples.push(`${a},${b},${c}`);
        }
      }
    }
    const magicLineKeys = getMagicSquareLines("make_15")
      .map((line) => line.join(","))
      .sort();
    expect(magicLineKeys).toEqual(allTriples.sort());
  });

  it("alternates drafting cards, detects 3-card wins from larger hands, and ends in a draw when all 9 cards are claimed", () => {
    // P1 drafts 8, 2, 1, 5 (wins on 5 with 2 + 5 + 8 = 15, ignoring 1)
    const won = playSequence("make_15", [8, 9, 2, 4, 1, 7, 5]);
    expect(getMake15Hand(won.cards, "P1")).toEqual([1, 2, 5, 8]);
    expect(getMake15Hand(won.cards, "P2")).toEqual([4, 7, 9]);
    const outcome = getMake15Outcome(won);
    expect(outcome).toEqual({
      winner: "P1",
      winningCards: [2, 5, 8],
      isDraw: false,
      isOver: true,
    });
    expect(formatMake15WinningEquation(outcome.winningCards!, 15)).toBe("2 + 5 + 8 = 15");
    expect(won.currentPlayer).toBe("P1");
    expect(won.lastCard).toBe(5);

    // Moves after win are rejected cleanly
    const afterWin = pickMake15Card(won, 3);
    expect(afterWin.feedback.kind).toBe("error");
    expect(afterWin.state).toBe(won);

    // P2 can also win (P2 drafts 4, 6, 5 -> 4 + 5 + 6 = 15)
    const p2Win = playSequence("make_15", [1, 4, 2, 6, 9, 5]);
    expect(getMake15Outcome(p2Win)).toEqual({
      winner: "P2",
      winningCards: [4, 5, 6],
      isDraw: false,
      isOver: true,
    });
    expect(p2Win.currentPlayer).toBe("P2");

    // Full 9-card draw: P1 = {3, 5, 6, 8, 9}, P2 = {1, 2, 4, 7}
    const draw = playSequence("make_15", [5, 1, 8, 2, 6, 4, 3, 7, 9]);
    expect(getMake15Outcome(draw)).toEqual({
      winner: null,
      winningCards: null,
      isDraw: true,
      isOver: true,
    });
    expect(draw.currentPlayer).toBe("P1");
  });

  it("supports Make 34 with 4-card subset wins (both magic-square lines and non-line quads) and full 16-card draws", () => {
    // 3 cards summing to 34 (16 + 15 + 3) must NOT win in Make 34
    const threeCardsSum34 = playSequence("make_34", [16, 1, 15, 2, 3]);
    expect(getMake15Outcome(threeCardsSum34).isOver).toBe(false);

    // Non-magic-square-line 4-card subset summing to 34: 1 + 2 + 15 + 16 = 34
    const nonLineWin = playSequence("make_34", [1, 4, 2, 5, 15, 6, 16]);
    expect(getMake15Outcome(nonLineWin)).toEqual({
      winner: "P1",
      winningCards: [1, 2, 15, 16],
      isDraw: false,
      isOver: true,
    });

    // When a hand has both a magic-square line and a non-line combo containing the last card,
    // prefer the magic-square line: {1, 2, 4, 14, 15, 16} with preferredCard 15 has
    // [1, 4, 14, 15] (top row of 4x4 magic square) AND [1, 2, 15, 16] (non-line).
    expect(findMake15WinningCombo([1, 2, 4, 14, 15, 16], "make_34", 15)).toEqual([1, 4, 14, 15]);

    // Full 16-card draw: P1 takes 1..8 (max 4-sum = 26), P2 takes 9..16 (min 4-sum = 42)
    const draw34 = playSequence(
      "make_34",
      [1, 9, 2, 10, 3, 11, 4, 12, 5, 13, 6, 14, 7, 15, 8, 16],
    );
    expect(getMake15Outcome(draw34)).toEqual({
      winner: null,
      winningCards: null,
      isDraw: true,
      isOver: true,
    });
    expect(draw34.currentPlayer).toBe("P2");
  });

  it("rejects out-of-range and already-claimed picks without changing state", () => {
    const start = createNewMake15Game("make_15");
    expect(pickMake15Card(start, 0).feedback.kind).toBe("error");
    expect(pickMake15Card(start, 10).feedback.kind).toBe("error");
    expect(pickMake15Card(start, 1.5).feedback.kind).toBe("error");

    const afterOne = pickMake15Card(start, 5).state;
    const dup = pickMake15Card(afterOne, 5);
    expect(dup.feedback.kind).toBe("error");
    expect(dup.feedback.message).toContain("already claimed by Player 1");
    expect(dup.state).toBe(afterOne);
  });

  it("validates persisted payloads strictly and supports CAS storage", () => {
    const storage = makeMemoryStorage();
    const fresh = createNewMake15Game("make_15");
    expect(hasMake15Progress(fresh)).toBe(false);
    expect(parseMake15State(fresh)).toEqual(fresh);

    const afterMove = pickMake15Card(fresh, 5).state;
    expect(hasMake15Progress(afterMove)).toBe(true);
    expect(saveMake15State(afterMove, storage)).toBe(true);
    expect(hasResumableMake15(storage)).toBe(true);

    const snap = loadMake15Snapshot(storage);
    expect(snap.state).toEqual(afterMove);

    // CAS conflict detection
    const staleWrite = saveMake15StateChecked(fresh, "stale-raw", storage);
    expect(staleWrite.status).toBe("conflict");

    // Reject malformed payloads
    expect(parseMake15State(null)).toBeNull();
    expect(parseMake15State({ ...afterMove, v: 2 })).toBeNull();
    expect(parseMake15State({ ...afterMove, extra: true })).toBeNull();
    expect(parseMake15State({ ...afterMove, mode: "make_20" })).toBeNull();
    // Mode/cards length mismatch
    expect(parseMake15State({ ...afterMove, mode: "make_34" })).toBeNull();
    // Invalid owner value
    const badOwnerCards = [...afterMove.cards];
    badOwnerCards[0] = "P3" as Make15Owner;
    expect(parseMake15State({ ...afterMove, cards: badOwnerCards })).toBeNull();
    // Turn parity violations: P1 has 2 cards while P2 has 0
    const badParityCards = Array<Make15Owner>(9).fill(null);
    badParityCards[0] = "P1";
    badParityCards[1] = "P1";
    expect(
      parseMake15State({
        ...afterMove,
        cards: badParityCards,
        currentPlayer: "P2",
        lastCard: 2,
      }),
    ).toBeNull();
    // Wrong currentPlayer for valid in-progress parity (1 card picked -> must be P2's turn)
    expect(parseMake15State({ ...afterMove, currentPlayer: "P1" })).toBeNull();
    // Null lastCard when progress exists
    expect(parseMake15State({ ...afterMove, lastCard: null })).toBeNull();
    // lastCard pointing to an unclaimed card
    expect(parseMake15State({ ...afterMove, lastCard: 1 })).toBeNull();
    // Both players winning simultaneously
    const bothWonCards: Make15Owner[] = [
      "P1", // 1
      "P2", // 2
      null, // 3
      "P2", // 4
      "P1", // 5
      null, // 6
      null, // 7
      null, // 8
      "P1", // 9 (P1: 1+5+9=15; wait P2 needs 3 cards summing to 15)
    ];
    // Use disjoint winning triples: P1 = {1, 6, 8}, P2 = {2, 4, 9}
    bothWonCards.fill(null);
    bothWonCards[0] = "P1";
    bothWonCards[5] = "P1";
    bothWonCards[7] = "P1";
    bothWonCards[1] = "P2";
    bothWonCards[3] = "P2";
    bothWonCards[8] = "P2";
    expect(
      parseMake15State({
        ...afterMove,
        cards: bothWonCards,
        currentPlayer: "P2",
        lastCard: 9,
      }),
    ).toBeNull();

    // Finished game loads cleanly but is not resumable
    const won = playSequence("make_15", [8, 9, 2, 4, 5]);
    expect(saveMake15State(won, storage)).toBe(true);
    expect(loadMake15State(storage)).toEqual(won);
    expect(hasResumableMake15(storage)).toBe(false);

    // Winner mismatch: P1 won (3 cards vs 2) but currentPlayer is P2
    expect(parseMake15State({ ...won, currentPlayer: "P2" })).toBeNull();

    // Full draw mismatch: Make 15 ends on P1's 9th pick, so currentPlayer P2 is invalid
    const draw15 = playSequence("make_15", [5, 1, 8, 2, 6, 4, 3, 7, 9]);
    expect(parseMake15State(draw15)).toEqual(draw15);
    expect(parseMake15State({ ...draw15, currentPlayer: "P2" })).toBeNull();

    clearMemoryMake15Fallback();
    expect(MAKE_15_STORAGE_KEY).toBe("mathBites.v1.make15");
  });
});
