<img src="public/icon-192.png" width="64" height="64" alt="">

# Math Bites

Math Bites is a phone-first math puzzle PWA built as a quick replacement for mindless scrolling.

It runs as a pure TypeScript static web app (Solid `2.0` + Tailwind `4` + DaisyUI `5` + Vite `8`) with progress and streaks saved in browser `localStorage`, deployed directly to **GitHub Pages**. There is no backend server, database, or login.

## The Games

There are 8 solo puzzle games plus 2-player Pass & Play games (Math Tic-Tac-Toe, Sum Sliders, Math Connect Four, Math Bump, and Make 15) right now. Puzzles live as checked-in per-game JSON files under [`puzzles/`](puzzles/) (**208 curated puzzles**, 26 per game across easy, medium, and hard) and are designed to scale to thousands per game via per-game lazy-loaded Vite chunks.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/home.png" width="220" alt="Math Bites home screen"><br>
      <sub><b>Quick Play Home</b></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/nerdle.png" width="220" alt="Nerdle game board"><br>
      <sub><b>Nerdle</b></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/crossmath.png" width="220" alt="Crossmath game board"><br>
      <sub><b>Crossmath</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/screenshots/no-touch.png" width="220" alt="No-Touch 1-9 game board"><br>
      <sub><b>No-Touch 1-9</b></sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/equation-search.png" width="220" alt="Equation Search game board"><br>
      <sub><b>Equation Search</b></sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/kenken.png" width="220" alt="KenKen game board"><br>
      <sub><b>KenKen</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/screenshots/mini-sudoku.png" width="220" alt="Mini Sudoku game board"><br>
      <sub><b>Mini Sudoku</b></sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/digits.png" width="220" alt="Digits game board"><br>
      <sub><b>Digits</b></sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/make-1.png" width="220" alt="Make 1 game board"><br>
      <sub><b>Make 1</b></sub>
    </td>
  </tr>
</table>

- **Nerdle** - Guess a hidden 6-8 character ASCII math equation with two-pass green/yellow/gray feedback.
- **Crossmath** - Intersecting horizontal and vertical equations filled from a numeric tile bank (standard precedence: `*` and `/` before `+` and `-`).
- **No-Touch 1-9** - Place digits `1-9` into a connected 9-node graph so no edge-connected nodes differ by 1 (with pencil notes).
- **Equation Search** - Find hidden valid equations in 8 directions (drag or two-tap start -> end) matching the target results.
- **KenKen (Calcudoku)** - `N×N` Latin square (`1..N` once per row and column) with outlined `+`, `-`, `×`, `÷`, and fixed cages (with pencil notes).
- **Mini Sudoku** - Quick 4×4 (`2×2` boxes) and 6×6 (`2×3` boxes) rounds (with pencil notes).
- **Digits** - NYTimes-style number combiner: merge any subset of 6 numbers step by step with `+`, `-`, `*`, and `/` (positive whole numbers, exact division only) to hit the target, with one-tap step undo.
- **Make 1** - Family game: build an expression using every starting number (`1-10`, 4 numbers on easy/medium and 5 on hard) once to equal `1` using `+`, `-`, `*`, `/`, `( )`, integer exponents (`^`), exact rational square roots (`√`), and factorials (`!`).
- **Math Tic-Tac-Toe (2-Player Pass & Play)** - Classic 3×3 board representing squares `1-9`: players combine all 4 random numbers (`1-10`) to claim an open square, pick from three 1-tap presets on New Game (**Junior**: `+ − × ÷ ( )` with guaranteed match, **Classic**: all Make 1 ops with guaranteed match, or **Wild**: all Make 1 ops without guaranteed matches), and use **Pass Turn** to hand the same numbers to the opponent (re-rolling only if both players pass in a row), with automatic local persistence.
- **Sum Sliders (2-Player Pass & Play)** - Kid-friendly slider game with a grid of target sums or products and two pins on a shared number track: pick a pin and slide it to a new number to claim `Pin A + Pin B` (or `Pin A × Pin B` in Multiply, including doubles), with three 1-tap presets (**Junior**: 3×3 sums on `1-5`, 3 in a row; **Classic**: 4×4 sums on `1-9`, 4 in a row; **Multiply**: 4×4 products on `1-6`, 4 in a row), Undo across turns and New Game, and automatic local persistence.
- **Math Connect Four (2-Player Pass & Play)** - Classic 7-column Connect Four (`1-7`) for younger kids: combine 3 random numbers (`1-6`) to pick which column your disc drops into, with three 1-tap presets (**Junior**: any 2 of 3 tiles with `+` or `−`, guaranteed match; **Classic**: all 3 tiles with `+` or `−`, guaranteed match; **Wild**: all 3 tiles with `+ − × ÷ ( )`, pure random deals), shared-hand **Pass Turn** with double-pass re-roll, Undo across turns, passes, and New Game, and automatic local persistence.
- **Math Bump (2-Player Pass & Play)** - Dice-based bumping and locking game for younger kids: combine 2 rolled dice (`1-6`) to tap a matching square on the board to place a token, bump an opponent's single token back to their supply, or stack a second token on your own square to lock it, with three 1-tap presets (**Junior**: `+` only on `2-12`, 6 tokens, guaranteed match; **Classic**: `+` or `−` on `1-12`, 8 tokens, guaranteed match; **Wild**: `+ − × ÷` on `1-12`, 8 tokens, pure random rolls), shared-hand **Pass Turn** with double-pass re-roll, Undo across turns, passes, and New Game, and automatic local persistence.
- **Make 15 (2-Player Pass & Play)** - Number Scrabble drafting game for younger kids: take turns picking one available card from the shared pool into your hand; the first player holding any 3 cards summing to 15 wins (**Make 15**, cards `1-9`) or any 4 cards summing to 34 (**Make 34**, cards `1-16`), with an optional end-of-round 3×3 / 4×4 Magic Square reveal, Undo across turns and New Game, and automatic local persistence.

