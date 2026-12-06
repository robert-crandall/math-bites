# AGENTS.md

Guidance for AI coding agents working in `robert-crandall/math-bites`.

## Overview

`math-bites` is a pure TypeScript static math puzzle PWA hosted on GitHub Pages, with checked-in per-game puzzle JSON files and a shared TypeScript verification/gameplay engine.

- **Stack**: Solid `2.0` (`solid-js@2.0.0-rc.*`, `@solidjs/web`, `@solidjs/vite-plugin`), Tailwind CSS `4` (`@tailwindcss/vite`) + DaisyUI `5`, Vite `8`, Vitest `5`, TypeScript `6`, Bun `1.3.x`.
- **Shared puzzle engine (`src/puzzles/`)**: Pure TypeScript verifiers, uniqueness solvers, canonical fingerprint serialization, exact `BigInt` rational arithmetic (`expr.ts`), and gameplay reducers for all 8 games (`nerdle`, `crossmath`, `no_touch`, `equation_search`, `kenken`, `mini_sudoku`, `digits`, `make_1`). Used by both the browser app and `scripts/validate-puzzles.ts`.
- **Puzzle corpus (`puzzles/*.json`)**: 8 per-game JSON arrays (`nerdle.json`, `crossmath.json`, `no_touch.json`, `equation_search.json`, `kenken.json`, `mini_sudoku.json`, `digits.json`, `make_1.json`). Entries omit `id` and `gameType`; `scripts/puzzle-corpus.ts` computes deterministic SHA-256 fingerprint IDs at build/validation time.
- **Lazy loading (`scripts/vite-puzzle-plugin.ts` + `src/lib/catalog.ts`)**: `virtual:puzzle-index` exposes a compact eager index (`id`, `gameType`, `difficulty`, `title`) while `virtual:puzzles/<gameType>` emits one lazy dynamic-import chunk per game.
- **Persistence (`src/lib/storage.ts`)**: One `localStorage` key per puzzle fingerprint (`mathBites.v1.p.<fingerprint>`), safe schema validation on read, DST-safe calendar-day streak calculation, cross-tab `storage` event sync, revision-guarded reset undo, and memory-only fallback if browser storage is unavailable.

## Solid 2.0 Rules (Do Not Write Solid 1.x or React)

Read `node_modules/solid-js/CHEATSHEET.md` whenever touching `src/components/`. Solid 2.0 differs from Solid 1.x and React in ways that compiler and runtime diagnostics enforce:

1. **Imports & JSX**:
   - `tsconfig.json` keeps `"jsx": "preserve"` and `"jsxImportSource": "@solidjs/web"`.
   - Import `render` and `type JSX` from `"@solidjs/web"`.
   - Import `createSignal`, `createMemo`, `createEffect`, `createContext`, `useContext`, `Show`, `For`, `Switch`, `Match`, `onSettled`, `flush`, etc. from `"solid-js"`. Subpaths `"solid-js/web"` and `"solid-js/store"` do not exist in Solid 2.0.
2. **Effects & Lifecycle**:
   - `createEffect` always takes **two** arguments: `createEffect(() => compute(), (value) => apply(value))`. Never read reactive signals inside the effect callback (`[STRICT_READ_UNTRACKED]`). Prefer derived functions or `createMemo` over syncing signals in an effect.
   - Use `onSettled(() => { ...; return () => cleanup(); })` for DOM mount and cleanup (`onMount` and `onCleanup` are removed).
3. **Context, Props, and HTML Attributes**:
   - Render context directly as `<ToastContext value={store}>` (no `.Provider`).
   - Never destructure `props` in component parameters (`function Card(props: Props)` -> `props.title`). Pass values, not signal accessors.
   - Conditional classes use `class={["base", { active: isSelected() }]}` (`classList` is removed).
   - Use standard lowercase HTML attribute names (`for`, `class`, `minlength`, `maxlength`, `autocomplete`).
4. **Testing Reactivity**:
   - Signal writes flush on a microtask. In synchronous Vitest assertions, call `flush()` from `"solid-js"` after dispatching events or updating signals before inspecting the DOM.

## UI, Theme & Subpath Hosting Rules

- **One job per view**: Keep primary screens calm and scannable; put secondary rules/details in `<details>` disclosures.
- **DaisyUI 5 + semantic tokens**: Configure themes and per-game dark palettes in `src/themes.css` (`themes: false` so stock themes do not shadow custom tokens) and keep recipes minimal in `src/app.css`. Never hardcode hex palettes or `dark:` patches inside components.
- **Zero-FOUC theme switching**: `public/theme.js` owns `window.appTheme` (`system`, `light`, `dark`) and loads blocking in `<head>` via `%BASE_URL%theme.js`.
- **GitHub Pages subpath compatibility**: `vite.config.ts` sets `base: process.env.VITE_BASE ?? "/"`. Keep `index.html` asset URLs using `%BASE_URL%`, `public/manifest.webmanifest` using relative `./` URLs (without a root `"id"`), and runtime public asset paths using `${import.meta.env.BASE_URL}`.

## Authoring & Validating Puzzles

- Append new puzzles to `puzzles/<game_type>.json` as `{ difficulty, title?, authorNote?, tags?, puzzleData, solutionData }`. Do not add an `id` or `gameType` field.
- Always run `bun run validate puzzles/<game_type>.json` (or `bun run validate --json ...`) after editing puzzle files; every puzzle must pass mathematical verification, uniqueness solving (for `mini_sudoku`, `kenken`, `crossmath`, and `no_touch`), and corpus-wide duplicate-fingerprint checks.
- Note: `scripts/vite-puzzle-plugin.ts`, `scripts/puzzle-corpus.ts`, and `src/puzzles/*.ts` use explicit `.ts` extensions on relative imports so Vite 8's native config loader runs without warnings.

## Commands

- `bun install --frozen-lockfile` - install dependencies.
- `bun run dev` (`make dev`) - start Vite dev server on `:5173`.
- `bun run check` (`make check`) - TypeScript typecheck (`tsc --noEmit`).
- `bun run test` (`make test`) - Vitest suite (`src/` and `scripts/`).
- `bun run validate` (`make validate`) - validate all puzzles in `puzzles/` (`--staged` for git index blobs, `--json` for structured output, or pass specific file paths).
- `bun run build` (`make build`) - build static PWA into `build/`.
- `bun run setup-hooks` (`make hooks`) - enable `.githooks/pre-commit` (refuses to overwrite an existing custom `core.hooksPath`).
- `make icons ICON=path/to/icon.png` - regenerate `public/icon-192.png` and `public/icon-512.png`.
