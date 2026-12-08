import { createMemo, For, Show } from "solid-js";
import type { Difficulty, GameType, OverviewResponse } from "../lib/games";
import { GAME_LIST, gameMeta } from "../lib/games";

const DIFFICULTY_OPTIONS: { value: Difficulty | null; label: string }[] = [
  { value: null, label: "Any" },
  { value: "easy", label: "Easy" },
  { value: "medium", label: "Medium" },
  { value: "hard", label: "Hard" },
];

export function QuickPlayHome(props: {
  overview: OverviewResponse;
  error: string | null;
  difficulty: Difficulty | null;
  launching: boolean;
  hasResumableTicTacToe: boolean;
  hasResumableSumSliders: boolean;
  hasResumableConnectFour: boolean;
  hasResumableMathBump: boolean;
  hasResumableMake15: boolean;
  onSelectDifficulty: (diff: Difficulty | null) => void;
  onPlayNext: (gameType?: GameType) => void;
  onPlayTicTacToe: () => void;
  onPlaySumSliders: () => void;
  onPlayConnectFour: () => void;
  onPlayMathBump: () => void;
  onPlayMake15: () => void;
  onResume: (puzzleId: string) => void;
  onReload: () => void;
}) {
  const unsolvedFor = (gameType?: GameType) => {
    const diff = props.difficulty;
    return props.overview.inventory
      .filter((b) => (!gameType || b.gameType === gameType) && (!diff || b.difficulty === diff))
      .reduce((acc, b) => acc + b.unsolved + b.inProgress, 0);
  };

  const totalUnsolved = createMemo(() => unsolvedFor(undefined));

  return (
    <div class="flex flex-col gap-5">
      <Show when={props.error}>
        {(msg) => (
          <div
            class="alert alert-error alert-soft text-sm flex items-center justify-between gap-3"
            role="alert"
          >
            <span>{msg()}</span>
            <button type="button" class="btn btn-xs btn-outline shrink-0" onClick={() => props.onReload()}>
              Reload app
            </button>
          </div>
        )}
      </Show>

      <Show when={props.overview.resumePuzzle}>
        {(resume) => (
          <button
            type="button"
            disabled={props.launching}
            data-game={resume().gameType}
            class="w-full text-left rounded-2xl bg-primary/10 border border-primary/35 px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-primary/15 transition-colors touch-manipulation"
            onClick={() => props.onResume(resume().id)}
          >
            <div class="min-w-0">
              <div class="text-xs font-semibold uppercase tracking-wider text-primary">
                Resume in progress
              </div>
              <div class="font-bold text-base truncate">
                {gameMeta(resume().gameType).label}
                <Show when={resume().title}>{(t) => <> · {t()}</>}</Show>
              </div>
            </div>
            <span class="badge badge-primary badge-sm capitalize shrink-0">
              {resume().difficulty}
            </span>
          </button>
        )}
      </Show>

      <section class="card card-border bg-base-100 shadow-xs">
        <div class="card-body p-4 sm:p-5 gap-3">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h1 class="text-xl font-bold tracking-tight">Quick Math Break</h1>
            <div
              class="text-xs text-muted font-medium flex items-center gap-2 shrink-0"
              aria-label="Your puzzle stats"
            >
              <span>
                <strong class="text-base-content">{props.overview.stats.currentStreak}d</strong> streak
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong class="text-base-content">{props.overview.stats.solvedToday}</strong> today
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong class="text-base-content">{props.overview.stats.totalSolved}</strong> solved
              </span>
            </div>
          </div>

          <div
            class="grid grid-cols-4 gap-1.5 bg-base-200 p-1 rounded-xl"
            role="radiogroup"
            aria-label="Difficulty filter"
          >
            <For each={DIFFICULTY_OPTIONS}>
              {(opt) => {
                const active = () => props.difficulty === opt.value;
                return (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={active() ? "true" : "false"}
                    class={[
                      "btn btn-sm border-0 min-h-9 touch-manipulation",
                      active()
                        ? "bg-base-100 text-base-content shadow-xs font-semibold"
                        : "bg-transparent text-muted hover:text-base-content",
                    ]}
                    onClick={() => props.onSelectDifficulty(opt.value)}
                  >
                    {opt.label}
                  </button>
                );
              }}
            </For>
          </div>

          <button
            type="button"
            disabled={props.launching || totalUnsolved() === 0}
            class="btn btn-primary btn-lg w-full font-bold text-base touch-manipulation"
            onClick={() => props.onPlayNext()}
          >
            <Show
              when={!props.launching}
              fallback={<span class="loading loading-spinner loading-sm" />}
            >
              {totalUnsolved() > 0
                ? `Play Next Puzzle (${totalUnsolved()} ready)`
                : "No open puzzles for this filter"}
            </Show>
          </button>
        </div>
      </section>

      <section class="flex flex-col gap-2.5" aria-label="Choose a game">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-muted px-0.5">
          Games
        </h2>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <For each={GAME_LIST}>
            {(game) => {
              const count = () => unsolvedFor(game.type);
              return (
                <button
                  type="button"
                  disabled={props.launching || count() === 0}
                  data-game={game.type}
                  class={[
                    "card card-border bg-base-100 text-left p-3.5 flex flex-col justify-between gap-3 transition-colors touch-manipulation",
                    count() > 0
                      ? "cursor-pointer hover:border-primary/50 hover:bg-base-100/80"
                      : "opacity-55 cursor-not-allowed",
                  ]}
                  onClick={() => props.onPlayNext(game.type)}
                >
                  <div class="flex items-start justify-between gap-2">
                    <span
                      class="inline-flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary font-mono font-extrabold text-base shrink-0"
                      aria-hidden="true"
                    >
                      {game.glyph}
                    </span>
                    <span
                      class={[
                        "badge badge-sm font-semibold",
                        count() > 0 ? "badge-soft badge-primary" : "badge-ghost",
                      ]}
                    >
                      {count()} left
                    </span>
                  </div>
                  <div class="flex flex-col gap-0.5">
                    <span class="font-bold text-sm leading-snug">{game.label}</span>
                    <span class="text-xs text-muted leading-snug">{game.tagline}</span>
                  </div>
                </button>
              );
            }}
          </For>
        </div>
      </section>

      <section class="flex flex-col gap-2.5" aria-label="Pass and play">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-muted px-0.5">
          Pass &amp; Play
        </h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={props.launching}
            data-game="tic_tac_toe"
            class="card card-border bg-base-100 text-left p-3.5 flex flex-col justify-between gap-3 transition-colors touch-manipulation cursor-pointer hover:border-primary/50 hover:bg-base-100/80"
            onClick={() => props.onPlayTicTacToe()}
          >
            <div class="flex items-start justify-between gap-2">
              <span
                class="inline-flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary font-mono font-extrabold text-base shrink-0"
                aria-hidden="true"
              >
                #
              </span>
              <span
                class={[
                  "badge badge-sm font-semibold",
                  props.hasResumableTicTacToe ? "badge-soft badge-primary" : "badge-ghost",
                ]}
              >
                {props.hasResumableTicTacToe ? "Resume" : "2 Players"}
              </span>
            </div>
            <div class="flex flex-col gap-0.5">
              <span class="font-bold text-sm leading-snug">Math Tic-Tac-Toe</span>
              <span class="text-xs text-muted leading-snug">
                Make 1–9 with 4 numbers to claim a square
              </span>
            </div>
          </button>

          <button
            type="button"
            disabled={props.launching}
            data-game="sum_sliders"
            class="card card-border bg-base-100 text-left p-3.5 flex flex-col justify-between gap-3 transition-colors touch-manipulation cursor-pointer hover:border-primary/50 hover:bg-base-100/80"
            onClick={() => props.onPlaySumSliders()}
          >
            <div class="flex items-start justify-between gap-2">
              <span
                class="inline-flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary font-mono font-extrabold text-base shrink-0"
                aria-hidden="true"
              >
                ⇄
              </span>
              <span
                class={[
                  "badge badge-sm font-semibold",
                  props.hasResumableSumSliders ? "badge-soft badge-primary" : "badge-ghost",
                ]}
              >
                {props.hasResumableSumSliders ? "Resume" : "2 Players"}
              </span>
            </div>
            <div class="flex flex-col gap-0.5">
              <span class="font-bold text-sm leading-snug">Sum Sliders</span>
              <span class="text-xs text-muted leading-snug">
                Slide a pin to claim sums or products in a row
              </span>
            </div>
          </button>

          <button
            type="button"
            disabled={props.launching}
            data-game="connect_four"
            class="card card-border bg-base-100 text-left p-3.5 flex flex-col justify-between gap-3 transition-colors touch-manipulation cursor-pointer hover:border-primary/50 hover:bg-base-100/80"
            onClick={() => props.onPlayConnectFour()}
          >
            <div class="flex items-start justify-between gap-2">
              <span
                class="inline-flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary font-mono font-extrabold text-base shrink-0"
                aria-hidden="true"
              >
                ●4
              </span>
              <span
                class={[
                  "badge badge-sm font-semibold",
                  props.hasResumableConnectFour ? "badge-soft badge-primary" : "badge-ghost",
                ]}
              >
                {props.hasResumableConnectFour ? "Resume" : "2 Players"}
              </span>
            </div>
            <div class="flex flex-col gap-0.5">
              <span class="font-bold text-sm leading-snug">Math Connect Four</span>
              <span class="text-xs text-muted leading-snug">
                Make 1–7 with 3 numbers to drop four in a row
              </span>
            </div>
          </button>

          <button
            type="button"
            disabled={props.launching}
            data-game="math_bump"
            class="card card-border bg-base-100 text-left p-3.5 flex flex-col justify-between gap-3 transition-colors touch-manipulation cursor-pointer hover:border-primary/50 hover:bg-base-100/80"
            onClick={() => props.onPlayMathBump()}
          >
            <div class="flex items-start justify-between gap-2">
              <span
                class="inline-flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary font-mono font-extrabold text-base shrink-0"
                aria-hidden="true"
              >
                ⚄
              </span>
              <span
                class={[
                  "badge badge-sm font-semibold",
                  props.hasResumableMathBump ? "badge-soft badge-primary" : "badge-ghost",
                ]}
              >
                {props.hasResumableMathBump ? "Resume" : "2 Players"}
              </span>
            </div>
            <div class="flex flex-col gap-0.5">
              <span class="font-bold text-sm leading-snug">Math Bump</span>
              <span class="text-xs text-muted leading-snug">
                Combine 2 dice to place, bump, and lock squares
              </span>
            </div>
          </button>

          <button
            type="button"
            disabled={props.launching}
            data-game="make_15"
            class="card card-border bg-base-100 text-left p-3.5 flex flex-col justify-between gap-3 transition-colors touch-manipulation cursor-pointer hover:border-primary/50 hover:bg-base-100/80"
            onClick={() => props.onPlayMake15()}
          >
            <div class="flex items-start justify-between gap-2">
              <span
                class="inline-flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary font-mono font-extrabold text-base shrink-0"
                aria-hidden="true"
              >
                15
              </span>
              <span
                class={[
                  "badge badge-sm font-semibold",
                  props.hasResumableMake15 ? "badge-soft badge-primary" : "badge-ghost",
                ]}
              >
                {props.hasResumableMake15 ? "Resume" : "2 Players"}
              </span>
            </div>
            <div class="flex flex-col gap-0.5">
              <span class="font-bold text-sm leading-snug">Make 15</span>
              <span class="text-xs text-muted leading-snug">
                Draft numbers so 3 cards sum to 15 (or 4 to 34)
              </span>
            </div>
          </button>
        </div>
      </section>
    </div>
  );
}