## Adding & Validating Puzzles (LLM Workflow)

Puzzles are checked into `puzzles/<game_type>.json` without manual IDs. Each entry has `{ difficulty, title?, authorNote?, tags?, puzzleData, solutionData }`.

At build time and during validation, deterministic 16-character SHA-256 IDs are derived from each puzzle's canonical math content so reordering entries or editing titles/tags preserves `localStorage` progress (editing a puzzle's math content gives it a new ID and resets saved progress for that puzzle).

The same TypeScript verifiers and uniqueness solvers in `src/puzzles/` power both gameplay in the browser and the validator CLI:

```bash
# Validate the entire corpus (schema, math, uniqueness solvers, duplicate fingerprints)
bun run validate

# Validate a single game file (still checks duplicate fingerprints across the corpus)
bun run validate puzzles/kenken.json

# Structured JSON output for agent / LLM iteration loops
bun run validate --json puzzles/kenken.json

# Enable the opt-in git pre-commit hook (validates staged git index blobs before commit)
bun run setup-hooks
```

GitHub Actions runs `bun run check`, `bun run test`, `bun run validate --all`, and `bun run build` on every PR and push to `main`, and deploys `build/` to GitHub Pages on `main` (set **Settings -> Pages -> Source** to **GitHub Actions** once on the repository).

## Local Development

Prerequisites: Bun `1.3+` (and Python `3` stdlib if regenerating PWA icons).

```bash
bun install --frozen-lockfile
bun run dev
```

Useful commands:

- `bun run check` (`make check`) - TypeScript typecheck (`tsc --noEmit`).
- `bun run test` (`make test`) - Vitest unit, engine, storage, validator, and UI tests.
- `bun run validate` (`make validate`) - validate all checked-in puzzles under `puzzles/`.
- `bun run build` (`make build`) - build the static bundle into `build/` (set `VITE_BASE=/math-bites/` for subpath deploys).
- `bun run setup-hooks` (`make hooks`) - configure `core.hooksPath=.githooks` for pre-commit validation.
- `make icons ICON=path/to/icon.png` - regenerate `public/icon-192.png` and `public/icon-512.png` from a square PNG (`>= 512x512`).

## Notes on Static Hosting

- Progress and streaks are stored locally in browser `localStorage` per origin (one key per puzzle fingerprint) and do not sync across devices.
- Puzzle solutions ship in the per-game static JS chunks so the browser can verify moves and give hints locally.
- The app ships a static `manifest.webmanifest` and PNG icons for home-screen installability without a service worker.
