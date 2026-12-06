import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./components/AppShell";
import { CrossmathBoard } from "./components/boards/CrossmathBoard";
import { DigitsBoard } from "./components/boards/DigitsBoard";
import { EquationSearchBoard } from "./components/boards/EquationSearchBoard";
import { KenKenBoard } from "./components/boards/KenKenBoard";
import { Make1Board } from "./components/boards/Make1Board";
import { MiniSudokuBoard } from "./components/boards/MiniSudokuBoard";
import { NoTouchBoard } from "./components/boards/NoTouchBoard";
import type { User } from "./lib/api/client";
import { AuthProvider } from "./lib/auth";
import themesCss from "./themes.css?raw";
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
  Make1Puzzle,
  Make1State,
  MiniSudokuPuzzle,
  MiniSudokuState,
  NoTouchPuzzle,
  NoTouchState,
  OverviewResponse,
  PlaySessionResponse,
} from "./lib/games";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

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

const TEST_USER: User = {
  id: "00000000-0000-0000-0000-000000000001",
  email: "robert@example.com",
  name: "Robert",
  timezone: "UTC",
  createdAt: "2026-11-30T00:00:00Z",
  updatedAt: "2026-11-30T00:00:00Z",
};

function makeSudokuSession(id: string): PlaySessionResponse {
  return {
    puzzle: {
      id,
      gameType: "mini_sudoku",
      difficulty: "easy",
      title: "Pocket 4x4",
      authorNote: "Quick warmup",
      tags: ["4x4"],
      status: "active",
      progressStatus: "in_progress",
      createdAt: "2026-11-30T00:00:00Z",
      updatedAt: "2026-11-30T00:00:00Z",
    },
    puzzleData: {
      size: 4,
      givens: [
        [1, null, null, 4],
        [null, 4, 1, null],
        [null, 1, null, 3],
        [4, null, 2, null],
      ],
    },
    allowedActions: ["save_state", "check", "hint", "reset", "give_up"],
    progress: {
      status: "in_progress",
      hasStarted: true,
      stateData: {
        grid: [
          [1, null, null, 4],
          [null, 4, 1, null],
          [null, 1, null, 3],
          [4, null, 2, null],
        ],
      },
      hintsUsed: 0,
      checksUsed: 0,
      solvedOn: null,
      completedAt: null,
      updatedAt: "2026-11-30T00:00:01.123456Z",
    },
    solution: null,
    wrongCells: null,
    hintMessage: null,
    previousStateData: null,
  };
}

function makeNerdleSession(id: string): PlaySessionResponse {
  return {
    puzzle: {
      id,
      gameType: "nerdle",
      difficulty: "easy",
      title: "Warmup Sum",
      authorNote: null,
      tags: ["addition"],
      status: "active",
      progressStatus: null,
      createdAt: "2026-11-30T00:00:00Z",
      updatedAt: "2026-11-30T00:00:00Z",
    },
    puzzleData: { length: 6, maxGuesses: 6 },
    allowedActions: ["submit_guess", "hint", "give_up"],
    progress: {
      status: "in_progress",
      hasStarted: false,
      stateData: { guesses: [], revealedHints: {} },
      hintsUsed: 0,
      checksUsed: 0,
      solvedOn: null,
      completedAt: null,
      updatedAt: null,
    },
    solution: null,
    wrongCells: null,
    hintMessage: null,
    previousStateData: null,
  };
}

