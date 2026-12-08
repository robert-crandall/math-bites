import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./components/AppShell";
import { ConnectFourView } from "./components/ConnectFourView";
import { ToastProvider } from "./components/UndoToast";
import {
  clearMemoryConnectFourFallback,
  CONNECT_FOUR_CELL_COUNT,
  CONNECT_FOUR_STORAGE_KEY,
  connectFourCellIndex,
  createNewConnectFourGame,
  saveConnectFourState,
  type ConnectFourCell,
  type ConnectFourState,
} from "./lib/connectFour";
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

function tapButtonByAria(host: HTMLElement, label: string) {
  const btn = host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  expect(btn, `expected button with aria-label="${label}"`).not.toBeNull();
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

describe("Math Connect Four UI", () => {
  let dispose: (() => void) | undefined;

  beforeEach(() => {
    clearMemoryConnectFourFallback();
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
    clearMemoryConnectFourFallback();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("drops discs on manual submit, stacks with gravity, supports Undo across drops and passes, and handles double-pass re-roll", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    // Deal 1 (P1): [2, 3, 4]; Deal 2 (first drop, undone): [1, 2, 5];
    // Deal 3 (re-submit drop, P2): [1, 2, 5]; Deal 4 (double-pass): [1, 1, 3]
    const rng = seqRng([
      0.2, 0.4, 0.6,
      0.0, 0.2, 0.8,
      0.0, 0.2, 0.8,
      0.0, 0.0, 0.4,
    ]);

    dispose = render(
      () => (
        <ToastProvider>
          <ConnectFourView onBack={() => {}} rng={rng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    expect(host.querySelector('[data-game-play="connect_four"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.querySelectorAll('[role="columnheader"]')).toHaveLength(7);
    expect(host.querySelectorAll('[role="cell"]')).toHaveLength(42);

    // Classic hides × ÷ ( )
    expect(host.querySelector('button[aria-label="Operator *"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Operator /"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Operator ("]')).toBeNull();

    // Build 4 + 3 - 2 = 5 (does NOT auto-drop before Drop Disc)
    tapButtonByAria(host, "Number 4");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 3");
    tapButtonByAria(host, "Operator -");
    tapButtonByAria(host, "Number 2");

    expect(host.querySelector('[aria-label="Column 5, row 6, empty"]')).not.toBeNull();

    tapButtonByText(host, "Drop Disc");
    const dropCell = host.querySelector('[aria-label="Column 5, row 6, Player 1"]') as HTMLElement;
    expect(dropCell).not.toBeNull();
    expect(dropCell.getAttribute("data-last-drop")).toBe("true");
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Player 1 dropped in col 5");

    // Undo restores Player 1's turn, clears the dropped disc, and restores the draft expression
    tapButtonByText(host, "Undo");
    expect(host.querySelector('[aria-label="Column 5, row 6, empty"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.querySelector('[aria-label="Current expression"]')?.textContent).toContain(
      "4 + 3 − 2",
    );

    // Re-submit Drop Disc
    tapButtonByText(host, "Drop Disc");
    expect(host.querySelector('[aria-label="Column 5, row 6, Player 1"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 2's turn");

    // Player 2 gets [1, 2, 5]; build 5 + 2 + 1 = 8 (out of range) -> keeps turn & tokens
    tapButtonByAria(host, "Number 5");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 2");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 1");
    tapButtonByText(host, "Drop Disc");
    expect(host.textContent).toContain("Evaluates to 8");
    expect(host.textContent).toContain("Player 2's turn");

    // Player 2 passes -> Player 1 gets the EXACT SAME hand [1, 2, 5] with Undo
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.textContent).toContain("Same hand · pass to re-roll");
    const sharedLabels = Array.from(host.querySelectorAll('button[aria-label^="Number "]')).map(
      (b) => b.getAttribute("aria-label"),
    );
    expect(sharedLabels).toEqual(["Number 1", "Number 2", "Number 5"]);

    // Undo restores Player 2's turn and draft expression
    tapButtonByText(host, "Undo");
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.querySelector('[aria-label="Current expression"]')?.textContent).toContain(
      "5 + 2 + 1",
    );

    // Pass twice -> double-pass re-rolls [1, 1, 3] for Player 2
    tapButtonByText(host, "Pass Turn");
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Both players passed");
    expect(host.textContent).not.toContain("Same hand · pass to re-roll");
    expect(host.querySelectorAll('button[aria-label="Number 1"]')).toHaveLength(2);

    // Undo after second pass restores Player 1's shared hand
    tapButtonByText(host, "Undo");
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.textContent).toContain("Same hand · pass to re-roll");
  });

  it("enforces 2-of-3 tiles in Junior mode, shows winning 4-in-a-row highlight, and allows Undo from game over", () => {
    const board = Array<ConnectFourCell>(CONNECT_FOUR_CELL_COUNT).fill(null);
    board[connectFourCellIndex(5, 0)] = "P1";
    board[connectFourCellIndex(5, 1)] = "P1";
    board[connectFourCellIndex(5, 2)] = "P1";
    board[connectFourCellIndex(5, 4)] = "P2";
    board[connectFourCellIndex(5, 5)] = "P2";

    const preWin: ConnectFourState = {
      v: 1,
      mode: "junior",
      board,
      currentPlayer: "P1",
      numbers: [1, 3, 6],
      tokens: [],
      lastMove: "Player 2 dropped in column 6 with 5 + 1",
      lastDropIndex: connectFourCellIndex(5, 5),
      passedOnce: false,
    };
    saveConnectFourState(preWin);

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <ConnectFourView onBack={() => {}} rng={seqRng([0.2, 0.4, 0.6])} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    expect(host.textContent).toContain("Pick 2 of 3 numbers");

    // Pick 1 + 3 = 4 -> 3rd unused tile (6) disables once 2 numbers are placed
    tapButtonByAria(host, "Number 1");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 3");

    const unusedSix = host.querySelector('button[aria-label="Number 6"]') as HTMLButtonElement;
    expect(unusedSix.disabled).toBe(true);
    expect(host.textContent).toContain("2 of 3 tiles ready");

    // Backspace re-enables the 3rd tile
    tapButtonByAria(host, "Backspace");
    expect(unusedSix.disabled).toBe(false);
    tapButtonByAria(host, "Number 3");

    // Drop in column 4 -> P1 wins 4 in a row on bottom row cols 1..4!
    tapButtonByText(host, "Drop Disc");
    expect(host.textContent).toContain("Player 1 wins!");

    const winCell = host.querySelector('[aria-label="Column 4, row 6, Player 1"]') as HTMLElement;
    expect(winCell.className).toContain("bg-success");
    expect(winCell.className).toContain("text-success-content");
    const nonWinCell = host.querySelector('[aria-label="Column 5, row 6, Player 2"]') as HTMLElement;
    expect(nonWinCell.className).toContain("opacity-55");

    // Keypad and Pass Turn are disabled at game over
    expect((host.querySelector('button[aria-label="Operator +"]') as HTMLButtonElement).disabled).toBe(true);

    // Undo recovers from game over back to Player 1's turn
    tapButtonByText(host, "Undo");
    expect(host.textContent).not.toContain("Player 1 wins!");
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.querySelector('[aria-label="Column 4, row 6, empty"]')).not.toBeNull();

    // Finish again and start Wild from game-over banner
    tapButtonByText(host, "Drop Disc");
    expect(host.textContent).toContain("Player 1 wins!");

    tapButtonByText(host, "Wild");
    expect(host.querySelector('[aria-label="Mode: Wild"]')).not.toBeNull();
    expect(host.textContent).toContain("Started a new game");
    expect(host.querySelector('button[aria-label="Operator *"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Operator /"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Operator ("]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Operator )"]')).not.toBeNull();
  });

  it("supports 3-preset fresh-board switching, inline New Game picker dismissal, and preserves New Game Undo across fresh preset tweaks", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const rng = seqRng([
      0.1, 0.3, 0.5,
      0.2, 0.4, 0.6,
      0.0, 0.2, 0.4,
    ]);

    dispose = render(
      () => (
        <ToastProvider>
          <ConnectFourView onBack={() => {}} rng={rng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    const modeGroup = () => host.querySelector('[role="radiogroup"][aria-label="New game mode"]');
    expect(modeGroup()).not.toBeNull();
    const radioByLabel = (label: string) =>
      Array.from(modeGroup()!.querySelectorAll('[role="radio"]')).find(
        (b) => b.textContent?.trim() === label,
      ) as HTMLButtonElement;

    expect(radioByLabel("Classic").getAttribute("aria-checked")).toBe("true");

    // Typing and clearing a token on Turn 1 does not hide the mode switcher
    (host.querySelector('button[aria-label^="Number "]') as HTMLButtonElement).click();
    flush();
    expect(modeGroup()).not.toBeNull();
    tapButtonByAria(host, "Clear expression");
    expect(modeGroup()).not.toBeNull();

    // Modified arrow keys must not switch presets
    radioByLabel("Classic").focus();
    radioByLabel("Classic").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    flush();
    expect(radioByLabel("Classic").getAttribute("aria-checked")).toBe("true");

    // ArrowRight moves Classic -> Wild and shows * / ( )
    radioByLabel("Classic").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    flush();
    expect(document.activeElement).toBe(radioByLabel("Wild"));
    expect(host.querySelector('[aria-label="Mode: Wild"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Operator *"]')).not.toBeNull();

    // ArrowRight wraps Wild -> Junior and hides * / ( )
    radioByLabel("Wild").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    flush();
    expect(document.activeElement).toBe(radioByLabel("Junior"));
    expect(host.querySelector('[aria-label="Mode: Junior"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Operator *"]')).toBeNull();

    // Pass Turn hides fresh mode switcher
    tapButtonByText(host, "Pass Turn");
    expect(modeGroup()).toBeNull();

    // Opening and canceling / Escape-closing picker leaves storage untouched
    const rawBeforePicker = window.localStorage.getItem(CONNECT_FOUR_STORAGE_KEY);
    tapButtonByText(host, "New Game");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).not.toBeNull();
    tapButtonByText(host, "Cancel");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();
    expect(window.localStorage.getItem(CONNECT_FOUR_STORAGE_KEY)).toBe(rawBeforePicker);

    tapButtonByText(host, "New Game");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    flush();
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();

    // Start new Classic game -> Undo armed, then tweak fresh preset to Wild -> Undo still restores Junior!
    tapButtonByText(host, "New Game");
    const picker = host.querySelector('[role="region"][aria-label="Start a new game"]')!;
    (
      Array.from(picker.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Classic"),
      ) as HTMLButtonElement
    ).click();
    flush();
    expect(host.textContent).toContain("Started a new game");

    radioByLabel("Wild").click();
    flush();
    expect(host.querySelector('[aria-label="Mode: Wild"]')).not.toBeNull();
    expect(host.textContent).toContain("Started a new game");

    tapButtonByText(host, "Undo");
    expect(host.querySelector('[aria-label="Mode: Junior"]')).not.toBeNull();
    expect(host.textContent).toContain("Same hand · pass to re-roll");
  });

  it("launches from AppShell Home, preserves initial deal on reopen, remembers finished preset, handles popstate and storage fallback", () => {
    const finishedBoard = Array<ConnectFourCell>(CONNECT_FOUR_CELL_COUNT).fill(null);
    finishedBoard[connectFourCellIndex(5, 0)] = "P1";
    finishedBoard[connectFourCellIndex(5, 1)] = "P1";
    finishedBoard[connectFourCellIndex(5, 2)] = "P1";
    finishedBoard[connectFourCellIndex(5, 3)] = "P1";
    const finished: ConnectFourState = {
      v: 1,
      mode: "junior",
      board: finishedBoard,
      currentPlayer: "P1",
      numbers: [1, 3, 5],
      tokens: [],
      lastMove: "Player 1 dropped in column 4 with 1 + 3",
      lastDropIndex: connectFourCellIndex(5, 3),
      passedOnce: false,
    };
    saveConnectFourState(finished);

    const store = createProgressStore(window.localStorage);
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    const homeCard = () =>
      host.querySelector('section[aria-label="Pass and play"] button[data-game="connect_four"]') as HTMLButtonElement;
    expect(homeCard()).not.toBeNull();
    expect(homeCard().textContent).toContain("2 Players");

    // Reopening starts fresh in remembered Junior preset and persists initial deal
    homeCard().click();
    flush();
    expect(host.querySelector('[data-game-play="connect_four"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Mode: Junior"]')).not.toBeNull();
    const dealtLabels = Array.from(host.querySelectorAll('button[aria-label^="Number "]')).map(
      (b) => b.getAttribute("aria-label"),
    );
    expect(dealtLabels).toHaveLength(3);

    // Leaving without progress keeps Home badge at "2 Players" and preserves exact deal on reopen
    window.dispatchEvent(new PopStateEvent("popstate"));
    flush();
    expect(homeCard().textContent).toContain("2 Players");

    homeCard().click();
    flush();
    expect(
      Array.from(host.querySelectorAll('button[aria-label^="Number "]')).map((b) =>
        b.getAttribute("aria-label"),
      ),
    ).toEqual(dealtLabels);

    // Quota failure triggers warning banner and memory fallback preserves progress
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Browser storage is unavailable");

    window.dispatchEvent(new PopStateEvent("popstate"));
    flush();
    expect(homeCard().textContent).toContain("Resume");

    homeCard().click();
    flush();
    expect(host.textContent).toContain("Same hand · pass to re-roll");

    // Verify dedicated dark palette selector exists in themes.css
    expect(themesCss).toMatch(
      /:root:has\(\[data-game-play="connect_four"\]\),\s*\[data-game="connect_four"\]\s*\{[\s\S]*?--p-primary:/,
    );
  });

  it("handles cross-tab CAS conflicts on moves and Undo and clears state on external removal", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const rng = seqRng([0.2, 0.4, 0.6]); // [2, 3, 4]

    dispose = render(
      () => (
        <ToastProvider>
          <ConnectFourView onBack={() => {}} rng={rng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // Another tab writes a drop before Tab A gets the storage event
    const tabBBoard = Array<ConnectFourCell>(CONNECT_FOUR_CELL_COUNT).fill(null);
    tabBBoard[connectFourCellIndex(5, 2)] = "P1";
    const tabBMove: ConnectFourState = {
      ...createNewConnectFourGame(seqRng([0.0, 0.2, 0.6]), "classic"),
      board: tabBBoard,
      currentPlayer: "P2",
      lastMove: "Player 1 dropped in column 3 with 4 − 2 + 1",
      lastDropIndex: connectFourCellIndex(5, 2),
    };
    saveConnectFourState(tabBMove);

    // Stale action in Tab A detects conflict and syncs Tab B's state
    tapButtonByText(host, "Pass Turn");
    expect(JSON.parse(window.localStorage.getItem(CONNECT_FOUR_STORAGE_KEY)!)).toEqual(tabBMove);
    expect(host.querySelector('[aria-label="Column 3, row 6, Player 1"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Synced latest progress from another tab");

    // Tab A passes (arming Undo), then Tab B writes a newer move before storage event
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Same hand · pass to re-roll");

    const tabBNextBoard = [...tabBBoard];
    tabBNextBoard[connectFourCellIndex(4, 2)] = "P2";
    const tabBNext: ConnectFourState = {
      ...tabBMove,
      board: tabBNextBoard,
      currentPlayer: "P1",
      lastMove: "Player 2 dropped in column 3 with 4 − 2 + 1",
      lastDropIndex: connectFourCellIndex(4, 2),
    };
    saveConnectFourState(tabBNext);

    // Clicking Undo syncs Tab B instead of clobbering it
    tapButtonByText(host, "Undo");
    expect(JSON.parse(window.localStorage.getItem(CONNECT_FOUR_STORAGE_KEY)!)).toEqual(tabBNext);
    expect(host.querySelector('[aria-label="Column 3, row 5, Player 2"]')).not.toBeNull();
    expect(host.textContent).toContain("Synced latest progress from another tab");

    // External storage removal resets cleanly
    window.localStorage.removeItem(CONNECT_FOUR_STORAGE_KEY);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: CONNECT_FOUR_STORAGE_KEY,
        newValue: null,
      }),
    );
    flush();

    expect(host.querySelector('[aria-label="Column 3, row 6, empty"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Column 3, row 5, empty"]')).not.toBeNull();
  });
});
