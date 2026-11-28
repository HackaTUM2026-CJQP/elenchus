/**
 * The student's preferences, kept in `browser.storage.local` so they apply
 * to every lecture and in every part of the extension. The popup writes them;
 * content scripts read them and follow {@link watchSettings} so changes apply
 * right away, without reloading the page.
 */

export const INTERVAL_MINUTE_OPTIONS = [10, 15, 20, 30] as const;
export const TIMES_PER_LECTURE_OPTIONS = [2, 3, 4, 5, 6] as const;
export const QUESTIONS_PER_QUIZ_OPTIONS = [1, 2, 3, 4, 5] as const;

export type IntervalMinutes = (typeof INTERVAL_MINUTE_OPTIONS)[number];
export type TimesPerLecture = (typeof TIMES_PER_LECTURE_OPTIONS)[number];
export type QuestionsPerQuiz = (typeof QUESTIONS_PER_QUIZ_OPTIONS)[number];

/** "Every N minutes" or "N times per lecture". */
export type FrequencyMode = "interval" | "count";

export interface Settings {
  /** Quizzes on lectures without a per-lecture choice. */
  quizzesEnabled: boolean;
  frequencyMode: FrequencyMode;
  /** Used in `interval` mode. */
  intervalMinutes: IntervalMinutes;
  /** Used in `count` mode. */
  timesPerLecture: TimesPerLecture;
  questionsPerQuiz: QuestionsPerQuiz;
  /** Send the anonymous first attempt per question to the lecturer's stats. */
  shareAnonymousStats: boolean;
  /** Per-lecture on/off choices that differ from `quizzesEnabled`, keyed by
   * TUM Live stream ID. */
  lectureOverrides: Record<string, boolean>;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  quizzesEnabled: true,
  frequencyMode: "interval",
  intervalMinutes: 20,
  timesPerLecture: 4,
  questionsPerQuiz: 3,
  shareAnonymousStats: true,
  lectureOverrides: {},
});

/** Quizzes never come closer together than this ("never more than one per
 * 10 minutes of lecture content"). */
export const MIN_QUIZ_SPACING_SEC = 600;

const settingsItem = storage.defineItem<Settings>("local:settings", {
  fallback: DEFAULT_SETTINGS,
  version: 1,
});