describe("Math Bites gameplay flows", () => {
  let dispose: (() => void) | undefined;

  beforeEach(() => {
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
    vi.restoreAllMocks();
  });

  it("launches Mini Sudoku from Quick Play, commits taps, resets with UndoToast, and solves Nerdle -> Next Puzzle", async () => {
    const overview: OverviewResponse = {
      stats: { currentStreak: 3, bestStreak: 5, solvedToday: 2, totalSolved: 12 },
      inventory: [
        { gameType: "nerdle", difficulty: "easy", total: 2, unsolved: 2, inProgress: 0, solved: 0 },
        { gameType: "mini_sudoku", difficulty: "easy", total: 2, unsolved: 1, inProgress: 1, solved: 0 },
      ],
      resumePuzzle: makeSudokuSession("11111111-1111-1111-1111-111111111111").puzzle,
    };

    const playPayloads: Record<string, unknown>[] = [];
    let sudokuSess = makeSudokuSession("11111111-1111-1111-1111-111111111111");
    const nerdleSess = makeNerdleSession("22222222-2222-2222-2222-222222222222");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(TEST_USER);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === `/api/puzzles/${sudokuSess.puzzle.id}` && method === "GET") {
        return jsonResponse(sudokuSess);
      }
      if (url.pathname === "/api/puzzles/next" && method === "GET") {
        return jsonResponse(nerdleSess);
      }
      if (url.pathname === `/api/puzzles/${sudokuSess.puzzle.id}/play` && method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        playPayloads.push(body);
        if (body.action === "save_state") {
          sudokuSess = {
            ...sudokuSess,
            progress: {
              ...sudokuSess.progress,
              stateData: body.stateData,
              updatedAt: "2026-11-30T00:00:02.654321Z",
            },
          };
          return jsonResponse(sudokuSess);
        }
        if (body.action === "reset") {
          const prev = sudokuSess.progress.stateData;
          sudokuSess = {
            ...sudokuSess,
            progress: {
              ...sudokuSess.progress,
              stateData: { grid: (sudokuSess.puzzleData as { givens: unknown }).givens },
              updatedAt: "2026-11-30T00:00:03.987654Z",
            },
            previousStateData: prev,
          };
          return jsonResponse(sudokuSess);
        }
      }
      if (url.pathname === `/api/puzzles/${nerdleSess.puzzle.id}/play` && method === "POST") {
        const body = (await req.json()) as { action: string; guess?: string };
        playPayloads.push(body);
        if (body.action === "submit_guess" && body.guess === "9+8=17") {
          return jsonResponse({
            ...nerdleSess,
            progress: {
              ...nerdleSess.progress,
              status: "solved",
              hasStarted: true,
              stateData: {
                guesses: [
                  {
                    guess: "9+8=17",
                    marks: ["correct", "correct", "correct", "correct", "correct", "correct"],
                  },
                ],
                revealedHints: {},
              },
              updatedAt: "2026-11-30T00:00:05.000000Z",
            },
            solution: { equation: "9+8=17" },
          });
        }
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <AuthProvider>
          <AppShell user={TEST_USER} />
        </AuthProvider>
      ),
      host,
    );

    await waitFor(() => {
      expect(host.textContent).toContain("Resume in progress");
      expect(host.textContent).toContain("Pocket 4x4");
    });

    // Resume Mini Sudoku
    const resumeBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Resume in progress"),
    )!;
    resumeBtn.click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
    });

    // Tap empty cell (row 1 col 2) and keypad "2"
    (host.querySelector('button[aria-label="Row 1 column 2 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();

    await waitFor(() => {
      expect(playPayloads.some((p) => p.action === "save_state")).toBe(true);
    });

    // Click Reset -> verify UndoToast appears and Undo sends exact expectedUpdatedAt
    const resetBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Reset",
    )!;
    resetBtn.click();

    await waitFor(() => {
      expect(host.textContent).toContain("Board reset");
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Undo"),
      ).toBeDefined();
    });

    const undoBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Undo",
    )!;
    undoBtn.click();

    await waitFor(() => {
      const resetCall = playPayloads.find((p) => p.action === "reset");
      expect(resetCall?.expectedUpdatedAt).toBe("2026-11-30T00:00:02.654321Z");
      const undoCall = playPayloads.find(
        (p) => p.action === "save_state" && p.expectedUpdatedAt === "2026-11-30T00:00:03.987654Z",
      );
      expect(undoCall).toBeDefined();
    });

    // Return Home and launch Nerdle via Play Next
    const backBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Home"),
    )!;
    backBtn.click();

    await waitFor(() => {
      expect(host.textContent).toContain("Play Next Puzzle");
    });

    const playNextBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Play Next Puzzle"),
    )!;
    playNextBtn.click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="Nerdle guess grid"]')).not.toBeNull();
    });

    // Enter "9+8=17" using keypad buttons and submit
    const tapKey = (label: string) => {
      const btn = Array.from(host.querySelectorAll('[aria-label="Equation keypad"] button')).find(
        (b) => b.textContent?.trim() === label,
      ) as HTMLButtonElement;
      btn.click();
      flush();
    };
    tapKey("9");
    tapKey("+");
    tapKey("8");
    tapKey("=");
    tapKey("1");
    tapKey("7");
    (host.querySelector('button[aria-label="Submit guess"]') as HTMLButtonElement).click();

    await waitFor(() => {
      expect(host.textContent).toContain("✓ Solved");
      expect(host.textContent).toContain("Next Puzzle");
      const guessCall = playPayloads.find((p) => p.action === "submit_guess");
      expect(guessCall?.expectUnstarted).toBe(true);
    });
  });

  it("supports interactive input across KenKen, Crossmath, No-Touch 1-9, and Equation Search boards", async () => {
    // 1. KenKen board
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

    // 2. Crossmath board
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

    // 3. No-Touch 1-9 board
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

    // 4. Equation Search two-tap selection + pointer capture recovery on lost capture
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

    // 1. pointerdown captures pointer 7 and highlights preview; lostpointercapture clears both.
    const makePtrEvent = (type: string, pointerId: number) => {
      const ev = new Event(type, { bubbles: true }) as PointerEvent;
      Object.defineProperty(ev, "pointerId", { value: pointerId });
      return ev;
    };
    startCell.dispatchEvent(makePtrEvent("pointerdown", 7));
    flush();
    expect(capturedIds).toEqual([7]);
    expect(startCell.classList.contains("bg-primary")).toBe(true);
    gridEl.dispatchEvent(new Event("lostpointercapture", { bubbles: true }));
    flush();
    expect(startCell.classList.contains("bg-primary")).toBe(false);

    // 2. pointercancel releases capture and clears drag state without submitting.
    startCell.dispatchEvent(makePtrEvent("pointerdown", 8));
    flush();
    gridEl.dispatchEvent(makePtrEvent("pointercancel", 8));
    flush();
    expect(releasedIds).toEqual([8]);
    expect(startCell.classList.contains("bg-primary")).toBe(false);
    expect(selections).toEqual([]);

    // 3. Subsequent two-tap selection releases capture on pointerup and submits the line.
    startCell.dispatchEvent(makePtrEvent("pointerdown", 9));
    flush();
    gridEl.dispatchEvent(makePtrEvent("pointerup", 9));
    flush();
    expect(releasedIds).toEqual([8, 9]);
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
  });

  it("preserves newer taps while an earlier save is in flight and advances across games on Next Puzzle", async () => {
    const overview: OverviewResponse = {
      stats: { currentStreak: 1, bestStreak: 1, solvedToday: 0, totalSolved: 0 },
      inventory: [
        { gameType: "mini_sudoku", difficulty: "easy", total: 2, unsolved: 2, inProgress: 0, solved: 0 },
        { gameType: "nerdle", difficulty: "easy", total: 1, unsolved: 1, inProgress: 0, solved: 0 },
      ],
      resumePuzzle: null,
    };
    const sudoku1 = makeSudokuSession("33333333-3333-3333-3333-333333333333");
    const nerdle2 = makeNerdleSession("44444444-4444-4444-4444-444444444444");
    let resolveFirstSave = null as ((res: Response) => void) | null;
    let resolveSecondSave = null as ((res: Response) => void) | null;
    const savedGrids: (number | null)[][][] = [];
    const nextRequests: { gameType: string | null; excludeId: string | null }[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(TEST_USER);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === "/api/puzzles/next" && method === "GET") {
        nextRequests.push({
          gameType: url.searchParams.get("gameType"),
          excludeId: url.searchParams.get("excludeId"),
        });
        if (nextRequests.length === 1) return jsonResponse(sudoku1);
        if (nextRequests.length === 2 && !url.searchParams.get("gameType")) {
          return jsonResponse(nerdle2);
        }
        return jsonResponse({ error: "all done" }, 404);
      }
      if (url.pathname === `/api/puzzles/${sudoku1.puzzle.id}/play` && method === "POST") {
        const body = (await req.json()) as { action: string; stateData?: { grid: (number | null)[][] } };
        if (body.action === "save_state" && body.stateData) {
          savedGrids.push(body.stateData.grid);
          const respPayload: PlaySessionResponse = {
            ...sudoku1,
            progress: {
              ...sudoku1.progress,
              stateData: body.stateData,
              updatedAt: `2026-11-30T00:00:0${savedGrids.length}.000000Z`,
            },
          };
          if (savedGrids.length === 1) {
            return new Promise<Response>((resolve) => {
              resolveFirstSave = resolve;
            });
          }
          if (savedGrids.length === 2) {
            return new Promise<Response>((resolve) => {
              resolveSecondSave = resolve;
            });
          }
          return jsonResponse(respPayload);
        }
        if (body.action === "give_up") {
          return jsonResponse({
            ...sudoku1,
            progress: { ...sudoku1.progress, status: "given_up" },
            solution: {
              grid: [
                [1, 2, 3, 4],
                [3, 4, 1, 2],
                [2, 1, 4, 3],
                [4, 3, 2, 1],
              ],
            },
          });
        }
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <AuthProvider>
          <AppShell user={TEST_USER} />
        </AuthProvider>
      ),
      host,
    );

    await waitFor(() => {
      expect(host.textContent).toContain("Play Next Puzzle");
    });
    const playNextBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Play Next Puzzle"),
    )!;
    playNextBtn.click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
    });

    // Tap A: row 1 col 2 -> 2 (in flight, held open)
    (host.querySelector('button[aria-label="Row 1 column 2 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(resolveFirstSave).not.toBeNull();
    });

    // Tap B before A responds: row 1 col 3 -> 3
    (host.querySelector('button[aria-label="Row 1 column 3 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 3"]') as HTMLButtonElement).click();
    flush();

    // Now resolve A's stale server response -> cell (0,2) MUST STILL keep "3" and flush B!
    resolveFirstSave!(
      jsonResponse({
        ...sudoku1,
        progress: {
          ...sudoku1.progress,
          stateData: { grid: savedGrids[0] },
          updatedAt: "2026-11-30T00:00:01.000000Z",
        },
      }),
    );

    await waitFor(() => {
      expect(savedGrids.length).toBe(2);
      expect(resolveSecondSave).not.toBeNull();
      // Even BEFORE the second save resolves, the DOM must still display "3" (never reverted by stale 1st reply).
      expect(host.querySelector('button[aria-label="Row 1 column 3 value 3"]')).not.toBeNull();
      expect(savedGrids[1]?.[0]?.[1]).toBe(2);
      expect(savedGrids[1]?.[0]?.[2]).toBe(3);
    });
    resolveSecondSave!(
      jsonResponse({
        ...sudoku1,
        progress: {
          ...sudoku1.progress,
          stateData: { grid: savedGrids[1] },
          updatedAt: "2026-11-30T00:00:02.000000Z",
        },
      }),
    );

    // Two-tap Reveal -> click Next Puzzle -> requests across games (no gameType) with excludeId!
    const revealBtn = () =>
      Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.includes("Reveal") || b.textContent?.includes("Confirm reveal"),
      )!;
    revealBtn().click();
    flush();
    revealBtn().click();

    await waitFor(() => {
      expect(host.textContent).toContain("Solution revealed");
    });
    const nextBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Next Puzzle"),
    )!;
    nextBtn.click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="Nerdle guess grid"]')).not.toBeNull();
    });
    expect(nextRequests).toEqual([
      { gameType: null, excludeId: null },
      { gameType: null, excludeId: sudoku1.puzzle.id },
    ]);
  });

  it("filters initial game-card launch by gameType, then continues across games on Next Puzzle with difficulty preserved", async () => {
    const overview: OverviewResponse = {
      stats: { currentStreak: 1, bestStreak: 1, solvedToday: 0, totalSolved: 0 },
      inventory: [
        { gameType: "mini_sudoku", difficulty: "medium", total: 2, unsolved: 2, inProgress: 0, solved: 0 },
        { gameType: "nerdle", difficulty: "medium", total: 1, unsolved: 1, inProgress: 0, solved: 0 },
      ],
      resumePuzzle: null,
    };
    const sudoku1 = makeSudokuSession("33333333-3333-3333-3333-333333333341");
    sudoku1.puzzle.difficulty = "medium";
    const nerdle2 = makeNerdleSession("44444444-4444-4444-4444-444444444442");
    nerdle2.puzzle.difficulty = "medium";
    const nextRequests: { gameType: string | null; difficulty: string | null; excludeId: string | null }[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(TEST_USER);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === "/api/puzzles/next" && method === "GET") {
        nextRequests.push({
          gameType: url.searchParams.get("gameType"),
          difficulty: url.searchParams.get("difficulty"),
          excludeId: url.searchParams.get("excludeId"),
        });
        if (nextRequests.length === 1) return jsonResponse(sudoku1);
        if (nextRequests.length === 2) return jsonResponse(nerdle2);
        return jsonResponse({ error: "No more unsolved puzzles" }, 404);
      }
      if (url.pathname === `/api/puzzles/${sudoku1.puzzle.id}/play` && method === "POST") {
        return jsonResponse({
          ...sudoku1,
          progress: { ...sudoku1.progress, status: "given_up" },
          solution: {
            grid: [
              [1, 2, 3, 4],
              [3, 4, 1, 2],
              [2, 1, 4, 3],
              [4, 3, 2, 1],
            ],
          },
        });
      }
      if (url.pathname === `/api/puzzles/${nerdle2.puzzle.id}/play` && method === "POST") {
        return jsonResponse({
          ...nerdle2,
          progress: { ...nerdle2.progress, status: "solved", hasStarted: true },
          solution: { equation: "9+8=17" },
        });
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    try {
      const host = document.createElement("div");
      document.body.appendChild(host);
      dispose = render(
        () => (
          <AuthProvider>
            <AppShell user={TEST_USER} />
          </AuthProvider>
        ),
        host,
      );

      await waitFor(() => {
        expect(host.querySelector('button[data-game="mini_sudoku"]')).not.toBeNull();
      });

      Array.from(host.querySelectorAll('[role="radio"]'))
        .find((b) => b.textContent?.trim() === "Medium")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      flush();

      (host.querySelector('button[data-game="mini_sudoku"]') as HTMLButtonElement).click();

      await waitFor(() => {
        expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
      });

      const revealBtn = () =>
        Array.from(host.querySelectorAll("button")).find(
          (b) => b.textContent?.includes("Reveal") || b.textContent?.includes("Confirm reveal"),
        )!;
      revealBtn().click();
      flush();
      revealBtn().click();

      await waitFor(() => {
        expect(host.textContent).toContain("Next Puzzle");
      });
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("Next Puzzle"))!
        .click();

      await waitFor(() => {
        expect(host.querySelector('[aria-label="Nerdle guess grid"]')).not.toBeNull();
      });

      // Solve Nerdle and verify exhaustion returns Home with toast.
      const tapKey = (label: string) => {
        const btn = Array.from(host.querySelectorAll('[aria-label="Equation keypad"] button')).find(
          (b) => b.textContent?.trim() === label,
        ) as HTMLButtonElement;
        btn.click();
        flush();
      };
      tapKey("9");
      tapKey("+");
      tapKey("8");
      tapKey("=");
      tapKey("1");
      tapKey("7");
      (host.querySelector('button[aria-label="Submit guess"]') as HTMLButtonElement).click();

      await waitFor(() => {
        expect(host.textContent).toContain("✓ Solved");
      });
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("Next Puzzle"))!
        .click();

      await waitFor(() => {
        expect(host.textContent).toContain("Quick Math Break");
        expect(host.textContent).toContain("No more unsolved puzzles");
      });

      expect(nextRequests).toEqual([
        { gameType: "mini_sudoku", difficulty: "medium", excludeId: null },
        { gameType: null, difficulty: "medium", excludeId: sudoku1.puzzle.id },
        { gameType: null, difficulty: "medium", excludeId: nerdle2.puzzle.id },
      ]);
    } finally {
      window.localStorage.removeItem("mathBites.difficulty");
    }
  });

  it("persists difficulty filter, does not resubmit stale state after 409 reconcile, and retries failed saves", async () => {
    window.localStorage.setItem("mathBites.difficulty", "hard");
    try {
      const overview: OverviewResponse = {
        stats: { currentStreak: 0, bestStreak: 0, solvedToday: 0, totalSolved: 0 },
        inventory: [
          { gameType: "mini_sudoku", difficulty: "hard", total: 1, unsolved: 1, inProgress: 0, solved: 0 },
        ],
        resumePuzzle: null,
      };
      const sudoku1 = makeSudokuSession("55555555-5555-5555-5555-555555555555");
      const remoteSynced: PlaySessionResponse = {
        ...sudoku1,
        progress: {
          ...sudoku1.progress,
          stateData: {
            grid: [
              [1, 3, null, 4],
              [null, 4, 1, null],
              [null, 1, null, 3],
              [4, null, 2, null],
            ],
          },
          updatedAt: "2026-11-30T00:05:00.000000Z",
        },
      };
      const nextDiffQueries: (string | null)[] = [];
      let playCall = 0;

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const req = input instanceof Request ? input : new Request(String(input), init);
        const url = new URL(req.url);
        const method = req.method.toUpperCase();

        if (url.pathname === "/api/app") {
          return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
        }
        if (url.pathname === "/api/auth/me") {
          return jsonResponse(TEST_USER);
        }
        if (url.pathname === "/api/overview") {
          return jsonResponse(overview);
        }
        if (url.pathname === "/api/puzzles/next" && method === "GET") {
          nextDiffQueries.push(url.searchParams.get("difficulty"));
          return jsonResponse(sudoku1);
        }
        if (url.pathname === `/api/puzzles/${sudoku1.puzzle.id}` && method === "GET") {
          return jsonResponse(remoteSynced);
        }
        if (url.pathname === `/api/puzzles/${sudoku1.puzzle.id}/play` && method === "POST") {
          playCall += 1;
          const body = (await req.json()) as { action: string; stateData?: unknown };
          if (playCall === 1) {
            return jsonResponse({ error: "concurrent edit" }, 409);
          }
          if (playCall === 2) {
            return jsonResponse({ ...remoteSynced, wrongCells: [] });
          }
          if (playCall === 3) {
            throw new TypeError("offline");
          }
          return jsonResponse({
            ...remoteSynced,
            progress: {
              ...remoteSynced.progress,
              stateData: body.stateData,
              updatedAt: "2026-11-30T00:06:00.000000Z",
            },
          });
        }
        return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
      });

      const host = document.createElement("div");
      document.body.appendChild(host);
      dispose = render(
        () => (
          <AuthProvider>
            <AppShell user={TEST_USER} />
          </AuthProvider>
        ),
        host,
      );

      await waitFor(() => {
        expect(host.textContent).toContain("Play Next Puzzle");
      });
      const playNextBtn = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Play Next Puzzle"),
      )!;
      playNextBtn.click();

      await waitFor(() => {
        expect(nextDiffQueries).toEqual(["hard"]);
        expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
      });

      // Trigger 409 on first tap -> reconciles to remoteSynced (value 3 at row 1 col 2) and does NOT offer Retry.
      (host.querySelector('button[aria-label="Row 1 column 2 empty"]') as HTMLButtonElement).click();
      flush();
      (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();

      await waitFor(() => {
        expect(host.querySelector('button[aria-label="Row 1 column 2 value 3"]')).not.toBeNull();
        expect(
          Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
        ).toBeUndefined();
      });

      // Clicking Check runs cleanly without resubmitting the discarded stale tap.
      const checkBtn = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Check",
      )!;
      checkBtn.click();
      await waitFor(() => {
        expect(playCall).toBe(2);
      });

      // Network failure on next tap shows Retry, and clicking Retry succeeds.
      (host.querySelector('button[aria-label="Row 1 column 3 empty"]') as HTMLButtonElement).click();
      flush();
      (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();

      await waitFor(() => {
        expect(
          Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
        ).toBeDefined();
      });

      const retryBtn = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Retry",
      )!;
      retryBtn.click();
      await waitFor(() => {
        expect(playCall).toBe(4);
        expect(
          Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
        ).toBeUndefined();
        expect(host.querySelector("header")?.textContent).not.toContain("Saved");
        expect(host.querySelector("header")?.textContent).not.toContain("Saving");
      });
    } finally {
      window.localStorage.removeItem("mathBites.difficulty");
    }
  });

  it("retains offline edits across Home navigation and keeps queued taps when 409 refresh fails", async () => {
    const unstarted = makeSudokuSession("66666666-6666-6666-6666-666666666666");
    unstarted.progress.hasStarted = false;
    unstarted.progress.updatedAt = null;
    const overview: OverviewResponse = {
      stats: { currentStreak: 0, bestStreak: 0, solvedToday: 0, totalSolved: 0 },
      inventory: [
        { gameType: "mini_sudoku", difficulty: "easy", total: 1, unsolved: 1, inProgress: 0, solved: 0 },
      ],
      resumePuzzle: null,
    };

    let offline = true;
    let failGetOnConflict = false;
    let resolveInFlight = null as ((res: Response) => void) | null;
    const playPayloads: Record<string, unknown>[] = [];
    let currentServerSession = unstarted;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(TEST_USER);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === "/api/puzzles/next" && method === "GET") {
        return jsonResponse(currentServerSession);
      }
      if (url.pathname === `/api/puzzles/${unstarted.puzzle.id}` && method === "GET") {
        if (failGetOnConflict) {
          throw new TypeError("refresh failed");
        }
        return jsonResponse(currentServerSession);
      }
      if (url.pathname === `/api/puzzles/${unstarted.puzzle.id}/play` && method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        playPayloads.push(body);
        if (offline) {
          throw new TypeError("offline");
        }
        if (failGetOnConflict && playPayloads.length === 4) {
          return new Promise<Response>((resolve) => {
            resolveInFlight = resolve;
          });
        }
        currentServerSession = {
          ...currentServerSession,
          progress: {
            ...currentServerSession.progress,
            hasStarted: true,
            stateData: body.stateData,
            updatedAt: "2026-11-30T00:10:00.000000Z",
          },
        };
        return jsonResponse(currentServerSession);
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <AuthProvider>
          <AppShell user={TEST_USER} />
        </AuthProvider>
      ),
      host,
    );

    await waitFor(() => {
      expect(host.textContent).toContain("Play Next Puzzle");
    });
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Play Next Puzzle"))!
      .click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
    });

    // 1. Tap while offline -> fails with expectUnstarted: true and shows Retry.
    (host.querySelector('button[aria-label="Row 1 column 2 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();

    await waitFor(() => {
      expect(playPayloads[0]?.expectUnstarted).toBe(true);
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
      ).toBeDefined();
    });

    // 2. Return Home while still offline -> even with server resumePuzzle=null and a different
    //    difficulty filter, Home lists the retained draft under "Resume unsaved edits".
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Home"))!
      .click();

    await waitFor(() => {
      expect(host.textContent).toContain("Resume unsaved edits");
      expect(host.textContent).toContain("Pocket 4x4");
    });
    Array.from(host.querySelectorAll('[role="radio"]'))
      .find((b) => b.textContent?.trim() === "Hard")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    flush();
    expect(host.textContent).toContain("Resume unsaved edits");
    window.localStorage.removeItem("mathBites.difficulty");

    // 3. Come back online and reopen via Resume unsaved edits -> unsaved edit ("2") and Retry are restored!
    offline = false;
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Resume unsaved edits"))!
      .click();

    await waitFor(() => {
      expect(host.querySelector('button[aria-label="Row 1 column 2 value 2"]')).not.toBeNull();
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
      ).toBeDefined();
    });

    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Retry")!
      .click();

    await waitFor(() => {
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
      ).toBeUndefined();
      expect(playPayloads[2]?.expectUnstarted).toBe(true);
    });

    // 4. Queue a newer tap while an earlier tap gets 409 and refresh GET fails -> Retry retains queued tap!
    failGetOnConflict = true;
    (host.querySelector('button[aria-label="Row 1 column 3 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 3"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(resolveInFlight).not.toBeNull();
    });

    // Queue newer tap (Row 2 column 1 -> 3) while earlier save is in flight.
    (host.querySelector('button[aria-label="Row 2 column 1 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 3"]') as HTMLButtonElement).click();
    flush();

    // Earlier save returns 409 and refresh GET throws.
    resolveInFlight!(jsonResponse({ error: "concurrent edit" }, 409));

    await waitFor(() => {
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
      ).toBeDefined();
    });

    // Clicking Retry now flushes the queued newer tap (including row 2 col 1 = 3).
    failGetOnConflict = false;
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Retry")!
      .click();

    await waitFor(() => {
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
      ).toBeUndefined();
      const last = playPayloads[playPayloads.length - 1] as {
        stateData?: { grid?: (number | null)[][] };
        expectedUpdatedAt?: string;
      };
      expect(last.expectedUpdatedAt).toBe("2026-11-30T00:10:00.000000Z");
      expect(last.stateData?.grid?.[1]?.[0]).toBe(3);
    });
  });

  it("waits for in-flight saves after browser Back before reopening and preserves queued drafts on failure", async () => {
    const sess = makeSudokuSession("77777777-7777-7777-7777-777777777777");
    const overview: OverviewResponse = {
      stats: { currentStreak: 0, bestStreak: 0, solvedToday: 0, totalSolved: 0 },
      inventory: [
        { gameType: "mini_sudoku", difficulty: "easy", total: 1, unsolved: 1, inProgress: 0, solved: 0 },
      ],
      resumePuzzle: sess.puzzle,
    };

    let serverSess = sess;
    let getPuzzleCalls = 0;
    let resolveFirstSave = null as ((res: Response) => void) | null;
    let failSecondSave = false;
    const playPayloads: Record<string, unknown>[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(TEST_USER);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === `/api/puzzles/${sess.puzzle.id}` && method === "GET") {
        getPuzzleCalls += 1;
        return jsonResponse(serverSess);
      }
      if (url.pathname === `/api/puzzles/${sess.puzzle.id}/play` && method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        playPayloads.push(body);
        if (playPayloads.length === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirstSave = resolve;
          });
        }
        if (failSecondSave && playPayloads.length === 2) {
          throw new TypeError("offline on queued edit");
        }
        serverSess = {
          ...serverSess,
          progress: {
            ...serverSess.progress,
            stateData: body.stateData,
            updatedAt: `2026-11-30T00:20:0${playPayloads.length}.000000Z`,
          },
        };
        return jsonResponse(serverSess);
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <AuthProvider>
          <AppShell user={TEST_USER} />
        </AuthProvider>
      ),
      host,
    );

    await waitFor(() => {
      expect(host.textContent).toContain("Resume in progress");
    });
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Resume in progress"))!
      .click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
    });

    // Tap 1 in flight, Tap 2 queued, then browser Back (popstate) unmounts GamePlayView.
    (host.querySelector('button[aria-label="Row 1 column 2 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(resolveFirstSave).not.toBeNull();
    });
    (host.querySelector('button[aria-label="Row 1 column 3 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 3"]') as HTMLButtonElement).click();
    flush();

    failSecondSave = true;
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => {
      expect(host.textContent).toContain("Resume unsaved edits");
      expect(host.textContent).not.toContain("Resume in progress");
    });

    // Click Resume BEFORE the background save settles -> GET must wait until saves finish.
    const callsBeforeResume = getPuzzleCalls;
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Resume unsaved edits"))!
      .click();
    await new Promise((r) => setTimeout(r, 25));
    expect(getPuzzleCalls).toBe(callsBeforeResume);

    // Resolve Tap 1 with updatedAt T2 -> queued Tap 2 runs with T2 and fails offline ->
    // waitForActiveSaves completes, GET returns T2, and reopened board restores Tap 2 + Retry with T2!
    const tap1State = (playPayloads[0] as { stateData: unknown }).stateData;
    serverSess = {
      ...serverSess,
      progress: {
        ...serverSess.progress,
        stateData: tap1State,
        updatedAt: "2026-11-30T00:20:01.000000Z",
      },
    };
    resolveFirstSave!(jsonResponse(serverSess));

    await waitFor(() => {
      expect(getPuzzleCalls).toBe(callsBeforeResume + 1);
      expect(host.querySelector('button[aria-label="Row 1 column 3 value 3"]')).not.toBeNull();
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
      ).toBeDefined();
    });

    // Clicking Retry sends Tap 2 with T2 (not stale T1) and succeeds cleanly.
    failSecondSave = false;
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Retry")!
      .click();

    await waitFor(() => {
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
      ).toBeUndefined();
      expect(playPayloads[2]?.expectedUpdatedAt).toBe("2026-11-30T00:20:01.000000Z");
    });
  });

  it("shows a new-tab Sign in again action when an edge session expires mid-game, blocks cross-account retries, and saves the draft once the original user returns", async () => {
    const sess = makeSudokuSession("88888888-8888-8888-8888-888888888888");
    const otherUser: User = {
      id: "00000000-0000-0000-0000-000000000002",
      email: "other@example.com",
      name: "Other",
      timezone: "UTC",
      createdAt: "2026-11-30T00:00:00Z",
      updatedAt: "2026-11-30T00:00:00Z",
    };
    const overview: OverviewResponse = {
      stats: { currentStreak: 0, bestStreak: 0, solvedToday: 0, totalSolved: 0 },
      inventory: [
        { gameType: "mini_sudoku", difficulty: "easy", total: 1, unsolved: 1, inProgress: 0, solved: 0 },
      ],
      resumePuzzle: null,
    };

    let edgeExpired = true;
    let currentMe: User = TEST_USER;
    const savedPayloads: Record<string, unknown>[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false, forwardAuthEnabled: true });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(currentMe);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === "/api/puzzles/next" && method === "GET") {
        return jsonResponse(sess);
      }
      if (url.pathname === `/api/puzzles/${sess.puzzle.id}/play` && method === "POST") {
        if (edgeExpired) {
          return new Response(null, { status: 302, headers: { Location: "/oauth2/start" } });
        }
        const body = (await req.json()) as Record<string, unknown>;
        savedPayloads.push(body);
        return jsonResponse({
          ...sess,
          progress: {
            ...sess.progress,
            stateData: body.stateData,
            updatedAt: "2026-11-30T00:30:00.000000Z",
          },
        });
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <AuthProvider>
          <AppShell user={TEST_USER} />
        </AuthProvider>
      ),
      host,
    );

    await waitFor(() => {
      expect(host.textContent).toContain("Play Next Puzzle");
    });
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Play Next Puzzle"))!
      .click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
    });

    (host.querySelector('button[aria-label="Row 1 column 2 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();

    await waitFor(() => {
      const reauthLink = host.querySelector(
        'a[href="/api/auth/reauth"]',
      ) as HTMLAnchorElement | null;
      expect(reauthLink?.textContent).toBe("Sign in again");
      expect(reauthLink?.getAttribute("target")).toBe("_blank");
      // Gameplay draft stays intact in the mounted board.
      expect(host.querySelector('button[aria-label="Row 1 column 2 value 2"]')).not.toBeNull();
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
      ).toBeDefined();
    });

    // If a different user signs in via the new tab, Retry must NOT save the draft to their account.
    edgeExpired = false;
    currentMe = otherUser;
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Retry")!
      .click();

    await waitFor(() => {
      expect(host.textContent).toContain("Signed in as a different account");
      expect(savedPayloads).toHaveLength(0);
      expect(host.querySelector('button[aria-label="Row 1 column 2 value 2"]')).not.toBeNull();
      const switchLink = host.querySelector(
        'a[href^="/oauth2/sign_out?rd="]',
      ) as HTMLAnchorElement | null;
      expect(switchLink?.textContent).toBe("Sign in again");
      expect(switchLink?.getAttribute("target")).toBe("_blank");
    });

    // Once the original user signs back in, Retry saves the preserved draft and clears the banner.
    currentMe = TEST_USER;
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Retry")!
      .click();

    await waitFor(() => {
      expect(
        Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Retry"),
      ).toBeUndefined();
      expect(host.textContent).not.toContain("Signed in as a different account");
      expect(host.querySelector('a[href="/api/auth/reauth"]')).toBeNull();
      const saved = savedPayloads[0] as { stateData?: { grid?: (number | null)[][] } };
      expect(saved.stateData?.grid?.[0]?.[1]).toBe(2);
    });
  });

  it("autosaves quietly without Saving or Saved header status while keeping Retry for failed saves", async () => {
    const sess = makeSudokuSession("99999999-9999-9999-9999-999999999999");
    const overview: OverviewResponse = {
      stats: { currentStreak: 0, bestStreak: 0, solvedToday: 0, totalSolved: 0 },
      inventory: [
        { gameType: "mini_sudoku", difficulty: "easy", total: 1, unsolved: 1, inProgress: 0, solved: 0 },
      ],
      resumePuzzle: sess.puzzle,
    };

    let playCount = 0;
    let resolveFirstSave = null as ((res: Response) => void) | null;
    let resolveRetrySave = null as ((res: Response) => void) | null;
    let serverSess = sess;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(TEST_USER);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === `/api/puzzles/${sess.puzzle.id}` && method === "GET") {
        return jsonResponse(serverSess);
      }
      if (url.pathname === `/api/puzzles/${sess.puzzle.id}/play` && method === "POST") {
        const body = (await req.json()) as { stateData?: unknown };
        playCount += 1;
        if (playCount === 1) {
          serverSess = {
            ...serverSess,
            progress: {
              ...serverSess.progress,
              stateData: body.stateData,
              updatedAt: "2026-11-30T00:40:01.000000Z",
            },
          };
          return new Promise<Response>((resolve) => {
            resolveFirstSave = resolve;
          });
        }
        if (playCount === 2) {
          throw new TypeError("offline");
        }
        serverSess = {
          ...serverSess,
          progress: {
            ...serverSess.progress,
            stateData: body.stateData,
            updatedAt: "2026-11-30T00:40:02.000000Z",
          },
        };
        return new Promise<Response>((resolve) => {
          resolveRetrySave = resolve;
        });
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <AuthProvider>
          <AppShell user={TEST_USER} />
        </AuthProvider>
      ),
      host,
    );

    await waitFor(() => {
      expect(host.textContent).toContain("Resume in progress");
    });
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Resume in progress"))!
      .click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
    });

    const headerText = () => host.querySelector("header")?.textContent ?? "";
    const retryButton = () =>
      Array.from(host.querySelectorAll("header button")).find(
        (b) => b.textContent?.trim() === "Retry",
      ) as HTMLButtonElement | undefined;

    // 1. In-flight autosave shows neither Saving nor Saved nor Retry.
    (host.querySelector('button[aria-label="Row 1 column 2 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(resolveFirstSave).not.toBeNull();
    });
    expect(headerText()).not.toContain("Saving");
    expect(headerText()).not.toContain("Saved");
    expect(retryButton()).toBeUndefined();

    // 2. Settled autosave still shows neither Saving nor Saved nor Retry.
    resolveFirstSave!(jsonResponse(serverSess));
    await new Promise((r) => setTimeout(r, 25));
    flush();
    expect(headerText()).not.toContain("Saving");
    expect(headerText()).not.toContain("Saved");
    expect(retryButton()).toBeUndefined();

    // 3. Failed autosave surfaces an enabled Retry button in the header without Saving/Saved text.
    (host.querySelector('button[aria-label="Row 1 column 3 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 3"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(retryButton()).toBeDefined();
      expect(retryButton()?.disabled).toBe(false);
    });
    expect(headerText()).not.toContain("Saving");
    expect(headerText()).not.toContain("Saved");

    // 4. Clicking Retry disables it while in flight and clears it once the retry succeeds.
    retryButton()!.click();
    await waitFor(() => {
      expect(resolveRetrySave).not.toBeNull();
      expect(retryButton()?.disabled).toBe(true);
    });
    expect(headerText()).not.toContain("Saving");
    expect(headerText()).not.toContain("Saved");

    resolveRetrySave!(jsonResponse(serverSess));
    await waitFor(() => {
      expect(retryButton()).toBeUndefined();
      expect(host.querySelector('[role="alert"]')).toBeNull();
    });
    expect(headerText()).not.toContain("Saving");
    expect(headerText()).not.toContain("Saved");
  });

  it("merges and undoes steps in DigitsBoard and tracks duplicate numbers in Make1Board", () => {
    // 1. DigitsBoard: tap tile -> op -> tile, reject invalid division, and one-tap Undo
    const digPuzzle: DigitsPuzzle = { numbers: [2, 3, 5, 7, 11, 25], target: 230 };
    const digChanges: DigitsState[] = [];
    const digHost = document.createElement("div");
    document.body.appendChild(digHost);
    const d1 = render(
      () => (
        <DigitsBoard
          puzzle={digPuzzle}
          state={{ steps: [] }}
          disabled={false}
          onChangeState={(next) => digChanges.push(next)}
        />
      ),
      digHost,
    );
    flush();

    // Invalid division 7 / 2 shows inline alert and does not emit a step
    (digHost.querySelector('button[aria-label="Tile 7"]') as HTMLButtonElement).click();
    flush();
    (digHost.querySelector('button[aria-label="Operator /"]') as HTMLButtonElement).click();
    flush();
    (digHost.querySelector('button[aria-label="Tile 2"]') as HTMLButtonElement).click();
    flush();
    expect(digChanges).toHaveLength(0);
    expect(digHost.textContent).toContain("Division must be exact");

    // Valid subtraction 25 - 2 emits step { left: 5, op: "-", right: 0 }
    (digHost.querySelector('button[aria-label="Tile 25"]') as HTMLButtonElement).click();
    flush();
    (digHost.querySelector('button[aria-label="Operator -"]') as HTMLButtonElement).click();
    flush();
    (digHost.querySelector('button[aria-label="Tile 2"]') as HTMLButtonElement).click();
    flush();
    expect(digChanges).toEqual([{ steps: [{ left: 5, op: "-", right: 0 }] }]);
    d1();
    digHost.remove();

    // Undo pops the last committed step
    const digUndoChanges: DigitsState[] = [];
    const digUndoHost = document.createElement("div");
    document.body.appendChild(digUndoHost);
    const d2 = render(
      () => (
        <DigitsBoard
          puzzle={digPuzzle}
          state={{ steps: [{ left: 5, op: "-", right: 0 }] }}
          disabled={false}
          onChangeState={(next) => digUndoChanges.push(next)}
        />
      ),
      digUndoHost,
    );
    flush();
    expect(digUndoHost.textContent).toContain("25 − 2");
    expect(digUndoHost.textContent).toContain("= 23");
    (digUndoHost.querySelector('button[aria-label="Undo step"]') as HTMLButtonElement).click();
    flush();
    expect(digUndoChanges).toEqual([{ steps: [] }]);
    d2();
    digUndoHost.remove();

    // 1b. DigitsBoard preserves selection across identical server acks and locks merges once target is reached
    const [digAckState, setDigAckState] = createSignal<DigitsState>({
      steps: [{ left: 5, op: "-", right: 0 }],
    });
    const digAckChanges: DigitsState[] = [];
    const digAckHost = document.createElement("div");
    document.body.appendChild(digAckHost);
    const d2b = render(
      () => (
        <DigitsBoard
          puzzle={digPuzzle}
          state={digAckState()}
          disabled={false}
          onChangeState={(next) => digAckChanges.push(next)}
        />
      ),
      digAckHost,
    );
    flush();
    (digAckHost.querySelector('button[aria-label="Tile 23"]') as HTMLButtonElement).click();
    flush();
    (digAckHost.querySelector('button[aria-label="Operator *"]') as HTMLButtonElement).click();
    flush();
    // Simulate identical server ack replacing the state object reference
    setDigAckState({ steps: [{ left: 5, op: "-", right: 0 }] });
    flush();
    expect(
      (digAckHost.querySelector('button[aria-label="Tile 23"]') as HTMLButtonElement).getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
    expect(
      (digAckHost.querySelector('button[aria-label="Operator *"]') as HTMLButtonElement).getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");

    // Once target is reached (before server marks solved), tiles are disabled while Undo stays enabled
    setDigAckState({
      steps: [
        { left: 5, op: "-", right: 0 },
        { left: 3, op: "+", right: 1 },
        { left: 6, op: "*", right: 7 },
      ],
    });
    flush();
    expect((digAckHost.querySelector('button[aria-label="Tile 230"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((digAckHost.querySelector('button[aria-label="Undo step"]') as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(digAckChanges).toHaveLength(0);
    d2b();
    digAckHost.remove();

    // 2. Make1Board: duplicate starting numbers disable one slot at a time and operators append atomic tokens
    const m1Puzzle: Make1Puzzle = { numbers: [2, 2, 4, 9] };
    const m1Changes: Make1State[] = [];
    const m1Host = document.createElement("div");
    document.body.appendChild(m1Host);
    const d3 = render(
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
    expect(num2Buttons).toHaveLength(2);
    expect(num2Buttons[0].disabled).toBe(true);
    expect(num2Buttons[1].disabled).toBe(false);
    expect((m1Host.querySelector('button[aria-label="Number 9"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(m1Host.textContent).toContain("√(9) + 2");
    expect(m1Host.textContent).toContain("2 numbers left");

    // Tap remaining 2 -> appends "2"; tap Backspace -> pops last token
    num2Buttons[1].click();
    flush();
    expect(m1Changes[0]).toEqual({ tokens: ["sqrt", "(", "9", ")", "+", "2", "2"] });
    (m1Host.querySelector('button[aria-label="Backspace"]') as HTMLButtonElement).click();
    flush();
    expect(m1Changes[1]).toEqual({ tokens: ["sqrt", "(", "9", ")", "+"] });

    d3();
    m1Host.remove();
  });

  it("shows Make 1 Check diagnostic without grid toast and treats winning save as authoritative over queued Undo", async () => {
    const digitsId = "77777777-7777-7777-7777-777777777777";
    const make1Id = "88888888-8888-8888-8888-888888888888";
    const overview: OverviewResponse = {
      stats: { currentStreak: 0, bestStreak: 0, solvedToday: 0, totalSolved: 0 },
      inventory: [
        { gameType: "digits", difficulty: "easy", total: 1, unsolved: 1, inProgress: 0, solved: 0 },
        { gameType: "make_1", difficulty: "easy", total: 1, unsolved: 1, inProgress: 0, solved: 0 },
      ],
      resumePuzzle: null,
    };

    const digitsSession: PlaySessionResponse = {
      puzzle: {
        id: digitsId,
        gameType: "digits",
        difficulty: "easy",
        title: "Quick Win",
        authorNote: null,
        tags: ["1-step"],
        status: "active",
        progressStatus: null,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
      puzzleData: { numbers: [2, 4, 5, 8, 12, 20], target: 100 },
      allowedActions: ["save_state", "hint", "reset", "give_up"],
      progress: {
        status: "in_progress",
        hasStarted: false,
        stateData: { steps: [] },
        hintsUsed: 0,
        checksUsed: 0,
        solvedOn: null,
        completedAt: null,
        updatedAt: null,
      },
      solution: null,
      wrongCells: null,
      hintMessage: null,
      previousStateData: null,
    };

    const make1Session: PlaySessionResponse = {
      puzzle: {
        id: make1Id,
        gameType: "make_1",
        difficulty: "easy",
        title: "Even Balance",
        authorNote: null,
        tags: ["4-numbers"],
        status: "active",
        progressStatus: null,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
      puzzleData: { numbers: [4, 6, 8, 10] },
      allowedActions: ["save_state", "check", "hint", "reset", "give_up"],
      progress: {
        status: "in_progress",
        hasStarted: true,
        stateData: { tokens: ["10", "-", "8"] },
        hintsUsed: 0,
        checksUsed: 0,
        solvedOn: null,
        completedAt: null,
        updatedAt: "2026-12-01T00:00:01.000000Z",
      },
      solution: null,
      wrongCells: null,
      hintMessage: null,
      previousStateData: null,
    };

    let resolveWinSave: ((res: Response) => void) | null = null;
    const digitsPlayCalls: Record<string, unknown>[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(TEST_USER);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === "/api/puzzles/next" && method === "GET") {
        if (url.searchParams.get("gameType") === "make_1") {
          return jsonResponse(make1Session);
        }
        return jsonResponse(digitsSession);
      }
      if (url.pathname === `/api/puzzles/${make1Id}/play` && method === "POST") {
        const body = (await req.json()) as { action: string };
        if (body.action === "check") {
          return jsonResponse({
            ...make1Session,
            wrongCells: null,
            hintMessage: "use every number once (missing: 4, 6)",
          });
        }
      }
      if (url.pathname === `/api/puzzles/${digitsId}/play` && method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        digitsPlayCalls.push(body);
        return new Promise<Response>((resolve) => {
          resolveWinSave = resolve;
        });
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <AuthProvider>
          <AppShell user={TEST_USER} />
        </AuthProvider>
      ),
      host,
    );

    // 1. Open Make 1 -> Check -> displays diagnostic hintMessage and NOT "Looks good so far"
    await waitFor(() => {
      expect(host.textContent).toContain("Make 1");
    });
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Make 1"))!
      .click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="Make 1 keypad"]')).not.toBeNull();
    });
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Check")!
      .click();

    await waitFor(() => {
      expect(host.textContent).toContain("use every number once (missing: 4, 6)");
      expect(host.textContent).not.toContain("Looks good so far");
    });

    // 2. Return Home -> open Digits -> tap winning merge 20 * 5 = 100 -> immediately click Undo while save is in flight
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Home"))!
      .click();

    await waitFor(() => {
      expect(host.textContent).toContain("Digits");
    });
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Digits"))!
      .click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="Number tiles"]')).not.toBeNull();
    });

    (host.querySelector('button[aria-label="Tile 20"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Operator *"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Tile 5"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(resolveWinSave).not.toBeNull();
    });

    // Queue an Undo before the winning response resolves
    (host.querySelector('button[aria-label="Undo step"]') as HTMLButtonElement).click();
    flush();

    // Server acknowledges the winning move as terminal solved -> must show Solved and NOT send a second save!
    resolveWinSave!(
      jsonResponse({
        ...digitsSession,
        progress: {
          ...digitsSession.progress,
          status: "solved",
          hasStarted: true,
          stateData: { steps: [{ left: 5, op: "*", right: 2 }] },
          updatedAt: "2026-12-01T00:00:05.000000Z",
        },
        solution: { steps: [{ left: 5, op: "*", right: 2 }] },
      }),
    );

    await waitFor(() => {
      expect(host.textContent).toContain("✓ Solved");
    });
    expect(digitsPlayCalls).toHaveLength(1);
  });

  it("scopes per-puzzle dark theme attributes across Home cards, gameplay transitions, and Home return without mutating light/dark preference", async () => {
    document.documentElement.dataset.theme = "light";
    const sudoku1 = makeSudokuSession("99999999-9999-9999-9999-999999999991");
    const nerdle2 = makeNerdleSession("99999999-9999-9999-9999-999999999992");
    const overview: OverviewResponse = {
      stats: { currentStreak: 2, bestStreak: 4, solvedToday: 1, totalSolved: 10 },
      inventory: GAME_LIST.map((g) => ({
        gameType: g.type,
        difficulty: "easy",
        total: 1,
        unsolved: 1,
        inProgress: 0,
        solved: 0,
      })),
      resumePuzzle: sudoku1.puzzle,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(TEST_USER);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === `/api/puzzles/${sudoku1.puzzle.id}` && method === "GET") {
        return jsonResponse(sudoku1);
      }
      if (url.pathname === `/api/puzzles/${sudoku1.puzzle.id}/play` && method === "POST") {
        return jsonResponse({
          ...sudoku1,
          progress: { ...sudoku1.progress, status: "given_up" },
          allowedActions: [],
          solution: {
            grid: [
              [1, 2, 3, 4],
              [3, 4, 1, 2],
              [2, 1, 4, 3],
              [4, 3, 2, 1],
            ],
          },
        });
      }
      if (url.pathname === "/api/puzzles/next" && method === "GET") {
        expect(url.searchParams.get("gameType")).toBeNull();
        expect(url.searchParams.get("excludeId")).toBe(sudoku1.puzzle.id);
        return jsonResponse(nerdle2);
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <AuthProvider>
          <AppShell user={TEST_USER} />
        </AuthProvider>
      ),
      host,
    );

    await waitFor(() => {
      expect(host.textContent).toContain("Resume in progress");
    });

    // Home renders data-game on every game card and on the server resume banner, with no active gameplay scope.
    expect(host.querySelector("[data-game-play]")).toBeNull();
    const resumeBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Resume in progress"),
    )!;
    expect(resumeBtn.getAttribute("data-game")).toBe("mini_sudoku");
    const cardGames = Array.from(host.querySelectorAll('section[aria-label="Choose a game"] button[data-game]'))
      .map((el) => el.getAttribute("data-game"));
    expect(cardGames).toEqual(GAME_LIST.map((g) => g.type));

    // Resuming mounts data-game-play="mini_sudoku" without overwriting documentElement data-theme.
    resumeBtn.click();
    await waitFor(() => {
      expect(host.querySelector('[data-game-play="mini_sudoku"]')).not.toBeNull();
    });
    expect(document.documentElement.dataset.theme).toBe("light");

    // Revealing and clicking Next Puzzle transitions across games to nerdle and updates data-game-play reactively.
    const revealBtn = () =>
      Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.includes("Reveal") || b.textContent?.includes("Confirm reveal"),
      )!;
    revealBtn().click();
    flush();
    revealBtn().click();

    await waitFor(() => {
      expect(host.textContent).toContain("Next Puzzle");
    });
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Next Puzzle"))!
      .click();

    await waitFor(() => {
      expect(host.querySelector('[data-game-play="nerdle"]')).not.toBeNull();
      expect(host.querySelector('[data-game-play="mini_sudoku"]')).toBeNull();
    });
    expect(document.documentElement.dataset.theme).toBe("light");

    // Returning Home via popstate removes data-game-play cleanly.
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
    // 1. Mini Sudoku (signal-backed reactive state)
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

    const notesToggle = () => sHost.querySelector('button[aria-pressed]') as HTMLButtonElement;
    expect(notesToggle().getAttribute("aria-pressed")).toBe("false");
    // In placement mode, digit buttons omit aria-pressed.
    expect(
      sHost.querySelector('button[aria-label="Enter 2"]')?.getAttribute("aria-pressed"),
    ).toBeNull();

    // Select (0,1), toggle Notes on via keyboard 'p' on focused cell, toggle candidates 3 then 2, ignore held repeat.
    const cell01 = () =>
      sHost.querySelector('button[aria-label^="Row 1 column 2"]') as HTMLButtonElement;
    cell01().click();
    flush();
    expect(document.activeElement).toBe(cell01());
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
    expect(
      sHost.querySelector('button[aria-label="Row 1 column 2 empty, notes 2 3"]'),
    ).not.toBeNull();
    // In Notes mode, digit buttons expose pressed state for active candidates.
    expect(
      sHost.querySelector('button[aria-label="Enter 2"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      sHost.querySelector('button[aria-label="Enter 4"]')?.getAttribute("aria-pressed"),
    ).toBe("false");

    // Shortcuts must NOT fire when focus is outside the board/keypad (WCAG 2.1.4).
    const outsideBtn = document.createElement("button");
    document.body.appendChild(outsideBtn);
    const emitsBeforeOutside = sudokuEmitCount;
    outsideBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true }));
    outsideBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
    flush();
    expect(sudokuEmitCount).toBe(emitsBeforeOutside);
    expect(notesToggle().getAttribute("aria-pressed")).toBe("true");
    outsideBtn.remove();

    // Add note on (0,2), then toggle off '2' on (0,1) via keypad click.
    (sHost.querySelector('button[aria-label="Row 1 column 3 empty"]') as HTMLButtonElement).click();
    flush();
    (sHost.querySelector('button[aria-label="Enter 4"]') as HTMLButtonElement).click();
    flush();
    expect(sudokuState().notes).toEqual({ "0,1": [2, 3], "0,2": [4] });

    (
      sHost.querySelector('button[aria-label="Row 1 column 2 empty, notes 2 3"]') as HTMLButtonElement
    ).click();
    flush();
    (sHost.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    flush();
    expect(sudokuState().notes).toEqual({ "0,1": [3], "0,2": [4] });

    // Typing inside an input element inside the board container must not mutate the board.
    const input = document.createElement("input");
    sHost.firstElementChild!.appendChild(input);
    const emitsBeforeInput = sudokuEmitCount;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true }));
    flush();
    expect(sudokuEmitCount).toBe(emitsBeforeInput);
    input.remove();

    // Turn Notes off and place final digit 2 on (0,1) -> clears (0,1) notes, keeps (0,2) notes.
    notesToggle().click();
    flush();
    expect(notesToggle().getAttribute("aria-pressed")).toBe("false");
    expect(
      sHost.querySelector('button[aria-label="Enter 2"]')?.getAttribute("aria-pressed"),
    ).toBeNull();
    (sHost.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    flush();
    expect(sudokuState().grid[0][1]).toBe(2);
    expect(sudokuState().notes).toEqual({ "0,2": [4] });

    // Turning Notes back on and tapping a digit on a filled cell is a no-op (no accidental erase).
    notesToggle().click();
    flush();
    const emitsOnFilled = sudokuEmitCount;
    (sHost.querySelector('button[aria-label="Enter 4"]') as HTMLButtonElement).click();
    flush();
    expect(sudokuEmitCount).toBe(emitsOnFilled);
    expect(sudokuState().grid[0][1]).toBe(2);

    // Backspace on (0,2) clears notes and omits `notes` when empty; second Backspace is a no-op.
    const cell02 = sHost.querySelector(
      'button[aria-label="Row 1 column 3 empty, notes 4"]',
    ) as HTMLButtonElement;
    cell02.click();
    flush();
    cell02.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    flush();
    expect(sudokuState().notes).toBeUndefined();
    expect(sHost.querySelector('button[aria-label="Row 1 column 3 empty"]')).not.toBeNull();
    const emitsAfterClear = sudokuEmitCount;
    cell02.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    flush();
    expect(sudokuEmitCount).toBe(emitsAfterClear);

    // Unmount cleans up the board keydown listener.
    const boardScope = sHost.firstElementChild!;
    d1();
    const emitsAfterUnmount = sudokuEmitCount;
    boardScope.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true }));
    flush();
    expect(sudokuEmitCount).toBe(emitsAfterUnmount);
    sHost.remove();

    // 2. KenKen: notes work on editable cells, ignore fixed '=' cages, and clear on final placement.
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
    let kkEmits = 0;
    const kHost = document.createElement("div");
    document.body.appendChild(kHost);
    const d2 = render(
      () => (
        <KenKenBoard
          puzzle={kkPuzzle}
          state={kkState()}
          wrongCells={new Set()}
          disabled={false}
          onChangeState={(next) => {
            kkEmits += 1;
            setKkState(next);
          }}
        />
      ),
      kHost,
    );
    flush();

    (kHost.querySelector('button[aria-pressed]') as HTMLButtonElement).click();
    flush();
    (kHost.querySelector('button[aria-label^="Row 1 column 3"]') as HTMLButtonElement).click();
    flush();
    (kHost.querySelector('button[aria-label="Enter 1"]') as HTMLButtonElement).click();
    flush();
    expect(kkEmits).toBe(0);

    (kHost.querySelector('button[aria-label^="Row 1 column 1"]') as HTMLButtonElement).click();
    flush();
    (kHost.querySelector('button[aria-label="Enter 1"]') as HTMLButtonElement).click();
    flush();
    (kHost.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    flush();
    expect(kkState().notes).toEqual({ "0,0": [1, 2] });
    expect(
      kHost.querySelector('button[aria-label^="Row 1 column 1"]')?.getAttribute("aria-label"),
    ).toContain("notes 1 2");

    (kHost.querySelector('button[aria-pressed]') as HTMLButtonElement).click();
    flush();
    (kHost.querySelector('button[aria-label="Enter 1"]') as HTMLButtonElement).click();
    flush();
    expect(kkState().grid[0][0]).toBe(1);
    expect(kkState().notes).toBeUndefined();
    d2();
    kHost.remove();

    // 3. No-Touch 1-9: notes allow repeated / already-used digits without moving placed values.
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

    (nHost.querySelector('button[aria-pressed]') as HTMLButtonElement).click();
    flush();
    // Add already-placed digit 5 as a candidate on Node 2 and Node 4 without relocating Node 3's 5.
    (nHost.querySelector('button[aria-label^="Node 2"]') as HTMLButtonElement).click();
    flush();
    (nHost.querySelector('button[aria-label="Enter 5"]') as HTMLButtonElement).click();
    flush();
    (nHost.querySelector('button[aria-label="Enter 9"]') as HTMLButtonElement).click();
    flush();
    (nHost.querySelector('button[aria-label^="Node 4"]') as HTMLButtonElement).click();
    flush();
    (nHost.querySelector('button[aria-label="Enter 5"]') as HTMLButtonElement).click();
    flush();
    expect(ntState().values[2]).toBe(5);
    expect(ntState().notes).toEqual({ "1": [5, 9], "3": [5] });

    // Placing final digit 5 on Node 2 relocates 5 from Node 3, clears Node 2's notes, keeps Node 4's notes.
    (nHost.querySelector('button[aria-pressed]') as HTMLButtonElement).click();
    flush();
    (nHost.querySelector('button[aria-label^="Node 2"]') as HTMLButtonElement).click();
    flush();
    (nHost.querySelector('button[aria-label="Enter 5"]') as HTMLButtonElement).click();
    flush();
    expect(ntState().values[1]).toBe(5);
    expect(ntState().values[2]).toBeNull();
    expect(ntState().notes).toEqual({ "3": [5] });
    d3();
    nHost.remove();
  });

  it("preserves optimistic candidate notes across delayed saves and restores them via Reset Undo", async () => {
    const sess = makeSudokuSession("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    const overview: OverviewResponse = {
      stats: { currentStreak: 1, bestStreak: 1, solvedToday: 0, totalSolved: 1 },
      inventory: [
        { gameType: "mini_sudoku", difficulty: "easy", total: 1, unsolved: 1, inProgress: 1, solved: 0 },
      ],
      resumePuzzle: sess.puzzle,
    };

    let serverSess = sess;
    let resolveFirstSave = null as ((res: Response) => void) | null;
    let conflictNextNoteSave = false;
    const playPayloads: Record<string, unknown>[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();

      if (url.pathname === "/api/app") {
        return jsonResponse({ registrationOpen: false, cloudflareAccessEnabled: false });
      }
      if (url.pathname === "/api/auth/me") {
        return jsonResponse(TEST_USER);
      }
      if (url.pathname === "/api/overview") {
        return jsonResponse(overview);
      }
      if (url.pathname === `/api/puzzles/${sess.puzzle.id}` && method === "GET") {
        return jsonResponse(serverSess);
      }
      if (url.pathname === `/api/puzzles/${sess.puzzle.id}/play` && method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        playPayloads.push(body);
        if (body.action === "save_state") {
          if (conflictNextNoteSave) {
            conflictNextNoteSave = false;
            return jsonResponse({ error: "concurrent edit" }, 409);
          }
          const nextSess: PlaySessionResponse = {
            ...serverSess,
            progress: {
              ...serverSess.progress,
              stateData: body.stateData,
              updatedAt: `2026-11-30T01:00:0${playPayloads.length}.000000Z`,
            },
          };
          serverSess = nextSess;
          if (playPayloads.length === 1) {
            return new Promise<Response>((resolve) => {
              resolveFirstSave = resolve;
            });
          }
          return jsonResponse(nextSess);
        }
        if (body.action === "check") {
          return jsonResponse({
            ...serverSess,
            wrongCells: ["1,0"],
          });
        }
        if (body.action === "reset") {
          const prev = serverSess.progress.stateData;
          serverSess = {
            ...serverSess,
            progress: {
              ...serverSess.progress,
              stateData: { grid: (sess.puzzleData as MiniSudokuPuzzle).givens },
              updatedAt: "2026-11-30T01:00:09.000000Z",
            },
            previousStateData: prev,
          };
          return jsonResponse(serverSess);
        }
      }
      return jsonResponse({ error: `unhandled ${method} ${url.pathname}` }, 404);
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    dispose = render(
      () => (
        <AuthProvider>
          <AppShell user={TEST_USER} />
        </AuthProvider>
      ),
      host,
    );

    await waitFor(() => {
      expect(host.textContent).toContain("Resume in progress");
    });
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Resume in progress"))!
      .click();

    await waitFor(() => {
      expect(host.querySelector('[aria-label="4 by 4 Mini Sudoku board"]')).not.toBeNull();
    });

    // Enable Notes, tap 2 (in flight), then tap 3 while Save A is still pending.
    (host.querySelector('button[aria-pressed]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Row 1 column 2 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(resolveFirstSave).not.toBeNull();
    });
    (host.querySelector('button[aria-label="Enter 3"]') as HTMLButtonElement).click();
    flush();

    // Resolving Save A ([2]) must NOT remove optimistic candidate 3; Save B flushes [2, 3].
    const saveAState = (playPayloads[0] as { stateData: unknown }).stateData;
    resolveFirstSave!(
      jsonResponse({
        ...sess,
        progress: {
          ...sess.progress,
          stateData: saveAState,
          updatedAt: "2026-11-30T01:00:01.000000Z",
        },
      }),
    );

    await waitFor(() => {
      expect(playPayloads.length).toBe(2);
      expect(
        host.querySelector('button[aria-label="Row 1 column 2 empty, notes 2 3"]'),
      ).not.toBeNull();
      expect((playPayloads[1] as { stateData: { notes: Record<string, number[]> } }).stateData.notes).toEqual({
        "0,1": [2, 3],
      });
    });

    // Check marks (1,0) wrong; jotting a note on (0,2) preserves that Check highlight,
    // while a 409 conflict refresh clears stale Check highlights.
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Check")!
      .click();
    await waitFor(() => {
      expect(
        host
          .querySelector('button[aria-label="Row 2 column 1 empty"]')
          ?.className.includes("bg-error/20"),
      ).toBe(true);
    });
    (host.querySelector('button[aria-label="Row 1 column 3 empty"]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 4"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(
        host.querySelector('button[aria-label="Row 1 column 3 empty, notes 4"]'),
      ).not.toBeNull();
    });
    expect(
      host
        .querySelector('button[aria-label="Row 2 column 1 empty"]')
        ?.className.includes("bg-error/20"),
    ).toBe(true);

    // If another tab modified the board and a note-only save hits 409, conflict refresh clears wrongCells.
    conflictNextNoteSave = true;
    (host.querySelector('button[aria-label="Enter 2"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(
        host
          .querySelector('button[aria-label="Row 2 column 1 empty"]')
          ?.className.includes("bg-error/20"),
      ).toBe(false);
    });

    // Turning Notes off and placing a final digit also clears a Check highlight.
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Check")!
      .click();
    await waitFor(() => {
      expect(
        host
          .querySelector('button[aria-label="Row 2 column 1 empty"]')
          ?.className.includes("bg-error/20"),
      ).toBe(true);
    });
    (host.querySelector('button[aria-pressed]') as HTMLButtonElement).click();
    flush();
    (host.querySelector('button[aria-label="Enter 3"]') as HTMLButtonElement).click();
    await waitFor(() => {
      expect(host.querySelector('button[aria-label="Row 1 column 3 value 3"]')).not.toBeNull();
      expect(
        host
          .querySelector('button[aria-label="Row 2 column 1 empty"]')
          ?.className.includes("bg-error/20"),
      ).toBe(false);
    });

    // Reset clears notes and shows UndoToast; clicking Undo restores [2, 3] with exact token.
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Reset")!
      .click();
    await waitFor(() => {
      expect(host.querySelector('button[aria-label="Row 1 column 2 empty"]')).not.toBeNull();
      expect(host.textContent).toContain("Board reset");
    });

    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.trim() === "Undo")!
      .click();
    await waitFor(() => {
      expect(
        host.querySelector('button[aria-label="Row 1 column 2 empty, notes 2 3"]'),
      ).not.toBeNull();
      const undoPayload = playPayloads[playPayloads.length - 1] as {
        action: string;
        expectedUpdatedAt: string;
        stateData: { notes: Record<string, number[]> };
      };
      expect(undoPayload.action).toBe("save_state");
      expect(undoPayload.expectedUpdatedAt).toBe("2026-11-30T01:00:09.000000Z");
      expect(undoPayload.stateData.notes).toEqual({ "0,1": [2, 3] });
    });
  });
});
