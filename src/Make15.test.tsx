import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./components/AppShell";
import { Make15View } from "./components/Make15View";
import { ToastProvider } from "./components/UndoToast";
import {
  clearMemoryMake15Fallback,
  createNewMake15Game,
  MAKE_15_STORAGE_KEY,
  pickMake15Card,
  saveMake15State,
  type Make15State,
} from "./lib/make15";
import { createProgressStore } from "./lib/storage";
import themesCss from "./themes.css?raw";

function tapCard(host: HTMLElement, n: number) {
  const btn = host.querySelector(`button[data-card="${n}"]`) as HTMLButtonElement | null;
  expect(btn, `expected pool card ${n}`).not.toBeNull();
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

describe("Make 15 UI", () => {
  let dispose: (() => void) | undefined;

  beforeEach(() => {
    clearMemoryMake15Fallback();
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
    clearMemoryMake15Fallback();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("drafts cards into sorted hands, disables claimed cards, and supports Undo across turns", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    dispose = render(
      () => (
        <ToastProvider>
          <Make15View onBack={() => {}} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    expect(host.querySelector('[data-game-play="make_15"]')).not.toBeNull();
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.textContent).toContain("9 cards left");
    expect(host.querySelectorAll("button[data-card]")).toHaveLength(9);

    // P1 picks 8 -> disables card 8, adds to P1 hand, switches to P2
    tapCard(host, 8);
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("8 cards left");
    expect(host.textContent).toContain("Player 1 picked 8");
    const card8 = host.querySelector('button[data-card="8"]') as HTMLButtonElement;
    expect(card8.disabled).toBe(true);
    expect(card8.getAttribute("aria-label")).toBe("Card 8, claimed by Player 1");

    // P2 picks 9, P1 picks 2 -> P1 hand stays sorted [2, 8]
    tapCard(host, 9);
    tapCard(host, 2);
    const p1HandSection = host.querySelector('section[aria-label="Player 1\'s hand"]')!;
    const p1HandNums = Array.from(p1HandSection.querySelectorAll("[data-hand-card]")).map(
      (el) => el.textContent?.trim(),
    );
    expect(p1HandNums).toEqual(["2", "8"]);

    // Undo restores card 2 to the pool and hands turn back to Player 1
    tapButtonByText(host, "Undo");
    expect(host.textContent).toContain("Player 1's turn");
    expect((host.querySelector('button[data-card="2"]') as HTMLButtonElement).disabled).toBe(false);
    expect(
      Array.from(p1HandSection.querySelectorAll("[data-hand-card]")).map((el) =>
        el.textContent?.trim(),
      ),
    ).toEqual(["8"]);
  });

  it("highlights the winning triple, shows the optional 3x3 magic square at game over, supports Undo from game over, and handles draws", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <Make15View onBack={() => {}} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // Magic square is hidden during active play
    expect(host.querySelector('[aria-label="3 by 3 magic square"]')).toBeNull();

    // P1: 8, P2: 9, P1: 2, P2: 4, P1: 5 -> P1 wins with 2 + 5 + 8 = 15
    for (const card of [8, 9, 2, 4, 5]) {
      tapCard(host, card);
    }

    expect(host.textContent).toContain("Player 1 wins!");
    expect(host.textContent).toContain("2 + 5 + 8 = 15");

    // All pool buttons are disabled at game over and winning cards use success styling
    const card3 = host.querySelector('button[data-card="3"]') as HTMLButtonElement;
    expect(card3.disabled).toBe(true);
    const winCard5 = host.querySelector('button[data-card="5"]') as HTMLButtonElement;
    expect(winCard5.className).toContain("bg-success");

    // End-of-round 3x3 magic square disclosure shows all 9 numbers and highlights winning triple
    const magicTable = host.querySelector('[role="table"][aria-label="3 by 3 magic square"]')!;
    expect(magicTable).not.toBeNull();
    expect(magicTable.querySelectorAll('[role="row"]')).toHaveLength(3);
    expect(magicTable.querySelectorAll('[role="cell"]')).toHaveLength(9);
    for (const num of [2, 5, 8]) {
      const cell = magicTable.querySelector(
        `[aria-label="Magic square ${num}, claimed by Player 1"]`,
      ) as HTMLElement;
      expect(cell).not.toBeNull();
      expect(cell.className).toContain("bg-success");
    }

    // Undo recovers from game over and hides the magic square again
    tapButtonByText(host, "Undo");
    expect(host.textContent).not.toContain("Player 1 wins!");
    expect(host.textContent).toContain("Player 1's turn");
    expect(host.querySelector('[aria-label="3 by 3 magic square"]')).toBeNull();
    expect((host.querySelector('button[data-card="5"]') as HTMLButtonElement).disabled).toBe(false);

    // Finish again, start a fresh Make 15 game via Play Again, and play a 9-card draw
    tapCard(host, 5);
    expect(host.textContent).toContain("Player 1 wins!");
    tapButtonByText(host, "Make 15");
    for (const card of [5, 1, 8, 2, 6, 4, 3, 7, 9]) {
      tapCard(host, card);
    }
    expect(host.textContent).toContain("Draw game");
    expect(host.textContent).toContain("All cards claimed with no 3-card sum of 15");
    expect(host.querySelector('[role="table"][aria-label="3 by 3 magic square"]')).not.toBeNull();
  });

  it("supports Make 34 preset switching, 4-card wins, 4x4 magic square reveal, inline New Game picker, and New Game Undo preservation", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <Make15View onBack={() => {}} />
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

    expect(radioByLabel("Make 15").getAttribute("aria-checked")).toBe("true");

    // Modified arrow keys must not switch presets
    radioByLabel("Make 15").focus();
    radioByLabel("Make 15").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    flush();
    expect(radioByLabel("Make 15").getAttribute("aria-checked")).toBe("true");

    // ArrowRight switches Make 15 -> Make 34 (16 cards) and moves focus
    radioByLabel("Make 15").dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    flush();
    expect(document.activeElement).toBe(radioByLabel("Make 34"));
    expect(host.querySelector('[aria-label="Mode: Make 34"]')).not.toBeNull();
    expect(host.querySelectorAll("button[data-card]")).toHaveLength(16);

    // Pick a card in Make 34 -> hides fresh mode switcher
    tapCard(host, 16);
    expect(modeGroup()).toBeNull();

    // Cancel and Escape on New Game picker leave storage untouched
    const rawBeforePicker = window.localStorage.getItem(MAKE_15_STORAGE_KEY);
    tapButtonByText(host, "New Game");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).not.toBeNull();
    tapButtonByText(host, "Cancel");
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();
    expect(window.localStorage.getItem(MAKE_15_STORAGE_KEY)).toBe(rawBeforePicker);

    tapButtonByText(host, "New Game");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    flush();
    expect(host.querySelector('[role="region"][aria-label="Start a new game"]')).toBeNull();

    // Start a new Make 15 game from picker -> arms Undo, then tweak fresh preset to Make 34 -> Undo still restores the in-progress Make 34 game!
    tapButtonByText(host, "New Game");
    const picker = host.querySelector('[role="region"][aria-label="Start a new game"]')!;
    (
      Array.from(picker.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Cards 1–9"),
      ) as HTMLButtonElement
    ).click();
    flush();
    expect(host.textContent).toContain("Started a new game");
    expect(host.querySelectorAll("button[data-card]")).toHaveLength(9);

    radioByLabel("Make 34").click();
    flush();
    expect(host.querySelectorAll("button[data-card]")).toHaveLength(16);
    expect(host.textContent).toContain("Started a new game");

    tapButtonByText(host, "Undo");
    expect(host.querySelector('[aria-label="Mode: Make 34"]')).not.toBeNull();
    expect((host.querySelector('button[data-card="16"]') as HTMLButtonElement).disabled).toBe(true);

    // Finish the Make 34 win: P1 already has 16; finish 2 + 3 + 13 + 16 = 34 (row 3 of 4x4 magic square)
    for (const card of [1, 3, 4, 2, 5, 13]) {
      tapCard(host, card);
    }
    expect(host.textContent).toContain("Player 1 wins!");
    expect(host.textContent).toContain("2 + 3 + 13 + 16 = 34");

    const magic4 = host.querySelector('[role="table"][aria-label="4 by 4 magic square"]')!;
    expect(magic4).not.toBeNull();
    expect(magic4.querySelectorAll('[role="row"]')).toHaveLength(4);
    expect(magic4.querySelectorAll('[role="cell"]')).toHaveLength(16);
    for (const num of [2, 3, 13, 16]) {
      expect(
        (
          magic4.querySelector(
            `[aria-label="Magic square ${num}, claimed by Player 1"]`,
          ) as HTMLElement
        ).className,
      ).toContain("bg-success");
    }
  });

  it("launches from AppShell Home without writing fresh boards on mount, remembers last finished preset, handles popstate and storage fallback", () => {
    let finished: Make15State = createNewMake15Game("make_34");
    for (const card of [16, 1, 3, 4, 2, 5, 13]) {
      finished = pickMake15Card(finished, card).state;
    }
    saveMake15State(finished);
    const finishedRaw = window.localStorage.getItem(MAKE_15_STORAGE_KEY);

    const store = createProgressStore(window.localStorage);
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    const homeCard = () =>
      host.querySelector(
        'section[aria-label="Pass and play"] button[data-game="make_15"]',
      ) as HTMLButtonElement;
    expect(homeCard()).not.toBeNull();
    expect(homeCard().textContent).toContain("2 Players");

    // Reopening starts fresh in remembered preset (Make 34) without overwriting storage on mount
    homeCard().click();
    flush();
    expect(host.querySelector('[data-game-play="make_15"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Mode: Make 34"]')).not.toBeNull();
    expect(host.querySelectorAll("button[data-card]")).toHaveLength(16);
    expect(window.localStorage.getItem(MAKE_15_STORAGE_KEY)).toBe(finishedRaw);

    // Simulate quota failure before picking -> memory fallback keeps progress and shows warning banner
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    tapCard(host, 10);
    expect(host.textContent).toContain("Browser storage is unavailable");

    window.dispatchEvent(new PopStateEvent("popstate"));
    flush();
    expect(host.querySelector('[data-game-play="make_15"]')).toBeNull();
    expect(homeCard().textContent).toContain("Resume");

    homeCard().click();
    flush();
    expect((host.querySelector('button[data-card="10"]') as HTMLButtonElement).disabled).toBe(true);

    // Verify dedicated dark palette selector exists in themes.css
    expect(themesCss).toMatch(
      /:root:has\(\[data-game-play="make_15"\]\),\s*\[data-game="make_15"\]\s*\{[\s\S]*?--p-primary:/,
    );
  });

  it("handles cross-tab CAS conflicts on picks and Undo and clears state when storage is removed", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <Make15View onBack={() => {}} />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // Another tab picks card 5 before this tab receives its storage event
    const tabBMove = pickMake15Card(createNewMake15Game("make_15"), 5).state;
    saveMake15State(tabBMove);

    // Stale pick in Tab A detects conflict and syncs Tab B's state
    tapCard(host, 1);
    expect(JSON.parse(window.localStorage.getItem(MAKE_15_STORAGE_KEY)!)).toEqual(tabBMove);
    expect((host.querySelector('button[data-card="5"]') as HTMLButtonElement).disabled).toBe(true);
    expect((host.querySelector('button[data-card="1"]') as HTMLButtonElement).disabled).toBe(false);
    expect(host.textContent).toContain("Player 2's turn");
    expect(host.textContent).toContain("Synced latest progress from another tab");

    // Tab A makes Move 2 (arming Undo), then Tab B writes Move 3 before storage event
    tapCard(host, 9);
    expect(host.textContent).toContain("Player 2 picked 9");

    const tabBNext = pickMake15Card(
      pickMake15Card(tabBMove, 9).state,
      2,
    ).state;
    saveMake15State(tabBNext);

    // Clicking Undo syncs Tab B's Move 3 instead of overwriting it
    tapButtonByText(host, "Undo");
    expect(JSON.parse(window.localStorage.getItem(MAKE_15_STORAGE_KEY)!)).toEqual(tabBNext);
    expect((host.querySelector('button[data-card="2"]') as HTMLButtonElement).disabled).toBe(true);
    expect(host.textContent).toContain("Synced latest progress from another tab");

    // Another tab clears storage -> resets cleanly without rewriting storage
    window.localStorage.removeItem(MAKE_15_STORAGE_KEY);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: MAKE_15_STORAGE_KEY,
        newValue: null,
      }),
    );
    flush();

    expect((host.querySelector('button[data-card="5"]') as HTMLButtonElement).disabled).toBe(false);
    expect(window.localStorage.getItem(MAKE_15_STORAGE_KEY)).toBeNull();
  });
});
