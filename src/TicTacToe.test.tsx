import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./components/AppShell";
import { TicTacToeView } from "./components/TicTacToeView";
import { ToastProvider } from "./components/UndoToast";
import { createProgressStore } from "./lib/storage";
import {
  clearMemoryTicTacToeFallback,
  LEGACY_TIC_TAC_TOE_STORAGE_KEY,
  saveTicTacToeState,
  TIC_TAC_TOE_STORAGE_KEY,
  type TicTacToeCell,
  type TicTacToeState,
} from "./lib/ticTacToe";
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

describe("Math Tic-Tac-Toe UI", () => {
  let dispose: (() => void) | undefined;

  beforeEach(() => {
    clearMemoryTicTacToeFallback();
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
    clearMemoryTicTacToeFallback();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("requires manual submission, shows feedback on misses/taken squares, claims open squares, and supports Pass Turn", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    // Initial deal: [2, 3, 4, 9]; second deal (O): [1, 2, 5, 8]; third deal (X): [1, 1, 2, 3]
    const rng = seqRng([
      0.1, 0.2, 0.3, 0.8,
      0.0, 0.1, 0.4, 0.7,
      0.0, 0.0, 0.1, 0.2,
    ]);

    dispose = render(
      () => (
        <ToastProvider>
          <TicTacToeView onBack={() => {}} rng={rng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    expect(host.querySelector('[data-game-play="tic_tac_toe"]')).not.toBeNull();
    expect(host.textContent).toContain("Player X's turn");
    const rows = host.querySelectorAll('[role="grid"] > [role="row"]');
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.querySelectorAll('[role="gridcell"]')).toHaveLength(3);
    }
    expect(host.querySelectorAll('[role="gridcell"]')).toHaveLength(9);

    // Build 9 - 4 + 3 - 2 = 6 (valid expression, must NOT auto-claim before Claim Square)
    tapButtonByAria(host, "Number 9");
    tapButtonByAria(host, "Operator -");
    tapButtonByAria(host, "Number 4");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 3");
    tapButtonByAria(host, "Operator -");
    tapButtonByAria(host, "Number 2");

    // Still open before explicit Claim Square!
    expect(host.querySelector('[aria-label="Square 6, open"]')).not.toBeNull();

    tapButtonByText(host, "Claim Square");
    expect(host.querySelector('[aria-label="Square 6, claimed by X"]')).not.toBeNull();
    expect(host.textContent).toContain("Player O's turn");
    expect(host.textContent).toContain("Player X claimed 6");

    // Player O builds 8 + 5 + 2 + 1 = 16 (out of range): keeps turn and tokens
    tapButtonByAria(host, "Number 8");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 5");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 2");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 1");
    tapButtonByText(host, "Claim Square");

    expect(host.textContent).toContain("Evaluates to 16");
    expect(host.textContent).toContain("Player O's turn");
    expect(host.querySelector('[aria-label="Current expression"]')?.textContent).toContain(
      "8 + 5 + 2 + 1",
    );

    // Player O clears and builds 8 - 5 + 2 + 1 = 6 (already claimed by X): keeps turn
    tapButtonByAria(host, "Clear expression");
    tapButtonByAria(host, "Number 8");
    tapButtonByAria(host, "Operator -");
    tapButtonByAria(host, "Number 5");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 2");
    tapButtonByAria(host, "Operator +");
    tapButtonByAria(host, "Number 1");
    tapButtonByText(host, "Claim Square");

    expect(host.textContent).toContain("square 6 is already claimed by X");
    expect(host.textContent).toContain("Player O's turn");

    // Player O passes turn -> Player X gets the EXACT SAME numbers [1, 2, 5, 8], with Undo toast
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player X's turn");
    expect(host.textContent).toContain("Player O passed");
    expect(host.textContent).toContain("Same hand · pass to re-roll");
    const sharedLabels = Array.from(host.querySelectorAll('button[aria-label^="Number "]')).map(
      (b) => b.getAttribute("aria-label"),
    );
    expect(sharedLabels).toEqual(["Number 1", "Number 2", "Number 5", "Number 8"]);

    // Undo restores Player O's turn and draft expression
    tapButtonByText(host, "Undo");
    expect(host.textContent).toContain("Player O's turn");
    expect(host.querySelector('[aria-label="Current expression"]')?.textContent).toContain(
      "8 − 5 + 2 + 1",
    );

    // Player O passes again -> X gets same hand; then X ALSO passes -> O gets fresh [1, 1, 2, 3]
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player X's turn");
    expect(host.textContent).toContain("Same hand · pass to re-roll");

    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player O's turn");
    expect(host.textContent).toContain("Both players passed");
    expect(host.textContent).not.toContain("Same hand · pass to re-roll");
    const num1Btns = host.querySelectorAll('button[aria-label="Number 1"]');
    expect(num1Btns).toHaveLength(2);

    // Undo after second pass restores Player X's turn with the shared hand and Same hand indicator
    tapButtonByText(host, "Undo");
    expect(host.textContent).toContain("Player X's turn");
    expect(host.textContent).toContain("Same hand · pass to re-roll");
    const restoredShared = Array.from(host.querySelectorAll('button[aria-label^="Number "]')).map(
      (b) => b.getAttribute("aria-label"),
    );
    expect(restoredShared).toEqual(["Number 1", "Number 2", "Number 5", "Number 8"]);
  });

  it("shows winner banner, highlights winning line, and offers both new-game modes with safe Undo", () => {
    const preWin: TicTacToeState = {
      v: 2,
      board: ["X", "X", null, "O", "O", null, null, null, null] as TicTacToeCell[],
      currentPlayer: "X",
      numbers: [1, 1, 1, 6],
      tokens: [],
      lastMove: "Player O claimed 5 with 5",
      mode: "guaranteed",
      passedOnce: false,
    };
    saveTicTacToeState(preWin);

    const host = document.createElement("div");
    document.body.appendChild(host);
    const rng = seqRng([0.2, 0.3, 0.4, 0.5]);

    dispose = render(
      () => (
        <ToastProvider>
          <TicTacToeView onBack={() => {}} rng={rng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // X claims square 3 with 6 - 1 - 1 - 1 = 3 to win top row [0, 1, 2]
    tapButtonByAria(host, "Number 6");
    const oneButtons = () =>
      Array.from(host.querySelectorAll('button[aria-label="Number 1"]')) as HTMLButtonElement[];
    tapButtonByAria(host, "Operator -");
    oneButtons()[0].click();
    flush();
    tapButtonByAria(host, "Operator -");
    oneButtons()[1].click();
    flush();
    tapButtonByAria(host, "Operator -");
    oneButtons()[2].click();
    flush();

    tapButtonByText(host, "Claim Square");

    expect(host.textContent).toContain("Player X wins!");
    const winCell = host.querySelector('[aria-label="Square 3, claimed by X"]') as HTMLElement;
    expect(winCell.className).toContain("bg-success");
    expect(winCell.className).toContain("text-success-content");
    const otherCell = host.querySelector('[aria-label="Square 4, claimed by O"]') as HTMLElement;
    expect(otherCell.className).toContain("opacity-55");

    // Start a new game in Match not guaranteed mode -> shows Undo toast and sets Random mode
    tapButtonByText(host, "Match not guaranteed");
    expect(host.textContent).toContain("Player X's turn");
    expect(host.textContent).toContain("Started a new game");
    expect(host.querySelector('[aria-label="Mode: Match not guaranteed"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Square 1, open"]')).not.toBeNull();

    // Undo restores the previous completed match and its mode
    tapButtonByText(host, "Undo");
    expect(host.textContent).toContain("Player X wins!");
    expect(host.querySelector('[aria-label="Mode: Guaranteed match"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Square 3, claimed by X"]')).not.toBeNull();

    // Start a new game in Guaranteed match mode, then make a tap -> Undo toast must be dismissed
    tapButtonByText(host, "Guaranteed match");
    expect(host.textContent).toContain("Started a new game");
    expect(host.querySelector('[aria-label="Mode: Guaranteed match"]')).not.toBeNull();
    const firstNum = host.querySelector('button[aria-label^="Number "]') as HTMLButtonElement;
    firstNum.click();
    flush();
    expect(host.textContent).not.toContain("Started a new game");
  });

  it("supports fresh-board mode switching without hiding on draft edits and inline New Game picker with clean dismissal", () => {
    let rngCalls = 0;
    const baseRng = seqRng([
      0.1, 0.2, 0.3, 0.8,
      0.0, 0.0, 0.0, 0.0,
      0.2, 0.3, 0.4, 0.5,
    ]);
    const trackedRng = () => {
      rngCalls += 1;
      return baseRng();
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <TicTacToeView onBack={() => {}} rng={trackedRng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // Fresh board shows 2-option segmented radiogroup defaulting to Guaranteed match.
    const modeGroup = () => host.querySelector('[role="radiogroup"][aria-label="New game mode"]');
    expect(modeGroup()).not.toBeNull();
    const guaranteedRadio = () =>
      Array.from(modeGroup()!.querySelectorAll('[role="radio"]')).find(
        (b) => b.textContent?.trim() === "Guaranteed match",
      ) as HTMLButtonElement;
    const randomRadio = () =>
      Array.from(modeGroup()!.querySelectorAll('[role="radio"]')).find(
        (b) => b.textContent?.trim() === "Match not guaranteed",
      ) as HTMLButtonElement;

    expect(guaranteedRadio().getAttribute("aria-checked")).toBe("true");
    expect(randomRadio().getAttribute("aria-checked")).toBe("false");
    expect(guaranteedRadio().tabIndex).toBe(0);
    expect(randomRadio().tabIndex).toBe(-1);

    // Typing and clearing a token on Turn 1 does NOT hide the mode switcher (prevents layout jump).
    tapButtonByAria(host, "Number 9");
    expect(modeGroup()).not.toBeNull();
    tapButtonByAria(host, "Clear expression");
    expect(modeGroup()).not.toBeNull();

    // Modified arrow keys (e.g. Alt+ArrowRight / Cmd+ArrowLeft) must not hijack browser navigation.
    guaranteedRadio().focus();
    guaranteedRadio().dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    flush();
    expect(guaranteedRadio().getAttribute("aria-checked")).toBe("true");

    // ArrowRight moves focus, updates roving tabindex, and switches to Match not guaranteed.
    guaranteedRadio().focus();
    guaranteedRadio().dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    flush();
    expect(document.activeElement).toBe(randomRadio());
    expect(randomRadio().getAttribute("aria-checked")).toBe("true");
    expect(randomRadio().tabIndex).toBe(0);
    expect(guaranteedRadio().tabIndex).toBe(-1);
    expect(host.querySelector('[aria-label="Mode: Match not guaranteed"]')).not.toBeNull();
    expect(host.querySelectorAll('button[aria-label="Number 1"]')).toHaveLength(4);

    // Passing Turn 1 hides the fresh-board mode switcher.
    tapButtonByText(host, "Pass Turn");
    expect(modeGroup()).toBeNull();

    // Opening and canceling the inline New Game picker performs zero storage writes and zero RNG calls.
    const callsBeforePicker = rngCalls;
    const rawBeforePicker = window.localStorage.getItem(TIC_TAC_TOE_STORAGE_KEY);
    tapButtonByText(host, "New Game");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).not.toBeNull();
    expect(rngCalls).toBe(callsBeforePicker);
    expect(window.localStorage.getItem(TIC_TAC_TOE_STORAGE_KEY)).toBe(rawBeforePicker);

    tapButtonByText(host, "Cancel");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();
    expect(rngCalls).toBe(callsBeforePicker);
    expect(window.localStorage.getItem(TIC_TAC_TOE_STORAGE_KEY)).toBe(rawBeforePicker);

    // Escape closes the picker; rejected gameplay action (incomplete Claim Square) also closes the picker.
    tapButtonByText(host, "New Game");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    flush();
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();

    tapButtonByAria(host, "Number 1");
    tapButtonByText(host, "New Game");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).not.toBeNull();
    tapButtonByText(host, "Claim Square");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();
    expect(host.textContent).toContain("missing:");

    // Selecting Guaranteed match from picker starts fresh game with Undo restoring previous random game.
    tapButtonByText(host, "New Game");
    const picker = host.querySelector('[role="region"][aria-label="Start a new game"]')!;
    const pickGuaranteed = Array.from(picker.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Guaranteed match"),
    ) as HTMLButtonElement;
    pickGuaranteed.click();
    flush();

    expect(host.querySelector('[aria-label="Mode: Guaranteed match"]')).not.toBeNull();
    expect(host.textContent).toContain("Started a new game");

    tapButtonByText(host, "Undo");
    expect(host.querySelector('[aria-label="Mode: Match not guaranteed"]')).not.toBeNull();
    expect(host.textContent).toContain("Same hand · pass to re-roll");
  });

  it("launches from AppShell Home, preserves initial deal on reopen, shows Resume after progress, and handles Back/popstate", () => {
    const store = createProgressStore(window.localStorage);
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    const homeCard = () =>
      host.querySelector('section[aria-label="Pass and play"] button[data-game="tic_tac_toe"]') as HTMLButtonElement;
    expect(homeCard()).not.toBeNull();
    expect(homeCard().textContent).toContain("2 Players");

    // Open fresh game -> initial deal is saved immediately
    homeCard().click();
    flush();
    expect(host.querySelector('[data-game-play="tic_tac_toe"]')).not.toBeNull();
    const dealtLabels = Array.from(host.querySelectorAll('button[aria-label^="Number "]')).map(
      (b) => b.getAttribute("aria-label"),
    );
    expect(dealtLabels).toHaveLength(4);
    expect(window.localStorage.getItem(TIC_TAC_TOE_STORAGE_KEY)).not.toBeNull();

    // Leave without making a move -> Home does not show Resume yet, but reopening keeps exact deal
    window.dispatchEvent(new PopStateEvent("popstate"));
    flush();
    expect(host.querySelector('[data-game-play="tic_tac_toe"]')).toBeNull();
    expect(homeCard().textContent).toContain("2 Players");

    homeCard().click();
    flush();
    const reopenedLabels = Array.from(host.querySelectorAll('button[aria-label^="Number "]')).map(
      (b) => b.getAttribute("aria-label"),
    );
    expect(reopenedLabels).toEqual(dealtLabels);

    // Switch mode on fresh board without progress -> leaving Home does not show Resume, reopening keeps chosen mode
    const randomRadio = Array.from(host.querySelectorAll('[role="radio"]')).find(
      (b) => b.textContent?.trim() === "Match not guaranteed",
    ) as HTMLButtonElement;
    randomRadio.click();
    flush();
    const randomDealLabels = Array.from(host.querySelectorAll('button[aria-label^="Number "]')).map(
      (b) => b.getAttribute("aria-label"),
    );

    window.dispatchEvent(new PopStateEvent("popstate"));
    flush();
    expect(homeCard().textContent).toContain("2 Players");

    homeCard().click();
    flush();
    expect(host.querySelector('[aria-label="Mode: Match not guaranteed"]')).not.toBeNull();
    expect(
      Array.from(host.querySelectorAll('button[aria-label^="Number "]')).map((b) =>
        b.getAttribute("aria-label"),
      ),
    ).toEqual(randomDealLabels);

    // Make a draft edit and return via popstate -> Home now shows Resume badge
    (host.querySelector('button[aria-label^="Number "]') as HTMLButtonElement).click();
    flush();
    window.dispatchEvent(new PopStateEvent("popstate"));
    flush();
    expect(homeCard().textContent).toContain("Resume");

    // Verify dedicated dark palette selector exists in themes.css without leaking into light mode
    expect(themesCss).toMatch(
      /:root:has\(\[data-game-play="tic_tac_toe"\]\),\s*\[data-game="tic_tac_toe"\]\s*\{[\s\S]*?--p-primary:/,
    );
  });

  it("starts a fresh game when reopening after a finished match and falls back to memory when localStorage throws", () => {
    const finished: TicTacToeState = {
      v: 2,
      board: ["X", "X", "X", "O", "O", null, null, null, null] as TicTacToeCell[],
      currentPlayer: "X",
      numbers: [1, 2, 3, 4],
      tokens: [],
      lastMove: "Player X claimed 3 with 4 + 2 − 3",
      mode: "guaranteed",
      passedOnce: false,
    };
    saveTicTacToeState(finished);

    const store = createProgressStore(window.localStorage);
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    const homeCard = () =>
      host.querySelector('section[aria-label="Pass and play"] button[data-game="tic_tac_toe"]') as HTMLButtonElement;
    expect(homeCard().textContent).toContain("2 Players");

    // Simulate quota failure BEFORE opening a fresh game (exercises mount persistence + warning banner)
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    homeCard().click();
    flush();
    expect(host.textContent).not.toContain("Player X wins!");
    expect(host.querySelector('[aria-label="Square 1, open"]')).not.toBeNull();
    expect(host.textContent).toContain("Browser storage is unavailable");

    (host.querySelector('button[aria-label^="Number "]') as HTMLButtonElement).click();
    flush();
    const exprBeforeLeave = host.querySelector('[aria-label="Current expression"]')?.textContent;

    window.dispatchEvent(new PopStateEvent("popstate"));
    flush();
    expect(homeCard().textContent).toContain("Resume");

    homeCard().click();
    flush();
    expect(host.querySelector('[aria-label="Current expression"]')?.textContent).toBe(
      exprBeforeLeave,
    );
  });

  it("rejects stale cross-tab writes on token edits and Undo, and clears match + Undo when storage is deleted", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const rng = seqRng([
      0.1, 0.2, 0.3, 0.8,
      0.0, 0.1, 0.4, 0.7,
      0.2, 0.3, 0.4, 0.5,
    ]);

    dispose = render(
      () => (
        <ToastProvider>
          <TicTacToeView onBack={() => {}} rng={rng} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // Another tab saves a newer claim before this tab receives its storage event.
    const tabBClaim: TicTacToeState = {
      v: 2,
      board: ["X", null, null, null, null, null, null, null, null],
      currentPlayer: "O",
      numbers: [1, 2, 5, 8],
      tokens: [],
      lastMove: "Player X claimed 1 with 9 − 4 − 3 − 1",
      mode: "guaranteed",
      passedOnce: false,
    };
    saveTicTacToeState(tabBClaim);

    // Open New Game picker, then trigger CAS conflict on token edit -> picker dismisses and reloads Tab B's match.
    tapButtonByText(host, "New Game");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).not.toBeNull();
    tapButtonByAria(host, "Number 9");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(TIC_TAC_TOE_STORAGE_KEY)!)).toEqual(tabBClaim);
    expect(host.querySelector('[aria-label="Square 1, claimed by X"]')).not.toBeNull();
    expect(host.textContent).toContain("Player O's turn");
    expect(host.textContent).toContain("Synced latest progress from another tab");

    // Pass Turn in this tab (showing Undo toast), then another tab saves a newer claim before storage event.
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player O passed");
    const tabBSecondClaim: TicTacToeState = {
      ...tabBClaim,
      board: ["X", "O", null, null, null, null, null, null, null],
      currentPlayer: "X",
      numbers: [3, 4, 5, 6],
      lastMove: "Player O claimed 2 with 8 − 5 − 2 + 1",
    };
    saveTicTacToeState(tabBSecondClaim);

    // Clicking Undo must NOT overwrite Tab B's second claim; it reloads Tab B's state instead.
    tapButtonByText(host, "Undo");
    expect(JSON.parse(window.localStorage.getItem(TIC_TAC_TOE_STORAGE_KEY)!)).toEqual(
      tabBSecondClaim,
    );
    expect(host.querySelector('[aria-label="Square 2, claimed by O"]')).not.toBeNull();
    expect(host.textContent).toContain("Synced latest progress from another tab");
    expect(host.textContent).not.toContain("Could not undo last action.");

    // Pass again to arm Undo and open New Game picker; a legacy v1 tab edit must NOT cancel UI state.
    tapButtonByText(host, "Pass Turn");
    expect(host.textContent).toContain("Player X passed");
    tapButtonByText(host, "New Game");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).not.toBeNull();
    const legacyPayload = JSON.stringify({
      v: 1,
      board: ["O", null, null, null, null, null, null, null, null],
      currentPlayer: "X",
      numbers: [1, 2, 3, 4],
      tokens: [],
      lastMove: "Legacy",
    });
    window.localStorage.setItem(LEGACY_TIC_TAC_TOE_STORAGE_KEY, legacyPayload);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: LEGACY_TIC_TAC_TOE_STORAGE_KEY,
        newValue: legacyPayload,
      }),
    );
    flush();
    expect(host.textContent).toContain("Player X passed");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Square 1, claimed by X"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Square 2, claimed by O"]')).not.toBeNull();

    // Another tab removing v2 storage while that stale v1 key exists clears match + Undo without resurrecting v1.
    window.localStorage.removeItem(TIC_TAC_TOE_STORAGE_KEY);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: TIC_TAC_TOE_STORAGE_KEY,
        newValue: null,
      }),
    );
    flush();

    // Undo toast and picker are dismissed, board is cleared (not resurrected from v1), and deleted v2 storage stays empty.
    expect(host.textContent).not.toContain("Player X passed");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();
    expect(host.querySelector('[aria-label="Square 1, open"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Square 2, open"]')).not.toBeNull();
    expect(window.localStorage.getItem(TIC_TAC_TOE_STORAGE_KEY)).toBeNull();
  });
});
