import { For } from "solid-js";

export interface PresetOption<M extends string> {
  readonly value: M;
  readonly label: string;
  readonly description: string;
}

function presetGridClass(count: number): string {
  if (count === 2) return "grid-cols-2";
  if (count === 4) return "grid-cols-2 sm:grid-cols-4";
  return "grid-cols-3";
}

export function NewGamePresetPicker<M extends string>(props: {
  id: string;
  options: readonly PresetOption<M>[];
  currentMode: M;
  onSelect: (mode: M) => void;
  onCancel: () => void;
}) {
  return (
    <section
      id={props.id}
      class="w-full max-w-sm rounded-2xl border border-base-300 bg-base-100 p-3.5 flex flex-col gap-2.5 shadow-xs"
      role="region"
      aria-label="Start a new game"
    >
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-sm font-bold">Start a new game</h2>
        <button
          type="button"
          class="btn btn-ghost btn-xs text-muted touch-manipulation"
          onClick={() => props.onCancel()}
        >
          Cancel
        </button>
      </div>
      <div class="flex flex-col gap-2">
        <For each={props.options}>
          {(opt) => {
            const isCurrent = () => opt.value === props.currentMode;
            return (
              <button
                type="button"
                class={[
                  "btn h-auto min-h-11 py-2 px-3 w-full flex flex-col items-start gap-0.5 text-left touch-manipulation",
                  isCurrent() ? "btn-primary" : "btn-outline bg-base-100",
                ]}
                onClick={() => props.onSelect(opt.value)}
              >
                <span class="font-bold text-sm leading-tight">{opt.label}</span>
                <span
                  class={[
                    "text-xs font-normal leading-snug",
                    isCurrent() ? "opacity-85" : "text-muted",
                  ]}
                >
                  {opt.description}
                </span>
              </button>
            );
          }}
        </For>
      </div>
    </section>
  );
}

export function FreshModeSwitcher<M extends string>(props: {
  options: readonly PresetOption<M>[];
  currentMode: M;
  description: string;
  onSelect: (mode: M) => boolean;
}) {
  function handleKeyDown(
    e: KeyboardEvent & { currentTarget: HTMLButtonElement },
    idx: number,
  ) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const count = props.options.length;
    const nextIdx = (idx + step + count) % count;
    const nextBtn =
      e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIdx];
    if (props.onSelect(props.options[nextIdx].value) && nextBtn?.isConnected) {
      nextBtn.focus();
    }
  }

  return (
    <div class="w-full max-w-sm flex flex-col gap-1">
      <div
        class={["w-full grid gap-1.5 bg-base-200 p-1 rounded-xl", presetGridClass(props.options.length)]}
        role="radiogroup"
        aria-label="New game mode"
      >
        <For each={props.options}>
          {(opt) => {
            const active = () => props.currentMode === opt.value;
            return (
              <button
                type="button"
                role="radio"
                aria-checked={active() ? "true" : "false"}
                tabindex={active() ? 0 : -1}
                class={[
                  "btn btn-sm border-0 min-h-11 sm:min-h-9 px-2 text-xs touch-manipulation",
                  active()
                    ? "bg-base-100 text-base-content shadow-xs font-semibold"
                    : "bg-transparent text-muted hover:text-base-content",
                ]}
                onClick={() => props.onSelect(opt.value)}
                onKeyDown={(e) => handleKeyDown(e, props.options.indexOf(opt))}
              >
                {opt.label}
              </button>
            );
          }}
        </For>
      </div>
      <p class="text-[11px] text-muted text-center">{props.description}</p>
    </div>
  );
}

export function GameOverPresetActions<M extends string>(props: {
  options: readonly PresetOption<M>[];
  currentMode: M;
  onSelect: (mode: M) => void;
  onHome: () => void;
}) {
  return (
    <div class="flex flex-col gap-2">
      <span class="text-xs font-medium text-muted">Play again</span>
      <div class={["grid gap-2", presetGridClass(props.options.length)]}>
        <For each={props.options}>
          {(opt) => (
            <button
              type="button"
              class={[
                "btn min-h-11 font-bold text-xs sm:text-sm touch-manipulation",
                opt.value === props.currentMode ? "btn-primary" : "btn-outline bg-base-100",
              ]}
              onClick={() => props.onSelect(opt.value)}
            >
              {opt.label}
            </button>
          )}
        </For>
      </div>
      <button
        type="button"
        class="btn btn-ghost btn-sm min-h-9 text-muted touch-manipulation"
        onClick={() => props.onHome()}
      >
        Home
      </button>
    </div>
  );
}
