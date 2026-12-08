import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./components/AppShell";
import { SumSlidersView } from "./components/SumSlidersView";
import { ToastProvider } from "./components/UndoToast";
import { createProgressStore } from "./lib/storage";
import {
  clearMemorySumSlidersFallback,
  createNewSumSlidersGame,
  saveSumSlidersState,
  SUM_SLIDERS_STORAGE_KEY,
  type SumSlidersState,
} from "./lib/sumSliders";
import themesCss from "./themes.css?raw";

function tapTrack(host: HTMLElement, n: number) {
  const btn = host.querySelector(
    `button[aria-label^="Slide to ${n}"][aria-label$="${n}"], button[aria-label^="Slide to ${n},"]`,
  ) as HTMLButtonElement | null;
  expect(btn, `expected track button for ${n}`).not.toBeNull();
  btn!.click();
  flush();
}

function tapPin(host: HTMLElement, pin: "A" | "B") {
  const btn = host.querySelector(
    `button[aria-label^="Select Pin ${pin} "]`,
  ) as HTMLButtonElement | null;
  expect(btn, `expected Pin ${pin} button`).not.toBeNull();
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

describe("Sum Sliders UI", () => {
  let dispose: (() => void) | undefined;

  beforeEach(() => {
    clearMemorySumSlidersFallback();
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
    clearMemorySumSlidersFallback();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("slides pins to claim squares, allows doubles, gives feedback on invalid/taken moves, and supports Undo across turns", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    dispose = render(
      () => (
        <ToastProvider>
          <SumSlidersView onBack={() => {}} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    expect(host.querySelector('[data-game-play="sum_sliders"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.querySelectorAll('[role="grid"] > [role="row"]')).toHaveLength(4);
    expect(host.querySelectorAll('[role="gridcell"]')).toHaveLength(16);
    expect(host.querySelector('[aria-label="Current pins make 10"]')?.textContent).toBe("= 10");

    // Stationary tap on Pin A's current number (1) gives gentle feedback and keeps turn
    tapTrack(host, 1);
    expect(host.textContent).toContain("Pin A is already on 1");
    expect(host.textContent).toContain("Player 1's turn");

    // Off-board sum: Pin A 1 -> 9 gives 9 + 9 = 18 (not on Classic board 2..17)
    tapTrack(host, 9);
    expect(host.textContent).toContain("9 + 9 = 18");
    expect(host.textContent).toContain("not on this board");
    expect(host.textContent).toContain("Player 1's turn");

    // Valid move: Pin A 1 -> 5 claims 5 + 9 = 14
    tapTrack(host, 5);
    expect(host.querySelector('[aria-label="Square 14, claimed by Player 1"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Player 1 claimed 14 (5 + 9)");

    // Undo restores Player 1's turn, pins [1, 9], and unclaims square 14
    tapButtonByText(host, "Undo");
    expect(host.querySelector('[aria-label="Square 14, open"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.querySelector('[aria-label="Select Pin A (on 1)"]')).not.toBeNull();

    // Replay Pin A -> 5 (14), then P2 selects Pin B and slides 9 -> 5 (double 5 + 5 = 10)
    tapTrack(host, 5);
    tapPin(host, "B");
    tapTrack(host, 5);
    expect(host.querySelector('[aria-label="Square 10, claimed by Player 2"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Slide to 5, Pin A and Pin B here"]')).not.toBeNull();
    // Both pins remain independently selectable while doubled on 5
    expect(host.querySelector('button[aria-label="Select Pin A (on 5)"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Select Pin B (on 5)"]')).not.toBeNull();

    // P1 tries Pin B 5 -> 9 (5 + 9 = 14, already claimed by Player 1): keeps turn with feedback
    tapTrack(host, 9);
    expect(host.textContent).toContain("square 14 is already claimed by Player 1");
    expect(host.textContent).toContain("Player 1's turn");
  });

  it("shows winning line, disables controls at game over, supports Undo, and surfaces early Multiply stuck draws", () => {
    const preWin: SumSlidersState = {
      v: 1,
      mode: "junior",
      board: ["P1", null, null, null, "P1", null, null, null, null],
      pins: [5, 4],
      currentPlayer: "P1",
      lastMove: "Player 2 slid Pin B to 4 (5 + 4 = 9)",
    };
    saveSumSlidersState(preWin);

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <SumSlidersView onBack={() => {}} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    expect(host.querySelectorAll('[role="grid"] > [role="row"]')).toHaveLength(3);
    expect(host.querySelectorAll('[role="gridcell"]')).toHaveLength(9);

    // P1 moves Pin B 4 -> 5 => 5 + 5 = 10 to complete diagonal [2, 6, 10]
    tapPin(host, "B");
    tapTrack(host, 5);
    expect(host.textContent).toContain("Player 1 wins!");

    const winCell = host.querySelector('[aria-label="Square 10, claimed by Player 1"]') as HTMLElement;
    expect(winCell.className).toContain("bg-success");
    expect(winCell.className).toContain("text-success-content");
    const openCell = host.querySelector('[aria-label="Square 3, open"]') as HTMLElement;
    expect(openCell.className).toContain("opacity-55");

    // Track and pin buttons are disabled after game over
    const trackBtn = host.querySelector('button[aria-label^="Slide to 2"]') as HTMLButtonElement;
    expect(trackBtn.disabled).toBe(true);

    // Undo recovers from game over back to Player 1's turn
    tapButtonByText(host, "Undo");
    expect(host.textContent).not.toContain("Player 1 wins!");
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.querySelector('[aria-label="Square 10, open"]')).not.toBeNull();

    // Finish again, then switch to Multiply via game-over banner and play the early stuck-draw line 12→6→10→8→4
    tapPin(host, "B");
    tapTrack(host, 5);
    expect(host.textContent).toContain("Player 1 wins!");

    tapButtonByText(host, "Multiply");
    expect(host.querySelector('[aria-label="Mode: Multiply"]')).not.toBeNull();
    expect(host.textContent).toContain("Started a new game");

    tapTrack(host, 2); // P1: Pin A 1->2 => 2×6=12
    tapPin(host, "B");
    tapTrack(host, 3); // P2: Pin B 6->3 => 2×3=6
    tapTrack(host, 5); // P1: Pin B 3->5 => 2×5=10
    tapTrack(host, 4); // P2: Pin B 5->4 => 2×4=8
    tapTrack(host, 2); // P1: Pin B 4->2 => 2×2=4 -> stuck draw!

    expect(host.textContent).toContain("Draw - no legal moves left");
    expect(
      (host.querySelector('button[aria-label^="Slide to 1"]') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("supports 3-preset fresh-board keyboard switching, inline New Game picker dismissal, and preserves New Game Undo across fresh preset tweaks", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <SumSlidersView onBack={() => {}} />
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
    expect(radioByLabel("Classic").tabIndex).toBe(0);
    expect(radioByLabel("Junior").tabIndex).toBe(-1);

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

    // ArrowRight moves Classic -> Multiply (1-6 track) and updates focus
    radioByLabel("Classic").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    flush();
    expect(document.activeElement).toBe(radioByLabel("Multiply"));
    expect(host.querySelector('[aria-label="Mode: Multiply"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Number track 1 to 6"]')).not.toBeNull();

    // ArrowRight wraps Multiply -> Junior (3×3, 1-5 track)
    radioByLabel("Multiply").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    flush();
    expect(document.activeElement).toBe(radioByLabel("Junior"));
    expect(host.querySelector('[aria-label="Mode: Junior"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Number track 1 to 5"]')).not.toBeNull();

    // Claim a square -> hides fresh mode switcher
    tapTrack(host, 2); // 2 + 5 = 7
    expect(modeGroup()).toBeNull();

    // Opening and canceling / Escape-closing New Game picker does not touch storage
    const rawBeforePicker = window.localStorage.getItem(SUM_SLIDERS_STORAGE_KEY);
    tapButtonByText(host, "New Game");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).not.toBeNull();
    tapButtonByText(host, "Cancel");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();
    expect(window.localStorage.getItem(SUM_SLIDERS_STORAGE_KEY)).toBe(rawBeforePicker);

    tapButtonByText(host, "New Game");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    flush();
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();

    // Start a new Classic game from picker -> arms Undo, then tweak fresh preset to Multiply -> Undo still restores Junior match!
    tapButtonByText(host, "New Game");
    const picker = host.querySelector('[role="region"][aria-label="Start a new game"]')!;
    const pickClassic = Array.from(picker.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Classic"),
    ) as HTMLButtonElement;
    pickClassic.click();
    flush();
    expect(host.textContent).toContain("Started a new game");

    radioByLabel("Multiply").click();
    flush();
    expect(host.querySelector('[aria-label="Mode: Multiply"]')).not.toBeNull();
    expect(host.textContent).toContain("Started a new game");

    tapButtonByText(host, "Undo");
    expect(host.querySelector('[aria-label="Mode: Junior"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Square 7, claimed by Player 1"]')).not.toBeNull();

    // Starting New Game, dismissing the Undo toast, and switching fresh presets does not resurrect Undo
    tapButtonByText(host, "New Game");
    const picker2 = host.querySelector('[role="region"][aria-label="Start a new game"]')!;
    (
      Array.from(picker2.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Classic"),
      ) as HTMLButtonElement
    ).click();
    flush();
    expect(host.textContent).toContain("Started a new game");

    (host.querySelector('button[aria-label="Dismiss notification"]') as HTMLButtonElement).click();
    flush();
    expect(host.textContent).not.toContain("Started a new game");

    radioByLabel("Multiply").click();
    flush();
    expect(host.querySelector('[aria-label="Mode: Multiply"]')).not.toBeNull();
    expect(host.textContent).not.toContain("Started a new game");
  });

  it("launches from AppShell Home without writing fresh boards on mount, remembers last finished preset, handles popstate and storage fallback", () => {
    const finished: SumSlidersState = {
      v: 1,
      mode: "junior",
      board: ["P1", "P1", "P1", "P2", "P2", null, null, null, null],
      pins: [2, 2],
      currentPlayer: "P1",
      lastMove: "Player 1 slid Pin B to 2 (2 + 2 = 4)",
    };
    saveSumSlidersState(finished);
    const finishedRaw = window.localStorage.getItem(SUM_SLIDERS_STORAGE_KEY);

    const store = createProgressStore(window.localStorage);
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    const homeCard = () =>
      host.querySelector('section[aria-label="Pass and play"] button[data-game="sum_sliders"]') as HTMLButtonElement;
    expect(homeCard()).not.toBeNull();
    expect(homeCard().textContent).toContain("2 Players");

    // Reopening starts fresh in the last finished preset (Junior) WITHOUT overwriting storage on mount
    homeCard().click();
    flush();
    expect(host.querySelector('[data-game-play="sum_sliders"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Mode: Junior"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Square 2, open"]')).not.toBeNull();
    expect(window.localStorage.getItem(SUM_SLIDERS_STORAGE_KEY)).toBe(finishedRaw);

    // Simulate quota failure before making a move -> memory fallback keeps progress and shows warning banner
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    tapTrack(host, 2); // 2 + 5 = 7
    expect(host.textContent).toContain("Browser storage is unavailable");

    window.dispatchEvent(new PopStateEvent("popstate"));
    flush();
    expect(host.querySelector('[data-game-play="sum_sliders"]')).toBeNull();
    expect(homeCard().textContent).toContain("Resume");

    homeCard().click();
    flush();
    expect(host.querySelector('[aria-label="Square 7, claimed by Player 1"]')).not.toBeNull();

    // Verify dedicated dark palette selector exists in themes.css
    expect(themesCss).toMatch(
      /:root:has\(\[data-game-play="sum_sliders"\]\),\s*\[data-game="sum_sliders"\]\s*\{[\s\S]*?--p-primary:/,
    );
  });

  it("handles cross-tab CAS conflicts on moves and Undo and clears state when storage is removed", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <SumSlidersView onBack={() => {}} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // Another tab makes a claim before this tab receives its storage event
    const tabBMove: SumSlidersState = {
      ...createNewSumSlidersGame("classic"),
      board: [
        null, null, null, null,
        null, null, null, null,
        null, null, null, null,
        "P1", null, null, null,
      ],
      pins: [5, 9],
      currentPlayer: "P2",
      lastMove: "Player 1 slid Pin A to 5 (5 + 9 = 14)",
    };
    saveSumSlidersState(tabBMove);

    // Stale move in Tab A detects conflict and syncs Tab B's state
    tapTrack(host, 2);
    expect(JSON.parse(window.localStorage.getItem(SUM_SLIDERS_STORAGE_KEY)!)).toEqual(tabBMove);
    expect(host.querySelector('[aria-label="Square 14, claimed by Player 1"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Synced latest progress from another tab");

    // Tab A makes Move 2 (arming Undo), then Tab B writes a newer Move 3 before storage event
    tapPin(host, "B");
    tapTrack(host, 5); // 5 + 5 = 10
    expect(host.textContent).toContain("Player 2 claimed 10");

    const tabBNext: SumSlidersState = {
      ...tabBMove,
      board: [
        null, null, null, null,
        null, null, null, null,
        "P2", null, null, null,
        "P1", "P1", null, null,
      ],
      pins: [6, 9],
      currentPlayer: "P2",
      lastMove: "Player 1 slid Pin A to 6 (6 + 9 = 15)",
    };
    saveSumSlidersState(tabBNext);

    // Clicking Undo does not overwrite Tab B's Move 3; it syncs Tab B's state cleanly
    tapButtonByText(host, "Undo");
    expect(JSON.parse(window.localStorage.getItem(SUM_SLIDERS_STORAGE_KEY)!)).toEqual(tabBNext);
    expect(host.querySelector('[aria-label="Square 15, claimed by Player 1"]')).not.toBeNull();
    expect(host.textContent).toContain("Synced latest progress from another tab");
    expect(host.textContent).not.toContain("Could not undo last action.");

    // Another tab removes storage -> resets board cleanly without rewriting storage
    window.localStorage.removeItem(SUM_SLIDERS_STORAGE_KEY);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: SUM_SLIDERS_STORAGE_KEY,
        newValue: null,
      }),
    );
    flush();

    expect(host.querySelector('[aria-label="Square 14, open"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Square 15, open"]')).not.toBeNull();
    expect(window.localStorage.getItem(SUM_SLIDERS_STORAGE_KEY)).toBeNull();
  });
});
