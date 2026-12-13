import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./components/AppShell";
import { GamePlayView } from "./components/GamePlayView";
import { ToastProvider } from "./components/UndoToast";
import { CrossmathBoard } from "./components/boards/CrossmathBoard";
import { DigitsBoard } from "./components/boards/DigitsBoard";
import { EquationSearchBoard } from "./components/boards/EquationSearchBoard";
import { KenKenBoard } from "./components/boards/KenKenBoard";
import { Make1Board } from "./components/boards/Make1Board";
import { MiniSudokuBoard } from "./components/boards/MiniSudokuBoard";
import { NoTouchBoard } from "./components/boards/NoTouchBoard";
import { GAME_LIST } from "./lib/games";
import type {
  CrossmathPuzzle,
  CrossmathState,
  DigitsPuzzle,
  DigitsState,
  EquationSearchPuzzle,
  EquationSearchState,
  KenKenPuzzle,
  KenKenState,
  LoadedPuzzle,
  Make1Puzzle,
  Make1State,
  MiniSudokuPuzzle,
  MiniSudokuState,
  NoTouchPuzzle,
  NoTouchState,
  PlaySessionResponse,
} from "./lib/games";
import { createProgressStore, PROGRESS_KEY_PREFIX } from "./lib/storage";
import themesCss from "./themes.css?raw";

