import { createSignal, onSettled, Show } from "solid-js";
import { api, type User } from "../lib/api/client";
import { oauth2SignOutUrl, useAuth } from "../lib/auth";
import type {
  Difficulty,
  GameType,
  OverviewResponse,
  PlaySessionResponse,
  PuzzleSummary,
} from "../lib/games";
import { extractApiError, localDateISO } from "../lib/games";
import { GamePlayView, type UnsavedDraft } from "./GamePlayView";
import { QuickPlayHome } from "./QuickPlayHome";
import { SettingsView } from "./SettingsView";
import { ThemePicker } from "./ThemePicker";
import { ToastProvider, useToast } from "./UndoToast";

export function AppShell(props: { user: User }) {
  return (
    <ToastProvider>
      <AppShellContent user={props.user} />
    </ToastProvider>
  );
}

const DIFFICULTY_STORAGE_KEY = "mathBites.difficulty";

function loadSavedDifficulty(): Difficulty | null {
  try {
    const raw = window.localStorage.getItem(DIFFICULTY_STORAGE_KEY);
    if (raw === "easy" || raw === "medium" || raw === "hard") return raw;
  } catch {
    // Ignore unavailable storage.
  }
  return null;
}

function AppShellContent(props: { user: User }) {
  const auth = useAuth();
  const toast = useToast();
  const [view, setView] = createSignal<"home" | "play" | "settings">("home");
  const [logoutError, setLogoutError] = createSignal<string | null>(null);
  const [failedAvatarUrl, setFailedAvatarUrl] = createSignal<string | null>(null);
  const [overview, setOverview] = createSignal<OverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = createSignal(true);
  const [overviewError, setOverviewError] = createSignal<string | null>(null);
  const [difficulty, setDifficultyState] = createSignal<Difficulty | null>(loadSavedDifficulty());
  const [launching, setLaunching] = createSignal(false);
  const [activeSession, setActiveSession] = createSignal<PlaySessionResponse | null>(null);
  const [unsavedPuzzles, setUnsavedPuzzles] = createSignal<PuzzleSummary[]>([]);
  const unsavedDrafts = new Map<string, UnsavedDraft>();
  const activeSaves = new Set<Promise<unknown>>();
  let profileBtn: HTMLButtonElement | undefined;

  function syncUnsavedPuzzles() {
    setUnsavedPuzzles(Array.from(unsavedDrafts.values(), (d) => d.puzzle));
  }

  function trackSave(promise: Promise<unknown>) {
    activeSaves.add(promise);
    void promise.finally(() => activeSaves.delete(promise));
  }

  async function waitForActiveSaves() {
    while (activeSaves.size > 0) {
      await Promise.allSettled(Array.from(activeSaves));
    }
  }

  function setUnsavedDraft(
    puzzleId: string,
    draft: UnsavedDraft | null,
    ifMatches?: UnsavedDraft,
  ) {
    if (draft) {
      unsavedDrafts.set(puzzleId, draft);
      syncUnsavedPuzzles();
    } else if (!ifMatches || unsavedDrafts.get(puzzleId) === ifMatches) {
      if (unsavedDrafts.delete(puzzleId)) {
        syncUnsavedPuzzles();
      }
    }
  }

  function openSession(data: PlaySessionResponse) {
    const draft = unsavedDrafts.get(data.puzzle.id);
    if (draft && data.progress.status === "in_progress") {
      setActiveSession({
        ...data,
        progress: {
          ...data.progress,
          stateData: draft.stateData,
        },
      });
    } else {
      if (draft && unsavedDrafts.delete(data.puzzle.id)) {
        syncUnsavedPuzzles();
      }
      setActiveSession(data);
    }
    setView("play");
  }

  function setDifficulty(next: Difficulty | null) {
    setDifficultyState(next);
    try {
      if (next) {
        window.localStorage.setItem(DIFFICULTY_STORAGE_KEY, next);
      } else {
        window.localStorage.removeItem(DIFFICULTY_STORAGE_KEY);
      }
    } catch {
      // Ignore unavailable storage.
    }
  }

  async function loadOverview() {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const { data, error } = await api.GET("/api/overview", {
        params: { query: { localDate: localDateISO() } },
      });
      if (error || !data) {
        setOverviewError(extractApiError(error, "Could not load puzzles"));
        return;
      }
      setOverview(data);
    } catch {
      setOverviewError("Could not reach server");
    } finally {
      setOverviewLoading(false);
    }
  }

  onSettled(() => {
    void loadOverview();
  });

  async function launchNext(gameType?: GameType, excludeId?: string) {
    setLaunching(true);
    setOverviewError(null);
    try {
      await waitForActiveSaves();
      const diff = difficulty();
      const { data, error } = await api.GET("/api/puzzles/next", {
        params: {
          query: {
            ...(gameType ? { gameType } : {}),
            ...(diff ? { difficulty: diff } : {}),
            ...(excludeId ? { excludeId } : {}),
          },
        },
      });
      if (data) {
        openSession(data);
        return;
      }
      // If a specific game ran out after a win, seamlessly offer any other ready puzzle.
      if (gameType && excludeId) {
        const fallback = await api.GET("/api/puzzles/next", {
          params: { query: { ...(diff ? { difficulty: diff } : {}), excludeId } },
        });
        if (fallback.data) {
          openSession(fallback.data);
          toast.showToast("Queue done - switched to another puzzle");
          return;
        }
      }
      const msg = extractApiError(error, "No more unsolved puzzles match that filter");
      toast.showToast(msg);
      if (view() === "play") {
        setView("home");
        void loadOverview();
      }
    } catch {
      toast.showToast("Could not load next puzzle");
    } finally {
      setLaunching(false);
    }
  }

  async function resumePuzzle(puzzleId: string) {
    setLaunching(true);
    try {
      await waitForActiveSaves();
      const { data, error } = await api.GET("/api/puzzles/{id}", {
        params: { path: { id: puzzleId } },
      });
      if (error || !data) {
        toast.showToast(extractApiError(error, "Could not resume puzzle"));
        return;
      }
      openSession(data);
    } catch {
      toast.showToast("Could not resume puzzle");
    } finally {
      setLaunching(false);
    }
  }

  function returnHome() {
    setView("home");
    setActiveSession(null);
    void waitForActiveSaves().then(() => loadOverview());
  }

  async function handleLogout() {
    setLogoutError(null);
    const result = await auth.logout();
    if (result.error) {
      setLogoutError(result.error);
    } else {
      unsavedDrafts.clear();
      syncUnsavedPuzzles();
    }
  }

  const displayName = () => props.user.name || props.user.email;
  const avatarUrl = () =>
    props.user.avatarUrl && failedAvatarUrl() !== props.user.avatarUrl
      ? props.user.avatarUrl
      : null;
  const initials = () => {
    const parts = displayName()
      .trim()
      .split(/[\s@._-]+/)
      .filter(Boolean);
    if (parts.length === 0) return "?";
    if (parts.length === 1) return Array.from(parts[0]).slice(0, 2).join("").toUpperCase();
    return (Array.from(parts[0])[0] + Array.from(parts[parts.length - 1])[0]).toUpperCase();
  };

  const reauthHref = () => {
    if (auth.sessionAlert() === "account_changed") {
      if (auth.forwardAuthEnabled()) return oauth2SignOutUrl();
      if (auth.cloudflareAccessEnabled()) return "/cdn-cgi/access/logout";
    }
    return auth.cloudflareAccessEnabled() ? "/cdn-cgi/access/login" : "/api/auth/reauth";
  };

  return (
    <>
      <Show when={auth.sessionAlert()}>
        {(alertKind) => (
          <div
            class="sticky top-0 z-50 bg-warning text-warning-content border-b border-warning/30 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2 pl-[calc(1rem+env(safe-area-inset-left))] pr-[calc(1rem+env(safe-area-inset-right))] text-sm flex flex-wrap items-center justify-center gap-3"
            role="alert"
          >
            <span>
              {alertKind() === "account_changed"
                ? `Signed in as a different account. Sign back in as ${props.user.email} to save your progress, or reload to switch accounts.`
                : "Session expired. Sign in again to keep saving your progress."}
            </span>
            <a
              href={reauthHref()}
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-xs btn-neutral"
            >
              Sign in again
            </a>
            <Show when={alertKind() === "account_changed"}>
              <button
                type="button"
                class="btn btn-xs btn-outline"
                onClick={() => window.location.reload()}
              >
                Reload
              </button>
            </Show>
          </div>
        )}
      </Show>
      <Show
        when={view() === "play" && activeSession()}
        fallback={
        <div class="min-h-dvh flex flex-col">
          <header class="navbar sticky top-0 z-30 bg-base-100 border-b border-base-300 min-h-0 pt-[calc(0.5rem+env(safe-area-inset-top))] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
            <div class="mx-auto w-full max-w-4xl px-5 py-3 flex flex-wrap items-center justify-between gap-4">
              <button
                type="button"
                class="inline-flex items-center gap-2.5 font-bold text-lg tracking-tight bg-transparent border-0 p-0 text-base-content cursor-pointer rounded-md hover:opacity-80"
                onClick={returnHome}
              >
                <img class="size-7 rounded-md shrink-0" src="/icon-192.png" alt="" />
                <span>Math Bites</span>
              </button>

              <div class="flex flex-wrap items-center gap-3">
                <button
                  ref={profileBtn}
                  type="button"
                  class={[
                    "user-profile-trigger inline-flex items-center gap-2 rounded-full border py-1 ps-1 pe-3 text-sm text-base-content cursor-pointer transition-colors",
                    view() === "settings"
                      ? "bg-primary/10 border-primary/40 font-medium"
                      : "bg-base-200 border-base-300 hover:bg-base-300/60",
                  ]}
                  title={`Settings (${props.user.email})`}
                  aria-label={`Account settings for ${displayName()}`}
                  aria-current={view() === "settings" ? "page" : undefined}
                  onClick={() => setView("settings")}
                >
                  <Show
                    when={avatarUrl()}
                    fallback={
                      <span
                        class="user-avatar-fallback inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-content text-[11px] font-bold tracking-wide"
                        aria-hidden="true"
                      >
                        {initials()}
                      </span>
                    }
                  >
                    {(url) => (
                      <img
                        class="user-avatar block size-6 shrink-0 rounded-full object-cover"
                        src={url()}
                        alt=""
                        onError={() => setFailedAvatarUrl(url())}
                      />
                    )}
                  </Show>
                  <span>{displayName()}</span>
                </button>
                <ThemePicker />
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  onClick={() => void handleLogout()}
                >
                  Sign out
                </button>
              </div>
            </div>
          </header>

          <main class="mx-auto w-full max-w-4xl pt-6 pb-[calc(3.5rem+env(safe-area-inset-bottom))] pl-[calc(1rem+env(safe-area-inset-left))] pr-[calc(1rem+env(safe-area-inset-right))] flex flex-col gap-6">
            <Show when={logoutError()}>
              {(msg) => (
                <div class="alert alert-error alert-soft text-sm" role="alert">
                  {msg()}
                </div>
              )}
            </Show>

            <Show
              when={view() === "settings"}
              fallback={
                <QuickPlayHome
                  overview={overview()}
                  unsavedPuzzles={unsavedPuzzles()}
                  loading={overviewLoading()}
                  error={overviewError()}
                  difficulty={difficulty()}
                  launching={launching()}
                  onSelectDifficulty={setDifficulty}
                  onPlayNext={(gt) => void launchNext(gt)}
                  onResume={(id) => void resumePuzzle(id)}
                  onRetry={() => void loadOverview()}
                />
              }
            >
              <SettingsView
                user={props.user}
                displayName={displayName()}
                initials={initials()}
                avatarUrl={avatarUrl()}
                onAvatarError={setFailedAvatarUrl}
                onBack={() => {
                  setView("home");
                  profileBtn?.focus();
                }}
              />
            </Show>
          </main>
        </div>
      }
    >
      {(sess) => (
        <GamePlayView
          session={sess()}
          unsavedDraft={unsavedDrafts.get(sess().puzzle.id) ?? null}
          loadingNext={launching()}
          onUpdateSession={setActiveSession}
          onUnsavedChange={setUnsavedDraft}
          onTrackSave={trackSave}
          onPlayNext={(gt, excludeId) => void launchNext(gt, excludeId)}
          onBack={returnHome}
        />
      )}
      </Show>
    </>
  );
}