function pick<T extends number>(
  options: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

/** Turns whatever is stored into valid settings, filling gaps with the
 * defaults (storage may hold an older or hand-edited shape). */
export function normalizeSettings(raw: unknown): Settings {
  const value = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >;
  const overrides: Record<string, boolean> = {};
  if (typeof value.lectureOverrides === "object" && value.lectureOverrides) {
    for (const [key, enabled] of Object.entries(value.lectureOverrides)) {
      if (/^[1-9][0-9]{0,15}$/.test(key) && typeof enabled === "boolean") {
        overrides[key] = enabled;
      }
    }
  }
  return {
    quizzesEnabled:
      typeof value.quizzesEnabled === "boolean"
        ? value.quizzesEnabled
        : DEFAULT_SETTINGS.quizzesEnabled,
    frequencyMode:
      value.frequencyMode === "count" || value.frequencyMode === "interval"
        ? value.frequencyMode
        : DEFAULT_SETTINGS.frequencyMode,
    intervalMinutes: pick(
      INTERVAL_MINUTE_OPTIONS,
      value.intervalMinutes,
      DEFAULT_SETTINGS.intervalMinutes,
    ),
    timesPerLecture: pick(
      TIMES_PER_LECTURE_OPTIONS,
      value.timesPerLecture,
      DEFAULT_SETTINGS.timesPerLecture,
    ),
    questionsPerQuiz: pick(
      QUESTIONS_PER_QUIZ_OPTIONS,
      value.questionsPerQuiz,
      DEFAULT_SETTINGS.questionsPerQuiz,
    ),
    shareAnonymousStats:
      typeof value.shareAnonymousStats === "boolean"
        ? value.shareAnonymousStats
        : DEFAULT_SETTINGS.shareAnonymousStats,
    lectureOverrides: overrides,
  };
}

export async function getSettings(): Promise<Settings> {
  return normalizeSettings(await settingsItem.getValue());
}

// Writes from one page run one after another, so two quick clicks can't
// overwrite each other's change.
let writeQueue: Promise<unknown> = Promise.resolve();

function modifySettings(
  change: (current: Settings) => Settings,
): Promise<Settings> {
  const next = writeQueue.then(async () => {
    const updated = normalizeSettings(change(await getSettings()));
    await settingsItem.setValue(updated);
    return updated;
  });
  writeQueue = next.catch(() => undefined);
  return next;
}

export type SettingsPatch = Partial<Omit<Settings, "lectureOverrides">>;

/** Changes global preferences and returns the saved settings. */
export function updateSettings(patch: SettingsPatch): Promise<Settings> {
  return modifySettings((current) => ({ ...current, ...patch }));
}

/**
 * Turns quizzes on or off for one lecture. A choice equal to the global
 * setting is stored as "no override", so the lecture follows later global
 * changes again.
 */
export function setLectureQuizzesEnabled(
  tumStreamId: number,
  enabled: boolean,
): Promise<Settings> {
  return modifySettings((current) => {
    const lectureOverrides = { ...current.lectureOverrides };
    if (enabled === current.quizzesEnabled) {
      delete lectureOverrides[String(tumStreamId)];
    } else {
      lectureOverrides[String(tumStreamId)] = enabled;
    }
    return { ...current, lectureOverrides };
  });
}

/** Calls `callback` with the new settings after every change, from any part
 * of the extension. Returns a function that stops watching. */
export function watchSettings(
  callback: (settings: Settings) => void,
): () => void {
  return settingsItem.watch((value) => callback(normalizeSettings(value)));
}

export function isQuizEnabledForLecture(
  settings: Settings,
  tumStreamId: number,
): boolean {
  return (
    settings.lectureOverrides[String(tumStreamId)] ?? settings.quizzesEnabled
  );
}

/** Whether the lecture has its own on/off choice. */
export function hasLectureOverride(
  settings: Settings,
  tumStreamId: number,
): boolean {
  return String(tumStreamId) in settings.lectureOverrides;
}

export type QuizFrequency =
  | { mode: "interval"; minutes: IntervalMinutes }
  | { mode: "count"; times: TimesPerLecture };

/** The settings that apply to one lecture. */
export interface LectureQuizSettings {
  quizzesEnabled: boolean;
  frequency: QuizFrequency;
  questionsPerQuiz: QuestionsPerQuiz;
  shareAnonymousStats: boolean;
}

/** The frequency the settings choose. */
export function frequencyOf(
  settings: Pick<
    Settings,
    "frequencyMode" | "intervalMinutes" | "timesPerLecture"
  >,
): QuizFrequency {
  return settings.frequencyMode === "count"
    ? { mode: "count", times: settings.timesPerLecture }
    : { mode: "interval", minutes: settings.intervalMinutes };
}

export function resolveLectureSettings(
  settings: Settings,
  tumStreamId: number,
): LectureQuizSettings {
  return {
    quizzesEnabled: isQuizEnabledForLecture(settings, tumStreamId),
    frequency: frequencyOf(settings),
    questionsPerQuiz: settings.questionsPerQuiz,
    shareAnonymousStats: settings.shareAnonymousStats,
  };
}

/**
 * The target distance between two quizzes in seconds of lecture content.
 * "Every N minutes" is N minutes; "N times per lecture" spreads the quizzes
 * evenly over the speech, the last one at its end. Both are targets: each
 * quiz still snaps to the next break slot. Never below
 * {@link MIN_QUIZ_SPACING_SEC}.
 */
export function targetQuizSpacingSec(
  frequency: QuizFrequency,
  speechDurationSec: number,
): number {
  const spacing =
    frequency.mode === "interval"
      ? frequency.minutes * 60
      : Math.max(0, speechDurationSec) / frequency.times;
  return Math.max(MIN_QUIZ_SPACING_SEC, spacing);
}

/** "Every 20 min" or "4× per lecture". */
export function describeFrequency(frequency: QuizFrequency): string {
  return frequency.mode === "interval"
    ? `Every ${frequency.minutes} min`
    : `${frequency.times}× per lecture`;
}
