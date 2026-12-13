import {
  ALL_DIFFICULTIES,
  ALL_GAME_TYPES,
  allowedActions,
  applyPlayAction,
  initialState,
  isPlainObject,
  isSolvedDigitsLocked,
  isTerminalStatus,
  parseDigitsPuzzle,
  parseDigitsState,
  PlayError,
  validateStateForPuzzle,
  type CatalogEntry,
  type Difficulty,
  type GameType,
  type InventoryBucket,
  type LoadedPuzzle,
  type OverviewResponse,
  type PlayAction,
  type PlaySessionResponse,
  type ProgressStatus,
  type PuzzleSummary,
  type StreakStats,
} from "../puzzles";

export const PROGRESS_KEY_PREFIX = "mathBites.v1.p.";

export interface StoredProgressRecord {
  v: 1;
  rev: number;
  status: ProgressStatus;
  stateData: unknown;
  hintsUsed: number;
  checksUsed: number;
  solvedOn: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

export interface LocalProgressStore {
  readonly isMemoryOnly: () => boolean;
  readRecord: (puzzleId: string) => StoredProgressRecord | null;
  readAllRecords: () => Map<string, StoredProgressRecord>;
  getOverview: (catalog: readonly CatalogEntry[], todayISO: string) => OverviewResponse;
  pickNextPuzzleId: (
    catalog: readonly CatalogEntry[],
    opts: {
      gameType?: GameType;
      difficulty?: Difficulty | null;
      excludeId?: string;
      rng?: () => number;
    },
  ) => string | null;
  buildSession: (puzzle: LoadedPuzzle) => PlaySessionResponse;
  applyAction: (
    puzzle: LoadedPuzzle,
    action: PlayAction,
    localDate: string,
    expectedRev?: number,
  ) => { session: PlaySessionResponse; rev: number };
  undoReset: (
    puzzle: LoadedPuzzle,
    previousStateData: unknown,
    expectedRev: number,
    localDate: string,
  ) => PlaySessionResponse;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(dateStr: string): boolean {
  if (!ISO_DATE_RE.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function stepCalendarDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function parseStoredRecord(rawText: string | null): StoredProgressRecord | null {
  if (!rawText) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed) || parsed.v !== 1) return null;
  const status = parsed.status;
  if (status !== "in_progress" && status !== "solved" && status !== "given_up") return null;
  if (
    typeof parsed.rev !== "number" ||
    !Number.isInteger(parsed.rev) ||
    parsed.rev < 1 ||
    typeof parsed.hintsUsed !== "number" ||
    !Number.isInteger(parsed.hintsUsed) ||
    parsed.hintsUsed < 0 ||
    typeof parsed.checksUsed !== "number" ||
    !Number.isInteger(parsed.checksUsed) ||
    parsed.checksUsed < 0 ||
    typeof parsed.updatedAt !== "string"
  ) {
    return null;
  }
  const solvedOn =
    parsed.solvedOn === null
      ? null
      : typeof parsed.solvedOn === "string" && isValidCalendarDate(parsed.solvedOn)
        ? parsed.solvedOn
        : null;
  const completedAt = typeof parsed.completedAt === "string" ? parsed.completedAt : null;

  return {
    v: 1,
    rev: parsed.rev,
    status,
    stateData: parsed.stateData,
    hintsUsed: parsed.hintsUsed,
    checksUsed: parsed.checksUsed,
    solvedOn,
    completedAt,
    updatedAt: parsed.updatedAt,
  };
}

export function computeStreakStats(
  records: ReadonlyMap<string, StoredProgressRecord>,
  todayISO: string,
): StreakStats {
  const solvedDates = new Set<string>();
  let totalSolved = 0;
  let solvedToday = 0;

  for (const rec of records.values()) {
    if (rec.status !== "solved") continue;
    totalSolved += 1;
    if (rec.solvedOn) {
      solvedDates.add(rec.solvedOn);
      if (rec.solvedOn === todayISO) {
        solvedToday += 1;
      }
    }
  }

  const sortedAsc = Array.from(solvedDates).sort();
  let bestStreak = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sortedAsc) {
    if (prev !== null && stepCalendarDate(prev, 1) === d) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > bestStreak) bestStreak = run;
    prev = d;
  }