async function waitFor(assertion: () => void, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    flush();
    try {
      assertion();
      return;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw lastError;
}

describe("Math Bites gameplay flows", () => {
  let dispose: (() => void) | undefined;

  beforeEach(() => {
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
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("launches Mini Sudoku from Quick Play, persists moves + notes across Home, resets with UndoToast, and advances across games", async () => {
    const store = createProgressStore(window.localStorage);
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    Array.from(host.querySelectorAll('[role="radio"]'))
      .find((b) => b.textContent?.trim() === "Easy")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    flush();

    expect(window.localStorage.getItem("mathBites.difficulty")).toBe("easy");

    (host.querySelector('button[data-game="mini_sudoku"]') as HTMLButtonElement).click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
    });

    const firstEmpty = host.querySelector('button[aria-label$="empty"]') as HTMLButtonElement;
    const firstEmptyBaseLabel = firstEmpty.getAttribute("aria-label")!;
    (host.querySelector("button[aria-pressed]") as HTMLButtonElement).click();
    flush();
    firstEmpty.click();
    flush();
    (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 3"]') as HTMLButtonElement).click();
    flush();

    expect(
      host.querySelector(`button[aria-label="${firstEmptyBaseLabel}, notes 2 3"]`),
    ).not.toBeNull();

    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Home"))!
      .click();

    await waitFor(() => {
      const resumeBtn = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Resume in progress"),
      );
      expect(resumeBtn).toBeDefined();
      expect(resumeBtn?.getAttribute("data-game")).toBe("mini_sudoku");
    });

    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Resume in progress"))!
      .click();

    await waitFor(() => {
      expect(
        host.querySelector(`button[aria-label="${firstEmptyBaseLabel}, notes 2 3"]`),
      ).not.toBeNull();
    });

    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Reset")!
      .click();
    flush();

    expect(host.querySelector(`button[aria-label="${firstEmptyBaseLabel}"]`)).not.toBeNull();
    expect(host.textContent).toContain("Board reset");

    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Undo")!
      .click();
    flush();

    expect(
      host.querySelector(`button[aria-label="${firstEmptyBaseLabel}, notes 2 3"]`),
    ).not.toBeNull();

    const revealBtn = () =>
      Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.includes("Reveal") || b.textContent?.includes("Confirm reveal"),
      )!;
    revealBtn().click();
    flush();
    revealBtn().click();
    flush();

    expect(host.textContent).toContain("Solution revealed");
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Next Puzzle"))!
      .click();

    await waitFor(() => {
      const playRoot = host.querySelector("[data-game-play]");
      expect(playRoot).not.toBeNull();
      expect(playRoot?.getAttribute("data-game-play")).not.toBe("mini_sudoku");
    });
  });

  it("shows Make 1 Check diagnostic without grid toast and rejects invalid Nerdle guess through real engine", async () => {
    const store = createProgressStore(window.localStorage);
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    Array.from(host.querySelectorAll('[role="radio"]'))
      .find((b) => b.textContent?.trim() === "Easy")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    flush();

    (host.querySelector('button[data-game="make_1"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(host.querySelector('[aria-label="Make 1 keypad"]')).not.toBeNull();
    });

    const firstNumBtn = host.querySelector('button[aria-label^="Number "]') as HTMLButtonElement;
    firstNumBtn.click();
    flush();
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Check")!
      .click();
    flush();

    expect(host.textContent).toContain("missing:");
    expect(host.textContent).not.toContain("Looks good so far");

    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => {
      expect(host.querySelector("[data-game-play]")).toBeNull();
      expect(host.textContent).toContain("Quick Math Break");
    });

    (host.querySelector('button[data-game="nerdle"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(host.querySelector('[aria-label="Nerdle guess grid"]')).not.toBeNull();
    });

    const tapKey = (label: string) => {
      const btn = Array.from(host.querySelectorAll('[aria-label="Equation keypad"] button')).find(
        (b) => b.textContent?.trim() === label,
      ) as HTMLButtonElement;
      btn.click();
      flush();
    };
    tapKey("1");
    tapKey("+");
    tapKey("1");
    tapKey("=");
    tapKey("9");
    tapKey("9");
    (host.querySelector('button[aria-label="Submit guess"]') as HTMLButtonElement).click();
    flush();

    expect(host.textContent).toContain("is false");
  });

  it("supports interactive input across KenKen, Crossmath, No-Touch 1-9, Equation Search, Digits, and Make 1 boards", async () => {
    const kkPuzzle: KenKenPuzzle = {
      size: 3,
      cages: [
        { target: 3, op: "+", cells: [[0, 0], [0, 1]] },
        { target: 3, op: "=", cells: [[0, 2]] },
        { target: 6, op: "*", cells: [[1, 0], [2, 0]] },
        { target: 2, op: "-", cells: [[1, 1], [1, 2]] },
        { target: 3, op: "+", cells: [[2, 1], [2, 2]] },
      ],
    };
    const kkState: KenKenState = {
      grid: [
        [null, null, 3],
        [null, null, null],
        [null, null, null],
      ],
    };
    const kkChanges: KenKenState[] = [];
    const kkHost = document.createElement("div");
    document.body.appendChild(kkHost);
    const d1 = render(
      () => (
        <KenKenBoard
          puzzle={kkPuzzle}
          state={kkState}
          wrongCells={new Set()}
          disabled={false}
          onChangeState={(s) => kkChanges.push(s)}
        />
      ),
      kkHost,
    );
    flush();
    expect(kkHost.textContent).toContain("6×");
    (kkHost.querySelector('button[aria-label^="Row 1 column 1"]') as HTMLButtonElement).click();
    flush();
    (kkHost.querySelector('button[aria-label="Enter 1"]') as HTMLButtonElement).click();
    expect(kkChanges[0]?.grid[0][0]).toBe(1);
    d1();
    kkHost.remove();

    const cmPuzzle: CrossmathPuzzle = {
      rows: 3,
      cols: 5,
      grid: [
        ["", "+", "7", "=", "10"],
        [null, null, null, null, null],
        [null, null, null, null, null],
      ],
      tiles: ["3"],
    };
    const cmState: CrossmathState = { values: {} };
    const cmChanges: CrossmathState[] = [];
    const cmHost = document.createElement("div");
    document.body.appendChild(cmHost);
    const d2 = render(
      () => (
        <CrossmathBoard
          puzzle={cmPuzzle}
          state={cmState}
          wrongCells={new Set()}
          disabled={false}
          onChangeState={(s) => cmChanges.push(s)}
        />
      ),
      cmHost,
    );
    flush();
    (cmHost.querySelector('button[aria-label^="Blank row 1 col 1"]') as HTMLButtonElement).click();
    flush();
    const tileBtn = Array.from(cmHost.querySelectorAll('[aria-label="Tile bank"] button')).find(
      (b) => b.textContent?.trim() === "3",
    ) as HTMLButtonElement;
    tileBtn.click();
    expect(cmChanges[0]?.values?.["0,0"]).toBe("3");
    d2();
    cmHost.remove();

    const ntPuzzle: NoTouchPuzzle = {
      nodes: Array.from({ length: 9 }, (_, i) => ({
        id: i,
        x: (i % 3) * 3,
        y: Math.floor(i / 3) * 3,
        given: i === 0 ? 1 : null,
      })),
      edges: [
        [0, 1],
        [1, 2],
      ],
    };
    const ntState: NoTouchState = {
      values: [1, null, null, null, null, null, null, null, null],
    };
    const ntChanges: NoTouchState[] = [];
    const ntHost = document.createElement("div");
    document.body.appendChild(ntHost);
    const d3 = render(
      () => (
        <NoTouchBoard
          puzzle={ntPuzzle}
          state={ntState}
          wrongCells={new Set()}
          disabled={false}
          onChangeState={(s) => ntChanges.push(s)}
        />
      ),
      ntHost,
    );
    flush();
    expect(ntHost.querySelectorAll("svg line").length).toBe(2);
    (ntHost.querySelector('button[aria-label^="Node 2"]') as HTMLButtonElement).click();
    flush();
    (ntHost.querySelector('button[aria-label="Enter 5"]') as HTMLButtonElement).click();
    expect(ntChanges[0]?.values[1]).toBe(5);
    d3();
    ntHost.remove();

    const esPuzzle: EquationSearchPuzzle = {
      rows: 5,
      cols: 5,
      grid: [
        ["3", "+", "4", "=", "7"],
        ["*", "9", "2", "1", "-"],
        ["2", "5", "6", "8", "+"],
        ["=", "1", "0", "3", "4"],
        ["6", "+", "2", "=", "8"],
      ],
      targets: [7, 6, 8],
    };
    const esState: EquationSearchState = { found: [], hintedStarts: [] };
    const selections: [[number, number], [number, number]][] = [];
    const esHost = document.createElement("div");
    document.body.appendChild(esHost);
    const d4 = render(
      () => (
        <EquationSearchBoard
          puzzle={esPuzzle}
          state={esState}
          disabled={false}
          submitting={false}
          onSelectLine={async (s, e) => {
            selections.push([s, e]);
            return true;
          }}
        />
      ),
      esHost,
    );
    flush();
    const gridEl = esHost.querySelector('[role="grid"]') as HTMLElement;
    const capturedIds: number[] = [];
    const releasedIds: number[] = [];
    gridEl.setPointerCapture = (id: number) => {
      capturedIds.push(id);
    };
    gridEl.hasPointerCapture = (id: number) => capturedIds.includes(id) && !releasedIds.includes(id);
    gridEl.releasePointerCapture = (id: number) => {
      releasedIds.push(id);
    };
    const startCell = esHost.querySelector('button[data-rc="0,0"]') as HTMLButtonElement;
    const endCell = esHost.querySelector('button[data-rc="0,4"]') as HTMLButtonElement;

    const makePtrEvent = (type: string, pointerId: number) => {
      const ev = new Event(type, { bubbles: true }) as PointerEvent;
      Object.defineProperty(ev, "pointerId", { value: pointerId });
      return ev;
    };
    startCell.dispatchEvent(makePtrEvent("pointerdown", 7));
    flush();
    expect(capturedIds).toEqual([7]);
    gridEl.dispatchEvent(new Event("lostpointercapture", { bubbles: true }));
    flush();
    expect(startCell.classList.contains("bg-primary")).toBe(false);

    startCell.dispatchEvent(makePtrEvent("pointerdown", 9));
    flush();
    gridEl.dispatchEvent(makePtrEvent("pointerup", 9));
    flush();
    endCell.dispatchEvent(makePtrEvent("pointerdown", 10));
    flush();
    expect(selections).toEqual([
      [
        [0, 0],
        [0, 4],
      ],
    ]);
    d4();
    esHost.remove();

    const digPuzzle: DigitsPuzzle = { numbers: [2, 3, 5, 7, 11, 25], target: 230 };
    const digChanges: DigitsState[] = [];
    const digHost = document.createElement("div");
    document.body.appendChild(digHost);
    const d5 = render(
      () => (
        <DigitsBoard
          puzzle={digPuzzle}
          state={{ steps: [] }}
          disabled={false}
          onChangeState={(s) => digChanges.push(s)}
        />
      ),
      digHost,
    );
    flush();
    (digHost.querySelector('button[aria-label="Tile 25"]') as HTMLButtonElement).click();
    flush();
    (digHost.querySelector('button[aria-label="Operator -"]') as HTMLButtonElement).click();
    flush();
    (digHost.querySelector('button[aria-label="Tile 2"]') as HTMLButtonElement).click();
    flush();
    expect(digChanges[0]).toEqual({ steps: [{ left: 5, op: "-", right: 0 }] });
    d5();
    digHost.remove();

    const m1Puzzle: Make1Puzzle = { numbers: [2, 2, 4, 9] };
    const m1Changes: Make1State[] = [];
    const m1Host = document.createElement("div");
    document.body.appendChild(m1Host);
    const d6 = render(
      () => (
        <Make1Board
          puzzle={m1Puzzle}
          state={{ tokens: ["sqrt", "(", "9", ")", "+", "2"] }}
          disabled={false}
          onChangeState={(next) => m1Changes.push(next)}
        />
      ),
      m1Host,
    );
    flush();
    const num2Buttons = Array.from(
      m1Host.querySelectorAll('button[aria-label="Number 2"]'),
    ) as HTMLButtonElement[];
    expect(num2Buttons[0].disabled).toBe(true);
    expect(num2Buttons[1].disabled).toBe(false);
    num2Buttons[1].click();
    flush();
    expect(m1Changes[0]).toEqual({ tokens: ["sqrt", "(", "9", ")", "+", "2", "2"] });
    (m1Host.querySelector('button[aria-label="Backspace"]') as HTMLButtonElement).click();
    flush();
    expect(m1Changes[1]).toEqual({ tokens: ["sqrt", "(", "9", ")", "+"] });
    d6();
    m1Host.remove();
  });

  it("scopes per-puzzle dark theme attributes across Home cards, gameplay transitions, and Home return without mutating light/dark preference", async () => {
    document.documentElement.dataset.theme = "light";
    const store = createProgressStore(window.localStorage);
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    expect(host.querySelector("[data-game-play]")).toBeNull();
    const cardGames = Array.from(
      host.querySelectorAll('section[aria-label="Choose a game"] button[data-game]'),
    ).map((el) => el.getAttribute("data-game"));
    expect(cardGames).toEqual(GAME_LIST.map((g) => g.type));

    (host.querySelector('button[data-game="mini_sudoku"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(host.querySelector('[data-game-play="mini_sudoku"]')).not.toBeNull();
    });
    expect(document.documentElement.dataset.theme).toBe("light");

    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => {
      expect(host.querySelector("[data-game-play]")).toBeNull();
      expect(host.textContent).toContain("Quick Math Break");
    });
  });

  it("defines a complete dark palette in themes.css for every registered game type", () => {
    const requiredTokens = [
      "--p-b1:",
      "--p-b2:",
      "--p-b3:",
      "--p-bc:",
      "--p-primary:",
      "--p-pc:",
      "--p-success:",
      "--p-suc:",
      "--p-warning:",
      "--p-wac:",
      "--p-error:",
      "--p-erc:",
    ];
    expect(themesCss.length).toBeGreaterThan(0);
    for (const game of GAME_LIST) {
      const pattern = new RegExp(
        `:root:has\\(\\[data-game-play="${game.type}"\\]\\),\\s*\\[data-game="${game.type}"\\]\\s*\\{([^}]*)\\}`,
      );
      const match = themesCss.match(pattern);
      expect(match, `missing palette block for ${game.type}`).not.toBeNull();
      const body = match?.[1] ?? "";
      for (const token of requiredTokens) {
        expect(body, `missing ${token} in ${game.type} palette`).toContain(token);
      }
    }
    expect(themesCss).toContain(':root[data-theme="dark"]:has([data-game-play])');
    expect(themesCss).toContain(':root:not([data-theme]):has([data-game-play])');
    expect(themesCss).not.toMatch(/data-theme="light"[^\n]*data-game/);
  });

  it("toggles candidate notes, respects keyboard guards, and clears notes on placement across Mini Sudoku, KenKen, and No-Touch", () => {
    const sudokuPuzzle: MiniSudokuPuzzle = {
      size: 4,
      givens: [
        [1, null, null, 4],
        [null, 4, 1, null],
        [null, 1, null, 3],
        [4, null, 2, null],
      ],
    };
    const [sudokuState, setSudokuState] = createSignal<MiniSudokuState>({
      grid: sudokuPuzzle.givens.map((row) => row.slice()),
    });
    let sudokuEmitCount = 0;
    const sHost = document.createElement("div");
    document.body.appendChild(sHost);
    const d1 = render(
      () => (
        <MiniSudokuBoard
          puzzle={sudokuPuzzle}
          state={sudokuState()}
          wrongCells={new Set()}
          disabled={false}
          onChangeState={(next) => {
            sudokuEmitCount += 1;
            setSudokuState(next);
          }}
        />
      ),
      sHost,
    );
    flush();

    const notesToggle = () => sHost.querySelector("button[aria-pressed]") as HTMLButtonElement;
    expect(notesToggle().getAttribute("aria-pressed")).toBe("false");

    const cell01 = () =>
      sHost.querySelector('button[aria-label^="Row 1 column 2"]') as HTMLButtonElement;
    cell01().click();
    flush();
    cell01().dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
    flush();
    expect(notesToggle().getAttribute("aria-pressed")).toBe("true");
    cell01().dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true }));
    flush();
    cell01().dispatchEvent(new KeyboardEvent("keydown", { key: "3", repeat: true, bubbles: true }));
    flush();
    cell01().dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true }));
    flush();
    expect(sudokuState().notes).toEqual({ "0,1": [2, 3] });
    const sudokuGrid = sHost.querySelector('[role="grid"]') as HTMLElement;
    expect(sudokuGrid.parentElement?.className).toContain("aspect-square");
    expect(sudokuGrid.parentElement?.className).toContain("relative");
    expect(sudokuGrid.className).toContain("grid-rows-4");
    expect(cell01().className).toContain("relative");
    expect(cell01().className).toContain("focus-visible:z-10");
    expect(cell01().className).not.toContain("aspect-square");
    const sudokuNotesOverlay = cell01().querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(sudokuNotesOverlay.className).toContain("absolute");
    expect(sudokuNotesOverlay.className).toContain("grid-rows-2");
    expect(sudokuNotesOverlay.className).not.toContain("h-full");

    const outsideBtn = document.createElement("button");
    document.body.appendChild(outsideBtn);
    const emitsBeforeOutside = sudokuEmitCount;
    outsideBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true }));
    outsideBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
    flush();
    expect(sudokuEmitCount).toBe(emitsBeforeOutside);
    outsideBtn.remove();

    notesToggle().click();
    flush();
    (sHost.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    flush();
    expect(sudokuState().grid[0][1]).toBe(2);
    expect(sudokuState().notes).toBeUndefined();
    d1();
    sHost.remove();

    const kkPuzzle: KenKenPuzzle = {
      size: 3,
      cages: [
        { target: 3, op: "+", cells: [[0, 0], [0, 1]] },
        { target: 3, op: "=", cells: [[0, 2]] },
        { target: 6, op: "*", cells: [[1, 0], [2, 0]] },
        { target: 2, op: "-", cells: [[1, 1], [1, 2]] },
        { target: 3, op: "+", cells: [[2, 1], [2, 2]] },
      ],
    };
    const [kkState, setKkState] = createSignal<KenKenState>({
      grid: [
        [null, null, 3],
        [null, null, null],
        [null, null, null],
      ],
    });
    const kHost = document.createElement("div");
    document.body.appendChild(kHost);
    const d2 = render(
      () => (
        <KenKenBoard
          puzzle={kkPuzzle}
          state={kkState()}
          wrongCells={new Set()}
          disabled={false}
          onChangeState={(next) => setKkState(next)}
        />
      ),
      kHost,
    );
    flush();
    (kHost.querySelector("button[aria-pressed]") as HTMLButtonElement).click();
    flush();
    (kHost.querySelector('button[aria-label^="Row 1 column 1"]') as HTMLButtonElement).click();
    flush();
    (kHost.querySelector('button[aria-label="Enter 1"]') as HTMLButtonElement).click();
    flush();
    (kHost.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    flush();
    expect(kkState().notes).toEqual({ "0,0": [1, 2] });
    const kkGrid = kHost.querySelector('[role="grid"]') as HTMLElement;
    expect(kkGrid.parentElement?.className).toContain("aspect-square");
    expect(kkGrid.parentElement?.className).toContain("relative");
    expect(kkGrid.className).toContain("grid-rows-3");
    const kkCell = kHost.querySelector('button[aria-label^="Row 1 column 1"]') as HTMLButtonElement;
    expect(kkCell.className).toContain("relative");
    expect(kkCell.className).toContain("focus-visible:z-10");
    expect(kkCell.className).not.toContain("aspect-square");
    const kkNotesOverlay = kkCell.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(kkNotesOverlay.className).toContain("absolute");
    expect(kkNotesOverlay.className).toContain("grid-rows-2");
    expect(kkNotesOverlay.className).not.toContain("h-full");
    d2();
    kHost.remove();

    const ntPuzzle: NoTouchPuzzle = {
      nodes: Array.from({ length: 9 }, (_, i) => ({
        id: i,
        x: (i % 3) * 3,
        y: Math.floor(i / 3) * 3,
        given: i === 0 ? 1 : null,
      })),
      edges: [
        [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8],
      ],
    };
    const [ntState, setNtState] = createSignal<NoTouchState>({
      values: [1, null, 5, null, null, null, null, null, null],
    });
    const nHost = document.createElement("div");
    document.body.appendChild(nHost);
    const d3 = render(
      () => (
        <NoTouchBoard
          puzzle={ntPuzzle}
          state={ntState()}
          wrongCells={new Set()}
          disabled={false}
          onChangeState={(next) => setNtState(next)}
        />
      ),
      nHost,
    );
    flush();
    (nHost.querySelector("button[aria-pressed]") as HTMLButtonElement).click();
    flush();
    (nHost.querySelector('button[aria-label^="Node 2"]') as HTMLButtonElement).click();
    flush();
    (nHost.querySelector('button[aria-label="Enter 5"]') as HTMLButtonElement).click();
    flush();
    expect(ntState().values[2]).toBe(5);
    expect(ntState().notes).toEqual({ "1": [5] });
    const ntNotesOverlay = nHost.querySelector(
      'button[aria-label^="Node 2"] [aria-hidden="true"]',
    ) as HTMLElement;
    expect(ntNotesOverlay.className).not.toContain("absolute");
    expect(ntNotesOverlay.className).toContain("grid-rows-3");
    d3();
    nHost.remove();
  });

  it("refreshes the active puzzle session and clears stale feedback when another tab updates localStorage", async () => {
    const store = createProgressStore(window.localStorage);
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(() => <AppShell store={store} />, host);
    flush();

    Array.from(host.querySelectorAll('[role="radio"]'))
      .find((b) => b.textContent?.trim() === "Easy")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    flush();

    (host.querySelector('button[data-game="mini_sudoku"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
    });

    // Request a Hint so a transient hint banner is visible on this tab.
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Hint")!
      .click();
    flush();
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Placed");

    // Simulate another tab solving that same puzzle via localStorage + StorageEvent.
    const progressKey = Object.keys(window.localStorage).find((k) =>
      k.startsWith(PROGRESS_KEY_PREFIX),
    )!;
    const saved = JSON.parse(window.localStorage.getItem(progressKey)!) as Record<string, unknown>;
    window.localStorage.setItem(
      progressKey,
      JSON.stringify({
        ...saved,
        rev: (saved.rev as number) + 1,
        status: "solved",
        solvedOn: "2026-03-08",
        completedAt: "2026-03-08T12:00:00Z",
        updatedAt: "2026-03-08T12:00:00Z",
      }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key: progressKey }));
    flush();

    expect(host.textContent).toContain("✓ Solved");
    expect(host.textContent).not.toContain("Placed ");
  });

  it("shows Digits target diffs, lets player bank close scores while chasing exact, and preserves banked score on Reveal exact", () => {
    const puzzle: LoadedPuzzle = {
      id: "digits-ui-1",
      gameType: "digits",
      difficulty: "easy",
      title: "Clean Hundred",
      authorNote: null,
      tags: [],
      puzzleData: { numbers: [2, 4, 5, 8, 12, 20], target: 104 },
      solutionData: {
        steps: [
          { left: 5, op: "*", right: 2 },
          { left: 6, op: "+", right: 1 },
        ],
      },
    };

    const store = createProgressStore(window.localStorage);
    const [session, setSession] = createSignal<PlaySessionResponse>(store.buildSession(puzzle));
    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ToastProvider>
          <GamePlayView
            puzzle={puzzle}
            session={session()}
            store={store}
            loadingNext={false}
            onUpdateSession={(next) => setSession(next)}
            onPlayNext={() => {}}
            onBack={() => {}}
          />
        </ToastProvider>
      ),
      host,
    );
    flush();

    // Selecting a starting tile shows its diff in the Target card
    (host.querySelector('button[aria-label="Tile 20"]') as HTMLButtonElement).click();
    flush();
    expect(host.querySelector("[data-target-delta]")?.textContent).toContain("Selected 20 · 84 under");

    // Combine 20 * 5 = 100 (4 under -> 2 stars)
    (host.querySelector('button[aria-label="Operator *"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Tile 5"]') as HTMLButtonElement).click();
    flush();

    const derivedTile = host.querySelector('button[aria-label="Tile 100, 4 under"]') as HTMLButtonElement;
    expect(derivedTile).not.toBeNull();
    expect(derivedTile.textContent).toContain("4 under");
    expect(host.querySelector("[data-target-delta]")?.textContent).toContain(
      "Closest: 100 · 4 under · ★★☆",
    );
    expect(host.querySelector('[aria-label="Steps taken"]')?.textContent).toContain("(4 under)");

    // Bank 100 (★★☆) -> stays open to chase exact, announces toast, shows banked banner + Reveal exact
    const bankBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Bank 100 (4 under · ★★☆)"),
    ) as HTMLButtonElement;
    expect(bankBtn).toBeDefined();
    bankBtn.click();
    flush();

    expect(host.textContent).toContain("Banked 100 (★★☆) - keep trying for exact, or move on");
    expect(host.textContent).toContain("✓ Banked 100 · 4 under (★★☆)");
    expect(host.textContent).toContain("Reveal exact");
    expect(
      (host.querySelector('button[aria-label="Tile 100, 4 under"]') as HTMLButtonElement).disabled,
    ).toBe(false);

    // Improve bank to 102 (2 under · ★★☆) -> toast announces new value (not stale 100)
    (host.querySelector('button[aria-label="Tile 100, 4 under"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Operator +"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Tile 2"]') as HTMLButtonElement).click();
    flush();
    const updateBankBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Update best: 102 (2 under · ★★☆)"),
    ) as HTMLButtonElement;
    expect(updateBankBtn).toBeDefined();
    updateBankBtn.click();
    flush();
    expect(host.textContent).toContain("Banked 102 (★★☆) - keep trying for exact, or move on");
    expect(host.textContent).toContain("✓ Banked 102 · 2 under (★★☆)");

    // Undo back to 100 and finish exact (100 + 4 = 104) -> locks board with ★★★ Exact
    (host.querySelector('button[aria-label="Undo step"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Tile 100, 4 under"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Operator +"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Tile 4"]') as HTMLButtonElement).click();
    flush();

    expect(host.textContent).toContain("✓ Solved · ★★★ Exact");
    expect(
      (host.querySelector('button[aria-label="Tile 104, Exact"]') as HTMLButtonElement).disabled,
    ).toBe(true);

    // Second session: bank 100 then click Reveal exact -> keeps ★★☆ Within 10 and displays solution
    dispose();
    host.remove();
    window.localStorage.clear();

    const store2 = createProgressStore(window.localStorage);
    store2.applyAction(
      puzzle,
      { action: "save_state", stateData: { steps: [{ left: 5, op: "*", right: 2 }] } },
      "2026-03-08",
    );
    store2.applyAction(puzzle, { action: "submit_close" }, "2026-03-08");
    const [session2, setSession2] = createSignal<PlaySessionResponse>(store2.buildSession(puzzle));
    const host2 = document.createElement("div");
    document.body.appendChild(host2);
    dispose = render(
      () => (
        <ToastProvider>
          <GamePlayView
            puzzle={puzzle}
            session={session2()}
            store={store2}
            loadingNext={false}
            onUpdateSession={(next) => setSession2(next)}
            onPlayNext={() => {}}
            onBack={() => {}}
          />
        </ToastProvider>
      ),
      host2,
    );
    flush();

    const revealBtn = () =>
      Array.from(host2.querySelectorAll("button")).find(
        (b) =>
          b.textContent?.includes("Reveal exact") || b.textContent?.includes("Confirm reveal"),
      ) as HTMLButtonElement;
    revealBtn().click();
    flush();
    expect(revealBtn().textContent).toContain("Confirm reveal (keeps ★★☆)");
    revealBtn().click();
    flush();

    expect(host2.textContent).toContain("✓ Solved · ★★☆ Within 10");
    expect(host2.textContent).toContain("Banked 100 (4 under)");
    expect(host2.querySelector("[data-target-delta]")?.textContent).toBe("Exact solution");
    expect(host2.querySelector('button[aria-label="Tile 104, Exact"]')).not.toBeNull();

    // Corrupt solved Digits state stays locked with plain "✓ Solved" (not unearned "★★★ Exact")
    dispose();
    host2.remove();
    window.localStorage.clear();
    window.localStorage.setItem(
      `${PROGRESS_KEY_PREFIX}${puzzle.id}`,
      JSON.stringify({
        v: 1,
        rev: 3,
        status: "solved",
        stateData: { steps: [], bankedValue: 999999 },
        hintsUsed: 0,
        checksUsed: 0,
        solvedOn: "2026-03-08",
        completedAt: "2026-03-08T12:00:00Z",
        updatedAt: "2026-03-08T12:00:00Z",
      }),
    );
    const store3 = createProgressStore(window.localStorage);
    const host3 = document.createElement("div");
    document.body.appendChild(host3);
    dispose = render(
      () => (
        <ToastProvider>
          <GamePlayView
            puzzle={puzzle}
            session={store3.buildSession(puzzle)}
            store={store3}
            loadingNext={false}
            onUpdateSession={() => {}}
            onPlayNext={() => {}}
            onBack={() => {}}
          />
        </ToastProvider>
      ),
      host3,
    );
    flush();
    expect(host3.querySelector("h2")?.textContent).toBe("✓ Solved");
  });
});
