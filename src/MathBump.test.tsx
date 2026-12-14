import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./components/AppShell";
import { MathBumpView } from "./components/MathBumpView";
import { ToastProvider } from "./components/UndoToast";
import {
  clearMemoryMathBumpFallback,
  createNewMathBumpGame,
  MATH_BUMP_STORAGE_KEY,
  saveMathBumpState,
  type MathBumpCell,
  type MathBumpState,
} from "./lib/mathBump";
import { createProgressStore } from "./lib/storage";
import themesCss from "./themes.css?raw";

function seqRng(values: number[]): () => number {
  let idx = 0;
  return () => {
    const v = values[idx % values.length];
    idx += 1;
    return v;
  };
}

function tapSquare(host: HTMLElement, squareValue: number) {
  const btn = host.querySelector(
    `button[data-square="${squareValue}"]`,
  ) as HTMLButtonElement | null;
  expect(btn, `expected board button for square ${squareValue}`).not.toBeNull();
  btn!.click();
  flush();
}

function tapButtonByText(host: HTMLElement, text: string) {
  const btn = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === text,
  ) as HTMLButtonElement | undefined;
  expect(btn, `expected button with text "${text}"`).toBeDefined();
  btn!.click();
  flush();
}

describe("Math Bump UI", () => {
  let dispose: (() => void) | undefined;

  beforeEach(() => {
    clearMemoryMathBumpFallback();
    window.localStorage.clear();
    window.appTheme = {
      choices: [
        { value: "system", label: "System" },
        { value: "light", label: "Light" },
        { value: "dark", label: "Dark" },
      ],
      get: () => "system",
      set: () => {},
    };
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    clearMemoryMathBumpFallback();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("places, bumps, locks, rejects invalid/locked squares, and supports Undo across turns and passes", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    // Roll 1 (P1): [4, 2]
    // Roll 2 (after P1 places on 6, undone): [5, 1]
    // Roll 3 (after P1 re-places on 6, P2): [5, 1]
    // Roll 4 (after P2 bumps P1 off 6, P1): [3, 3]
    // Roll 5 (after P2 locks 6, P1): [4, 2]
    // Roll 6 (after double-pass re-roll, P1): [1, 2]
    const rng = seqRng([
      0.5, 0.2,
      0.7, 0.0,
      0.7, 0.0,
      0.4, 0.4,
      0.5, 0.2,
      0.0, 0.2,
    ]);

    dispose = render(
      () => (
        <ToastProvider>
          <MathBumpView onBack={() => {}} rng={rng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    expect(host.querySelector('[data-game-play="math_bump"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.textContent).toContain("P1: 8 left");
    expect(host.textContent).toContain("P2: 8 left");
    expect(host.querySelectorAll('button[data-square]')).toHaveLength(12);
    expect(host.querySelector('[aria-label="Rolled 4 and 2"]')).not.toBeNull();
    expect(host.querySelector('[role="img"][aria-label="Die 1: 4"]')).not.toBeNull();
    expect(host.querySelector('[role="img"][aria-label="Die 2: 2"]')).not.toBeNull();
    expect(host.querySelector('[role="group"][aria-label="Tokens remaining"]')).not.toBeNull();

    // Tapping non-matching square 9 shows error and keeps P1's turn
    tapSquare(host, 9);
    expect(host.textContent).toContain("Can't make 9 from 4 and 2 using + or −.");
    expect(host.textContent).toContain("Player 1's turn");

    // P1 places on 6 (4 + 2)
    tapSquare(host, 6);
    const sq6 = host.querySelector('button[data-square="6"]') as HTMLButtonElement;
    expect(sq6.getAttribute("aria-label")).toBe("Square 6, Player 1 token");
    expect(sq6.getAttribute("data-last-move")).toBe("true");
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("P1: 7 left");
    expect(host.textContent).toContain("P2: 8 left");

    // Undo restores empty square 6 and P1's turn
    tapButtonByText(host, "Undo");
    expect(sq6.getAttribute("aria-label")).toBe("Square 6, empty");
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.textContent).toContain("P1: 8 left");

    // Re-place on 6 -> P2 rolls [5, 1] and bumps P1 off 6
    tapSquare(host, 6);
    expect(host.querySelector('[aria-label="Rolled 5 and 1"]')).not.toBeNull();
    tapSquare(host, 6);
    expect(sq6.getAttribute("aria-label")).toBe("Square 6, Player 2 token");
    expect(host.textContent).toContain("P1: 8 left"); // bumped back!
    expect(host.textContent).toContain("P2: 7 left");
    expect(host.textContent).toContain("Player 1's turn");

    // P1 passes [3, 3] -> P2 gets the EXACT SAME dice with shared-hand cue
    expect(host.querySelector('[aria-label="Rolled 3 and 3"]')).not.toBeNull();
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Same hand · pass to re-roll");
    expect(host.querySelector('[aria-label="Rolled 3 and 3"]')).not.toBeNull();

    // P2 locks square 6 (3 + 3 = 6)
    tapSquare(host, 6);
    expect(sq6.getAttribute("aria-label")).toBe("Square 6, locked by Player 2");
    expect(sq6.getAttribute("data-locked")).toBe("true");
    expect(host.textContent).toContain("P2: 6 left");
    expect(host.textContent).toContain("Player 1's turn");

    // P1 rolls [4, 2] and tries locked square 6 -> error alert, turn preserved
    tapSquare(host, 6);
    expect(host.textContent).toContain("Square 6 is locked by Player 2");
    expect(host.textContent).toContain("Player 1's turn");

    // Double pass -> fresh roll [1, 2] back to P1
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Same hand · pass to re-roll");
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.querySelector('[aria-label="Rolled 1 and 2"]')).not.toBeNull();

    // Undo double pass -> returns to P2 holding shared dice [4, 2]
    tapButtonByText(host, "Undo");
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Same hand · pass to re-roll");
    expect(host.querySelector('[aria-label="Rolled 4 and 2"]')).not.toBeNull();
  });

  it("switches presets on a fresh board, remembers last preset, and supports Undo on New Game", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    // Roll 1 (Classic): [4, 2]
    // Roll 2 (Junior): [3, 2]
    // Roll 3 (Wild): [3, 4]
    // Roll 4 (after Wild move 3*4=12): [1, 1]
    // Roll 5 (New Game -> Junior): [2, 2]
    const rng = seqRng([
      0.5, 0.2,
      0.4, 0.2,
      0.4, 0.5,
      0.0, 0.0,
      0.2, 0.2,
    ]);

    dispose = render(
      () => (
        <ToastProvider>
          <MathBumpView onBack={() => {}} rng={rng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // Switch fresh board to Junior -> 11 squares (2-12), 6 tokens, + only
    const juniorRadio = Array.from(host.querySelectorAll('[role="radio"]')).find(
      (el) => el.textContent?.trim() === "Junior",
    ) as HTMLButtonElement;
    juniorRadio.click();
    flush();

    expect(host.querySelectorAll('button[data-square]')).toHaveLength(11);
    expect(host.querySelector('button[data-square="1"]')).toBeNull();
    expect(host.querySelector('button[data-square="2"]')).not.toBeNull();
    expect(host.querySelector('button[data-square="10"]')?.className).toContain("col-start-2");
    expect(host.textContent).toContain("P1: 6 left");
    expect(host.textContent).toContain("+ only");

    // Switch fresh board to Wild -> 12 squares (1-12), + − × ÷
    const wildRadio = Array.from(host.querySelectorAll('[role="radio"]')).find(
      (el) => el.textContent?.trim() === "Wild",
    ) as HTMLButtonElement;
    wildRadio.click();
    flush();

    expect(host.querySelectorAll('button[data-square]')).toHaveLength(12);
    expect(host.textContent).toContain("+ − × ÷");

    // Play 3 × 4 = 12 in Wild -> FreshModeSwitcher disappears
    tapSquare(host, 12);
    expect(host.querySelector('[role="radiogroup"][aria-label="New game mode"]')).toBeNull();
    expect(
      host.querySelector('button[data-square="12"]')?.getAttribute("aria-label"),
    ).toBe("Square 12, Player 1 token");

    // Open New Game picker and start Junior, then Undo restores the Wild match
    tapButtonByText(host, "New Game");
    const picker = host.querySelector("#math-bump-new-game-picker") as HTMLElement;
    expect(picker).not.toBeNull();
    const pickerJunior = Array.from(picker.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Junior"),
    ) as HTMLButtonElement;
    pickerJunior.click();
    flush();

    expect(host.querySelectorAll('button[data-square]')).toHaveLength(11);
    expect(host.textContent).toContain("Started a new game");

    tapButtonByText(host, "Undo");
    expect(host.querySelectorAll('button[data-square]')).toHaveLength(12);
    expect(
      host.querySelector('button[data-square="12"]')?.getAttribute("aria-label"),
    ).toBe("Square 12, Player 1 token");
  });

  it("shows winner banner with play-again presets and remembers preset across mounts", () => {
    const almostWonBoard: MathBumpCell[] = [
      { owner: "P1", count: 2 }, // 2
      { owner: "P1", count: 2 }, // 3
      { owner: "P1", count: 1 }, // 4 -> 5 tokens on board (1 left in Junior)
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ];
    const saved: MathBumpState = {
      v: 1,
      mode: "junior",
      board: almostWonBoard,
      currentPlayer: "P1",
      dice: [2, 2],
      lastMove: "Player 1 placed on 4 (2 + 2)",
      lastSquareIndex: 2,
      passedOnce: false,
    };
    saveMathBumpState(saved);

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <MathBumpView onBack={() => {}} rng={seqRng([0.2, 0.4])} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // P1 locks square 4 (2 + 2 = 4) for 6th token -> wins!
    tapSquare(host, 4);
    expect(host.textContent).toContain("Player 1 wins!");
    expect((host.querySelector('button[data-square="4"]') as HTMLButtonElement).disabled).toBe(true);

    // Remounting after a finished game starts fresh in the remembered preset (Junior)
    dispose();
    document.body.innerHTML = "";
    const host2 = document.createElement("div");
    document.body.appendChild(host2);
    dispose = render(
      () => (
        <ToastProvider>
          <MathBumpView onBack={() => {}} rng={seqRng([0.3, 0.3])} />
        </ToastProvider>
      ),
      host2,
    );
    flush();

    expect(host2.querySelector('[aria-label="Mode: Junior"]')).not.toBeNull();
    expect(host2.querySelectorAll('button[data-square]')).toHaveLength(11);
  });

  it("syncs progress across tabs via storage events", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <MathBumpView onBack={() => {}} rng={seqRng([0.5, 0.2])} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    const remoteBoard: MathBumpCell[] = Array.from({ length: 12 }, () => null);
    remoteBoard[6] = { owner: "P2", count: 2 }; // square 7 locked by P2
    const remoteState: MathBumpState = {
      v: 1,
      mode: "classic",
      board: remoteBoard,
      currentPlayer: "P1",
      dice: [5, 3],
      lastMove: "Player 2 locked 7 (4 + 3)",
      lastSquareIndex: 6,
      passedOnce: false,
    };
    window.localStorage.setItem(MATH_BUMP_STORAGE_KEY, JSON.stringify(remoteState));
    window.dispatchEvent(new StorageEvent("storage", { key: MATH_BUMP_STORAGE_KEY }));
    flush();

    expect(
      host.querySelector('button[data-square="7"]')?.getAttribute("aria-label"),
    ).toBe("Square 7, locked by Player 2");
    expect(host.querySelector('[aria-label="Rolled 5 and 3"]')).not.toBeNull();
  });

  it("wires Math Bump into AppShell Home with Resume badge and defines a dark theme palette", () => {
    expect(themesCss).toContain('[data-game-play="math_bump"]');
    expect(themesCss).toContain('[data-game="math_bump"]');

    const host = document.createElement("div");
    document.body.appendChild(host);
    const store = createProgressStore();

    dispose = render(() => <AppShell store={store} />, host);
    flush();

    const card = host.querySelector('button[data-game="math_bump"]') as HTMLButtonElement;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("Math Bump");
    expect(card.textContent).toContain("2 Players");

    // Cross-tab update flips the Home badge to Resume
    const inProgress = createNewMathBumpGame(seqRng([0.5, 0.2]), "classic");
    inProgress.board[5] = { owner: "P1", count: 1 };
    inProgress.lastMove = "Player 1 placed on 6 (4 + 2)";
    inProgress.lastSquareIndex = 5;
    window.localStorage.setItem(MATH_BUMP_STORAGE_KEY, JSON.stringify(inProgress));
    window.dispatchEvent(new StorageEvent("storage", { key: MATH_BUMP_STORAGE_KEY }));
    flush();

    expect(card.textContent).toContain("Resume");

    // Clicking the card opens MathBumpView with the resumed match
    card.click();
    flush();
    expect(host.querySelector('[data-game-play="math_bump"]')).not.toBeNull();
    expect(
      host.querySelector('button[data-square="6"]')?.getAttribute("aria-label"),
    ).toBe("Square 6, Player 1 token");

    // Back via popstate returns Home
    window.dispatchEvent(new PopStateEvent("popstate"));
    flush();
    expect(host.querySelector('button[data-game="math_bump"]')).not.toBeNull();
  });

  it("handles cross-tab CAS conflicts on moves and Undo and clears state on external removal", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <MathBumpView onBack={() => {}} rng={seqRng([0.5, 0.2])} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // Another tab writes a move before Tab A gets the storage event
    const tabBBoard: MathBumpCell[] = Array.from({ length: 12 }, () => null);
    tabBBoard[3] = { owner: "P1", count: 1 };
    const tabBMove: MathBumpState = {
      ...createNewMathBumpGame(seqRng([0.2, 0.4]), "classic"),
      board: tabBBoard,
      currentPlayer: "P2",
      lastMove: "Player 1 placed on 4 (3 + 1)",
      lastSquareIndex: 3,
    };
    saveMathBumpState(tabBMove);

    // Stale Pass Turn in Tab A detects conflict and syncs Tab B's state
    tapButtonByText(host, "Pass Turn");
    expect(JSON.parse(window.localStorage.getItem(MATH_BUMP_STORAGE_KEY)!)).toEqual(tabBMove);
    expect(
      host.querySelector('button[data-square="4"]')?.getAttribute("aria-label"),
    ).toBe("Square 4, Player 1 token");
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Synced latest progress from another tab");

    // Tab A passes (arming Undo), then Tab B writes a newer move before storage event
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Same hand · pass to re-roll");

    const tabBNextBoard = [...tabBBoard];
    tabBNextBoard[3] = { owner: "P2", count: 1 };
    const tabBNext: MathBumpState = {
      ...tabBMove,
      board: tabBNextBoard,
      currentPlayer: "P1",
      lastMove: "Player 2 bumped Player 1 off 4 (2 + 2)",
      lastSquareIndex: 3,
    };
    saveMathBumpState(tabBNext);

    // Clicking Undo syncs Tab B instead of clobbering it
    tapButtonByText(host, "Undo");
    expect(JSON.parse(window.localStorage.getItem(MATH_BUMP_STORAGE_KEY)!)).toEqual(tabBNext);
    expect(
      host.querySelector('button[data-square="4"]')?.getAttribute("aria-label"),
    ).toBe("Square 4, Player 2 token");
    expect(host.textContent).toContain("Synced latest progress from another tab");

    // External storage removal resets cleanly
    window.localStorage.removeItem(MATH_BUMP_STORAGE_KEY);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: MATH_BUMP_STORAGE_KEY,
        newValue: null,
      }),
    );
    flush();

    expect(
      host.querySelector('button[data-square="4"]')?.getAttribute("aria-label"),
    ).toBe("Square 4, empty");
  });

  it("supports exact division moves and updated operator hint in Wild mode", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    // Seed a Wild game with [6, 6] so P1 can place on 1 via 6 ÷ 6; next roll is [2, 6], then [4, 5]
    const seeded: MathBumpState = {
      ...createNewMathBumpGame(seqRng([0.99, 0.99]), "wild"),
      dice: [6, 6],
      lastMove: "Player 2 placed on 12 (6 + 6)",
      lastSquareIndex: 11,
    };
    seeded.board[11] = { owner: "P2", count: 1 };
    saveMathBumpState(seeded);

    // Next rolls: [2, 6] for P2, then [4, 5] for P1
    const rng = seqRng([0.2, 0.99, 0.55, 0.7]);
    dispose = render(
      () => (
        <ToastProvider>
          <MathBumpView onBack={() => {}} rng={rng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // P1 places on square 1 using 6 ÷ 6
    tapSquare(host, 1);
    expect(
      host.querySelector('button[data-square="1"]')?.getAttribute("aria-label"),
    ).toBe("Square 1, Player 1 token");
    expect(host.textContent).toContain("Player 1 placed on 1 (6 ÷ 6)");

    // P2 places on square 3 using 6 ÷ 2
    tapSquare(host, 3);
    expect(
      host.querySelector('button[data-square="3"]')?.getAttribute("aria-label"),
    ).toBe("Square 3, Player 2 token");
    expect(host.textContent).toContain("Player 2 placed on 3 (6 ÷ 2)");

    // P1 rolls [4, 5] and taps unreachable square 3 -> hint lists all four Wild ops
    tapSquare(host, 3);
    expect(host.textContent).toContain("Can't make 3 from 4 and 5 using +, −, ×, or ÷.");
  });
});