  let currentStreak = 0;
  const yesterdayISO = stepCalendarDate(todayISO, -1);
  let cursor: string | null = solvedDates.has(todayISO)
    ? todayISO
    : solvedDates.has(yesterdayISO)
      ? yesterdayISO
      : null;

  while (cursor !== null && solvedDates.has(cursor)) {
    currentStreak += 1;
    cursor = stepCalendarDate(cursor, -1);
  }

  return {
    currentStreak,
    bestStreak,
    solvedToday,
    totalSolved,
  };
}

export function createProgressStore(backingStorage?: StorageLike): LocalProgressStore {
  const fallback = new MemoryStorage();
  let memoryOnly = false;

  function activeStorage(): StorageLike {
    if (memoryOnly) return fallback;
    if (backingStorage) return backingStorage;
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage;
      }
    } catch {
      memoryOnly = true;
    }
    return fallback;
  }

  function safeReadRaw(key: string): string | null {
    try {
      return activeStorage().getItem(key);
    } catch {
      memoryOnly = true;
      return fallback.getItem(key);
    }
  }

  function safeWriteRaw(key: string, value: string): void {
    try {
      activeStorage().setItem(key, value);
    } catch {
      if (!memoryOnly) {
        try {
          const source = activeStorage();
          for (let i = 0; i < source.length; i += 1) {
            const k = source.key(i);
            if (k && k.startsWith(PROGRESS_KEY_PREFIX)) {
              const v = source.getItem(k);
              if (v !== null) fallback.setItem(k, v);
            }
          }
        } catch {
          // Backing storage is unreadable too; continue with an empty in-memory store.
        }
        memoryOnly = true;
      }
      fallback.setItem(key, value);
    }
  }

  function readRecord(puzzleId: string): StoredProgressRecord | null {
    return parseStoredRecord(safeReadRaw(`${PROGRESS_KEY_PREFIX}${puzzleId}`));
  }

  function readAllRecords(): Map<string, StoredProgressRecord> {
    const map = new Map<string, StoredProgressRecord>();
    let storage: StorageLike;
    try {
      storage = activeStorage();
      const len = storage.length;
      for (let i = 0; i < len; i += 1) {
        const k = storage.key(i);
        if (!k || !k.startsWith(PROGRESS_KEY_PREFIX)) continue;
        const puzzleId = k.slice(PROGRESS_KEY_PREFIX.length);
        const rec = parseStoredRecord(storage.getItem(k));
        if (rec) map.set(puzzleId, rec);
      }
    } catch {
      memoryOnly = true;
      for (let i = 0; i < fallback.length; i += 1) {
        const k = fallback.key(i);
        if (!k || !k.startsWith(PROGRESS_KEY_PREFIX)) continue;
        const puzzleId = k.slice(PROGRESS_KEY_PREFIX.length);
        const rec = parseStoredRecord(fallback.getItem(k));
        if (rec) map.set(puzzleId, rec);
      }
    }
    return map;
  }

  function toSummary(
    entry: CatalogEntry,
    extra?: { authorNote?: string | null; tags?: string[]; progressStatus?: ProgressStatus | null },
  ): PuzzleSummary {
    return {
      id: entry.id,
      gameType: entry.gameType,
      difficulty: entry.difficulty,
      title: entry.title,
      authorNote: extra?.authorNote ?? null,
      tags: extra?.tags ?? [],
      progressStatus: extra?.progressStatus ?? null,
    };
  }

  function getOverview(catalog: readonly CatalogEntry[], todayISO: string): OverviewResponse {
    const records = readAllRecords();
    const stats = computeStreakStats(records, todayISO);

    const bucketMap = new Map<string, InventoryBucket>();
    for (const gt of ALL_GAME_TYPES) {
      for (const diff of ALL_DIFFICULTIES) {
        bucketMap.set(`${gt}:${diff}`, {
          gameType: gt,
          difficulty: diff,
          total: 0,
          unsolved: 0,
          inProgress: 0,
          solved: 0,
        });
      }
    }

    let resumeCandidate: { entry: CatalogEntry; updatedAt: string } | null = null;

    for (const entry of catalog) {
      const bucket = bucketMap.get(`${entry.gameType}:${entry.difficulty}`);
      if (!bucket) continue;
      bucket.total += 1;
      const rec = records.get(entry.id);
      if (!rec) {
        bucket.unsolved += 1;
      } else if (rec.status === "in_progress") {
        bucket.inProgress += 1;
        if (!resumeCandidate || rec.updatedAt > resumeCandidate.updatedAt) {
          resumeCandidate = { entry, updatedAt: rec.updatedAt };
        }
      } else if (rec.status === "solved") {
        bucket.solved += 1;
      }
    }

    return {
      stats,
      inventory: Array.from(bucketMap.values()),
      resumePuzzle: resumeCandidate
        ? toSummary(resumeCandidate.entry, { progressStatus: "in_progress" })
        : null,
    };
  }

  function pickNextPuzzleId(
    catalog: readonly CatalogEntry[],
    opts: {
      gameType?: GameType;
      difficulty?: Difficulty | null;
      excludeId?: string;
      rng?: () => number;
    },
  ): string | null {
    const records = readAllRecords();
    const excludeEntry = opts.excludeId
      ? catalog.find((e) => e.id === opts.excludeId)
      : undefined;
    const excludeGameType = !opts.gameType && excludeEntry ? excludeEntry.gameType : null;

    const difficultyRank = (diff: Difficulty): number => {
      if (opts.difficulty) return 0;
      if (diff === "medium") return 0;
      if (diff === "hard") return 1;
      return 2;
    };

    type Ranked = { id: string; priority: [number, number, number] };
    const candidates: Ranked[] = [];

    for (const entry of catalog) {
      if (opts.excludeId && entry.id === opts.excludeId) continue;
      if (opts.gameType && entry.gameType !== opts.gameType) continue;
      if (opts.difficulty && entry.difficulty !== opts.difficulty) continue;

      const rec = records.get(entry.id);
      if (rec && isTerminalStatus(rec.status)) continue;

      const startedRank = rec ? 1 : 0; // unstarted before in_progress
      const diffRank = difficultyRank(entry.difficulty);
      const sameGameRank = excludeGameType && entry.gameType === excludeGameType ? 1 : 0;

      candidates.push({
        id: entry.id,
        priority: [startedRank, diffRank, sameGameRank],
      });
    }

    if (candidates.length === 0) return null;

    let best = candidates[0].priority;
    for (let i = 1; i < candidates.length; i += 1) {
      const p = candidates[i].priority;
      if (
        p[0] < best[0] ||
        (p[0] === best[0] && (p[1] < best[1] || (p[1] === best[1] && p[2] < best[2])))
      ) {
        best = p;
      }
    }

    const topBucket = candidates.filter(
      (c) => c.priority[0] === best[0] && c.priority[1] === best[1] && c.priority[2] === best[2],
    );
    const rng = opts.rng ?? Math.random;
    const chosenIndex = Math.min(topBucket.length - 1, Math.floor(rng() * topBucket.length));
    return topBucket[chosenIndex].id;
  }

  function isPuzzleLocked(puzzle: LoadedPuzzle, rec: StoredProgressRecord | null): boolean {
    if (!rec) return false;
    if (rec.status === "given_up") return true;
    if (rec.status !== "solved") return false;
    if (puzzle.gameType !== "digits") return true;
    const digitsPuzzle = parseDigitsPuzzle(puzzle.puzzleData);
    if (!digitsPuzzle) return true;
    const digitsState = parseDigitsState(rec.stateData, digitsPuzzle);
    if (!digitsState) return true;
    return isSolvedDigitsLocked(digitsPuzzle, digitsState);
  }

  function safeStateForPuzzle(puzzle: LoadedPuzzle, rec: StoredProgressRecord | null): unknown {
    if (!rec) return initialState(puzzle.gameType, puzzle.puzzleData);
    const validated = validateStateForPuzzle(puzzle.gameType, puzzle.puzzleData, rec.stateData);
    return validated ?? initialState(puzzle.gameType, puzzle.puzzleData);
  }

  function buildSessionFromRecord(
    puzzle: LoadedPuzzle,
    rec: StoredProgressRecord | null,
    extras?: {
      wrongCells?: string[];
      hintMessage?: string;
      previousStateData?: unknown;
    },
  ): PlaySessionResponse {
    const status: ProgressStatus = rec?.status ?? "in_progress";
    const locked = isPuzzleLocked(puzzle, rec);
    return {
      puzzle: toSummary(puzzle, {
        authorNote: puzzle.authorNote,
        tags: puzzle.tags,
        progressStatus: rec ? status : null,
      }),
      puzzleData: puzzle.puzzleData,
      allowedActions: allowedActions(puzzle.gameType),
      progress: {
        status,
        hasStarted: rec !== null,
        rev: rec?.rev ?? 0,
        stateData: safeStateForPuzzle(puzzle, rec),
        hintsUsed: rec?.hintsUsed ?? 0,
        checksUsed: rec?.checksUsed ?? 0,
        solvedOn: rec?.solvedOn ?? null,
        completedAt: rec?.completedAt ?? null,
        updatedAt: rec?.updatedAt ?? null,
      },
      solution: locked ? puzzle.solutionData : null,
      wrongCells: extras?.wrongCells ?? null,
      hintMessage: extras?.hintMessage ?? null,
      previousStateData: extras?.previousStateData ?? null,
    };
  }

  function buildSession(puzzle: LoadedPuzzle): PlaySessionResponse {
    return buildSessionFromRecord(puzzle, readRecord(puzzle.id));
  }

  function applyAction(
    puzzle: LoadedPuzzle,
    action: PlayAction,
    localDate: string,
    expectedRev?: number,
  ): { session: PlaySessionResponse; rev: number } {
    const existing = readRecord(puzzle.id);
    if (isPuzzleLocked(puzzle, existing)) {
      throw PlayError.conflict("puzzle is already complete");
    }
    if (expectedRev !== undefined && (existing?.rev ?? 0) !== expectedRev) {
      throw PlayError.conflict("Progress updated in another tab");
    }

    const currentState = safeStateForPuzzle(puzzle, existing);
    const [nextState, outcome] = applyPlayAction(
      puzzle.gameType,
      puzzle.puzzleData,
      puzzle.solutionData,
      currentState,
      action,
    );

    const nowIso = new Date().toISOString();
    const solvedOn =
      outcome.status === "solved"
        ? (existing?.solvedOn ?? (isValidCalendarDate(localDate) ? localDate : nowIso.slice(0, 10)))
        : (existing?.solvedOn ?? null);
    const completedAt =
      existing?.completedAt ?? (isTerminalStatus(outcome.status) ? nowIso : null);

    const nextRecord: StoredProgressRecord = {
      v: 1,
      rev: (existing?.rev ?? 0) + 1,
      status: outcome.status,
      stateData: nextState,
      hintsUsed: (existing?.hintsUsed ?? 0) + outcome.hintsDelta,
      checksUsed: (existing?.checksUsed ?? 0) + outcome.checksDelta,
      solvedOn,
      completedAt,
      updatedAt: nowIso,
    };

    safeWriteRaw(`${PROGRESS_KEY_PREFIX}${puzzle.id}`, JSON.stringify(nextRecord));

    return {
      rev: nextRecord.rev,
      session: buildSessionFromRecord(puzzle, nextRecord, {
        wrongCells: outcome.wrongCells,
        hintMessage: outcome.hintMessage,
        previousStateData: outcome.previousStateData,
      }),
    };
  }

  function undoReset(
    puzzle: LoadedPuzzle,
    previousStateData: unknown,
    expectedRev: number,
    localDate: string,
  ): PlaySessionResponse {
    const current = readRecord(puzzle.id);
    if (!current || current.rev !== expectedRev) {
      throw PlayError.conflict("Progress changed since reset — undo skipped");
    }
    return applyAction(
      puzzle,
      { action: "save_state", stateData: previousStateData },
      localDate,
      expectedRev,
    ).session;
  }

  return {
    isMemoryOnly: () => memoryOnly,
    readRecord,
    readAllRecords,
    getOverview,
    pickNextPuzzleId,
    buildSession,
    applyAction,
    undoReset,
  };
}

export const defaultProgressStore = createProgressStore();
