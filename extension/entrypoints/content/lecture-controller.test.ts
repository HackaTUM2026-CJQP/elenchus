import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import type { QuizDataOut } from "@/lib/api-client";
import {
  sendBackgroundMessage,
  type BackgroundMessage,
  type MessageResult,
} from "@/lib/messaging";
import { question, slot } from "@/lib/quiz/test-fixtures";
import {
  finishQuizBlock,
  getLectureSession,
  recordAnswer,
  resetQuizProgress,
  startQuizBlock,
  storeRephrase,
} from "@/lib/session-store";
import { setLectureQuizzesEnabled, updateSettings } from "@/lib/settings";

import { LectureController } from "./lecture-controller";
import type { MediaEventName, PlayerListener, PlayerTracker } from "./player";
import {
  createStore,
  initialContentState,
  type ContentState,
  type Store,
} from "./store";

vi.mock("@/lib/messaging", () => ({ sendBackgroundMessage: vi.fn() }));
// The watch data comes from TUM Live; the controller copes without it.
vi.mock("@/lib/tum-live-watch", () => ({
  fetchWatchInfo: vi.fn(() => Promise.resolve(null)),
}));

const send = vi.mocked(sendBackgroundMessage);
const REF = { courseSlug: "WiSe26Other", tumStreamId: 90001 };
const NOT_ENABLED =
  "Quizzes are not enabled for the course A Course Without Consent (IN0000). Its lecturer can turn them on in the dashboard.";
const TEN_MINUTES_MS = 10 * 60_000;

type Reply = MessageResult<unknown>;

function quizData(overrides: Partial<QuizDataOut> = {}): QuizDataOut {
  return {
    lecture_id: "00000000-0000-4000-8000-000000000000",
    tum_stream_id: REF.tumStreamId,
    title: "Lecture 1",
    status: "completed",
    error_message: null,
    processed_until_sec: 3600,
    speech_start_sec: 0,
    speech_end_sec: 3600,
    duration_sec: 3600,
    detected_language: "en",
    break_slots: [slot(1, 1200)],
    questions: [question("q1", 1100)],
    ...overrides,
  };
}

/** Answers each message type with the next reply in its list (the last one
 * repeats). */
function answer(replies: Partial<Record<BackgroundMessage["type"], Reply[]>>) {
  send.mockImplementation((message: BackgroundMessage) => {
    const queue = replies[message.type] ?? [];
    const reply = queue.length > 1 ? queue.shift()! : queue[0];
    return Promise.resolve(
      reply ?? { ok: false, error: `Unexpected ${message.type}` },
    ) as ReturnType<typeof sendBackgroundMessage>;
  });
}

function sentTypes(): BackgroundMessage["type"][] {
  return send.mock.calls.map(([message]) => message.type);
}

describe("LectureController and courses without quizzes", () => {
  let store: Store<ContentState>;
  let player: PlayerTracker & { pauseAll: ReturnType<typeof vi.fn> };
  let controller: LectureController;

  beforeEach(() => {
    vi.useFakeTimers();
    fakeBrowser.reset();
    send.mockReset();
    store = createStore<ContentState>({ ...initialContentState });
    player = {
      player: null,
      subscribe: () => () => {},
      pauseAll: vi.fn(() => []),
      play: vi.fn(),
      seek: vi.fn(),
    } as unknown as typeof player;
    controller = new LectureController(REF, store, player);
  });

  afterEach(() => {
    controller.dispose();
    vi.useRealTimers();
  });

  async function startAndSettle() {
    await controller.start();
    await vi.advanceTimersByTimeAsync(0);
  }

  it("stops after a 403 on ingest: no quiz data, no retries, no pause", async () => {
    answer({ ingest: [{ ok: false, error: NOT_ENABLED, status: 403 }] });

    await startAndSettle();
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);

    expect(sentTypes()).toEqual(["ingest"]);
    const snapshot = controller.snapshot();
    expect(snapshot.phase).toBe("course_not_enabled");
    expect(snapshot.message).toBe(NOT_ENABLED);
    expect(snapshot.nextQuizAtSec).toBeNull();
    expect(store.get().courseNotEnabled).toBe(true);
    expect(store.get().quiz).toBeNull();
    expect(player.pauseAll).not.toHaveBeenCalled();
  });

  it("stops after a 403 on quiz data", async () => {
    answer({
      ingest: [{ ok: true, data: {} }],
      getQuizData: [{ ok: false, error: NOT_ENABLED, status: 403 }],
    });

    await startAndSettle();
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);

    expect(sentTypes()).toEqual(["ingest", "getQuizData"]);
    expect(controller.snapshot().phase).toBe("course_not_enabled");
    expect(store.get().courseNotEnabled).toBe(true);
  });

  it("stops polling once the lecturer turns quizzes off mid-processing", async () => {
    answer({
      ingest: [{ ok: true, data: {} }],
      getQuizData: [
        {
          ok: true,
          data: quizData({ status: "first_chunk_ready" }),
        },
        { ok: false, error: NOT_ENABLED, status: 403 },
      ],
    });

    await startAndSettle();
    expect(controller.snapshot().phase).toBe("ready");

    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);

    expect(sentTypes()).toEqual(["ingest", "getQuizData", "getQuizData"]);
    const snapshot = controller.snapshot();
    expect(snapshot.phase).toBe("course_not_enabled");
    expect(snapshot.nextQuizAtSec).toBeNull();
    expect(snapshot.questionCount).toBe(0);
  });

  it("keeps retrying while the backend is unreachable", async () => {
    answer({ ingest: [{ ok: false, error: "Can't reach the quiz server." }] });

    await startAndSettle();
    expect(controller.snapshot().phase).toBe("offline");
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);

    expect(sentTypes().length).toBeGreaterThan(1);
    expect(store.get().courseNotEnabled).toBe(false);
  });
});

describe("LectureController and question feedback", () => {
  let store: Store<ContentState>;
  let controller: LectureController;
  const DOWNVOTE = {
    vote: "down",
    reason: "off_topic",
    comment: "Not covered yet",
  } as const;

  beforeEach(() => {
    vi.useFakeTimers();
    fakeBrowser.reset();
    send.mockReset();
    store = createStore<ContentState>({ ...initialContentState });
    const player = {
      player: null,
      subscribe: () => () => {},
      pauseAll: vi.fn(() => []),
      play: vi.fn(),
      seek: vi.fn(),
    } as unknown as PlayerTracker;
    controller = new LectureController(REF, store, player);
  });

  afterEach(() => {
    controller.dispose();
    vi.useRealTimers();
  });

  async function startWithSharing(shareAnonymousStats: boolean) {
    await updateSettings({ shareAnonymousStats });
    answer({
      ingest: [{ ok: false, error: "Can't reach the quiz server." }],
      submitFeedback: [{ ok: true, data: {} }],
      deleteFeedback: [{ ok: true, data: {} }],
    });
    await controller.start();
    await vi.advanceTimersByTimeAsync(0);
  }

  function sentFeedback() {
    return send.mock.calls
      .map(([message]) => message)
      .filter((message) => message.type === "submitFeedback");
  }

  it("hides the buttons and sends nothing while sharing is off", async () => {
    await startWithSharing(false);
    expect(store.get().shareAnonymousStats).toBe(false);

    controller.submitFeedback("q1", DOWNVOTE);
    await vi.advanceTimersByTimeAsync(0);

    expect(sentFeedback()).toEqual([]);
    const session = await getLectureSession(REF.tumStreamId);
    expect(session.feedback).toEqual({});
  });

  it("sends the vote, reason and note while sharing is on", async () => {
    await startWithSharing(true);
    expect(store.get().shareAnonymousStats).toBe(true);

    controller.submitFeedback("q1", DOWNVOTE);
    await vi.advanceTimersByTimeAsync(0);

    expect(sentFeedback()).toEqual([
      { type: "submitFeedback", question_id: "q1", feedback: DOWNVOTE },
    ]);
  });

  it("takes a vote back even after sharing was turned off", async () => {
    await startWithSharing(false);

    controller.clearFeedback("q1");
    await vi.advanceTimersByTimeAsync(0);

    expect(sentTypes()).toContain("deleteFeedback");
  });

  it("hides the buttons as soon as sharing is turned off", async () => {
    await startWithSharing(true);

    await updateSettings({ shareAnonymousStats: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(store.get().shareAnonymousStats).toBe(false);
  });
});

describe("LectureController and the progress bar markers", () => {
  let store: Store<ContentState>;
  let controller: LectureController;

  beforeEach(() => {
    vi.useFakeTimers();
    fakeBrowser.reset();
    send.mockReset();
    store = createStore<ContentState>({ ...initialContentState });
    const player = {
      player: null,
      subscribe: () => () => {},
      pauseAll: vi.fn(() => []),
      play: vi.fn(),
      seek: vi.fn(),
    } as unknown as PlayerTracker;
    controller = new LectureController(REF, store, player);
  });

  afterEach(() => {
    controller.dispose();
    vi.useRealTimers();
  });
  async function startWithQuiz() {
    answer({
      ingest: [{ ok: true, data: {} }],
      getQuizData: [{ ok: true, data: quizData() }],
    });
    await controller.start();
    await vi.advanceTimersByTimeAsync(0);
  }

  it("marks the planned quiz as upcoming", async () => {
    await startWithQuiz();

    expect(store.get().quizMarkers).toEqual([
      { atSec: 1200, state: "upcoming" },
    ]);
  });

  /** Finishes the quiz at 20:00 with this first answer to q1 (none: the
   * block was closed without an answer). */
  async function finishQuizWith(
    answer: { isCorrect: boolean; skipped: boolean } | null,
  ) {
    await startQuizBlock(REF.tumStreamId, {
      id: "slot-1",
      breakSlotId: 1,
      triggerTimeSec: 1200,
      questionIds: ["q1"],
    });
    if (answer) {
      await recordAnswer(REF.tumStreamId, {
        questionId: "q1",
        blockId: "slot-1",
        selectedOptionIndex: answer.skipped ? null : answer.isCorrect ? 0 : 1,
        rewatchedBeforeAnswer: false,
        ...answer,
      });
    }
    await finishQuizBlock(REF.tumStreamId, "slot-1");
    await vi.advanceTimersByTimeAsync(0);
  }

  it("turns a quiz without mistakes green", async () => {
    await startWithQuiz();

    await finishQuizWith({ isCorrect: true, skipped: false });

    expect(store.get().quizMarkers).toEqual([
      { atSec: 1200, state: "correct" },
    ]);
  });

  it("turns a quiz with a wrong answer orange", async () => {
    await startWithQuiz();

    await finishQuizWith({ isCorrect: false, skipped: false });

    expect(store.get().quizMarkers).toEqual([
      { atSec: 1200, state: "mistakes" },
    ]);
  });

  it("marks a quiz that was only skipped as skipped", async () => {
    await startWithQuiz();

    await finishQuizWith({ isCorrect: false, skipped: true });

    expect(store.get().quizMarkers).toEqual([
      { atSec: 1200, state: "skipped" },
    ]);
  });

  it("marks a quiz closed without any answer as skipped", async () => {
    await startWithQuiz();

    await finishQuizWith(null);

    expect(store.get().quizMarkers).toEqual([
      { atSec: 1200, state: "skipped" },
    ]);
  });

  it("shows no markers while quizzes are off for the lecture", async () => {
    await startWithQuiz();

    await setLectureQuizzesEnabled(REF.tumStreamId, false);
    await vi.advanceTimersByTimeAsync(0);

    expect(store.get().quizMarkers).toEqual([]);
  });

  it("removes the markers once the lecturer turns quizzes off", async () => {
    answer({
      ingest: [{ ok: true, data: {} }],
      getQuizData: [
        { ok: true, data: quizData({ status: "first_chunk_ready" }) },
        { ok: false, error: NOT_ENABLED, status: 403 },
      ],
    });
    await controller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get().quizMarkers).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);

    expect(store.get().quizMarkers).toEqual([]);
  });

  it("clears the markers when the page goes away", async () => {
    await startWithQuiz();

    controller.dispose();

    expect(store.get().quizMarkers).toEqual([]);
  });
});

describe("LectureController and starting the quizzes over", () => {
  let store: Store<ContentState>;
  let controller: LectureController;
  let onMediaEvent: (name: MediaEventName, video: HTMLVideoElement) => void;
  let video: HTMLVideoElement & { play: ReturnType<typeof vi.fn> };
  let player: PlayerTracker & {
    seek: ReturnType<typeof vi.fn>;
    play: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    fakeBrowser.reset();
    send.mockReset();
    await updateSettings({ shareAnonymousStats: true });
    answer({
      ingest: [{ ok: true, data: {} }],
      getQuizData: [{ ok: true, data: quizData() }],
      submitAttempt: [{ ok: true, data: {} }],
      submitFeedback: [{ ok: true, data: {} }],
    });
    store = createStore<ContentState>({ ...initialContentState });
    video = {
      currentTime: 0,
      duration: 3600,
      paused: true,
      ended: false,
      playbackRate: 1,
      play: vi.fn(() => Promise.resolve()),
    } as unknown as typeof video;
    player = {
      player: { video, container: { focus: () => {} } },
      subscribe: (listener: PlayerListener) => {
        onMediaEvent = listener.onMediaEvent ?? (() => {});
        return () => {};
      },
      pauseAll: vi.fn(() => []),
      play: vi.fn(),
      seek: vi.fn(),
      allVideos: () => [video],
    } as unknown as typeof player;
    controller = new LectureController(REF, store, player);
    await controller.start();
    await vi.advanceTimersByTimeAsync(0);
  });

  afterEach(() => {
    controller.dispose();
    vi.useRealTimers();
  });
  /** Seeks to a few seconds before the quiz at 20:00 and watches past it. */
  function watchAcrossQuiz() {
    onMediaEvent("seeking", video);
    for (const second of [1197, 1198.5, 1200, 1201.5]) {
      video.currentTime = second;
      onMediaEvent("timeupdate", video);
    }
  }

  async function finishQuiz() {
    watchAcrossQuiz();
    expect(store.get().quiz?.blockId).toBeDefined();
    controller.answer(0);
    controller.next();
    controller.continueWatching();
    await vi.advanceTimersByTimeAsync(0);
  }

  it("pauses again at a finished quiz once the quizzes start over", async () => {
    await finishQuiz();
    expect(store.get().quiz).toBeNull();
    expect((await getLectureSession(REF.tumStreamId)).blocks).toHaveLength(1);

    watchAcrossQuiz();
    expect(store.get().quiz).toBeNull();
    // The shuffled options decide whether option 0 was the right one.
    const { isCorrect } = (await getLectureSession(REF.tumStreamId)).answers
      .q1!;
    expect(store.get().quizMarkers).toEqual([
      { atSec: 1200, state: isCorrect ? "correct" : "mistakes" },
    ]);

    await controller.resetProgress();

    const session = await getLectureSession(REF.tumStreamId);
    expect(session.blocks).toEqual([]);
    expect(session.answers).toEqual({});
    expect(controller.snapshot().score.asked).toBe(0);
    expect(store.get().quizMarkers).toEqual([
      { atSec: 1200, state: "upcoming" },
    ]);
    watchAcrossQuiz();
    expect(store.get().quiz?.questions.map((q) => q.id)).toEqual(["q1"]);
  });

  it("keeps only the question feedback when the quizzes start over", async () => {
    await finishQuiz();
    controller.submitFeedback("q1", { vote: "up" });
    await storeRephrase(REF.tumStreamId, {
      id: "r1",
      question_id: "q1",
      question_text: "Reworded?",
      options: ["A", "B", "C", "D"],
      correct_option_index: 1,
      explanation: "Because.",
      created_at: "2026-11-28T00:00:00Z",
    });
    await vi.advanceTimersByTimeAsync(0);

    await controller.resetProgress();

    const session = await getLectureSession(REF.tumStreamId);
    expect(session.answers).toEqual({});
    expect(session.rephrases).toEqual({});
    expect(session.feedback.q1?.vote).toBe("up");
  });

  it("pauses again at a finished quiz when another page starts over", async () => {
    await finishQuiz();
    await vi.advanceTimersByTimeAsync(0);

    // The same lecture in another tab: its own write, seen through storage.
    await resetQuizProgress(REF.tumStreamId);
    await vi.advanceTimersByTimeAsync(0);

    expect(store.get().session?.blocks).toEqual([]);
    watchAcrossQuiz();
    expect(store.get().quiz).not.toBeNull();
  });

  it("closes the open quiz when another page starts over", async () => {
    watchAcrossQuiz();
    expect(store.get().quiz).not.toBeNull();
    await vi.advanceTimersByTimeAsync(0);

    await resetQuizProgress(REF.tumStreamId);
    await vi.advanceTimersByTimeAsync(0);

    expect(store.get().quiz).toBeNull();
    watchAcrossQuiz();
    expect(store.get().quiz).not.toBeNull();
  });

  it("stops saving a skipped quiz once the quizzes start over", async () => {
    answer({
      ingest: [{ ok: true, data: {} }],
      getQuizData: [
        {
          ok: true,
          data: quizData({
            questions: [
              question("q1", 1100),
              question("q2", 1110),
              question("q3", 1120),
            ],
          }),
        },
      ],
      submitAttempt: [{ ok: true, data: {} }],
    });
    controller.dispose();
    controller = new LectureController(REF, store, player);
    await controller.start();
    await vi.advanceTimersByTimeAsync(0);
    watchAcrossQuiz();
    expect(store.get().quiz?.questions).toHaveLength(3);

    controller.skip();
    await controller.resetProgress();
    await vi.advanceTimersByTimeAsync(0);

    const session = await getLectureSession(REF.tumStreamId);
    expect(session.answers).toEqual({});
    expect(session.blocks).toEqual([]);
  });

  it("closes a quiz that is open while the quizzes start over", async () => {
    watchAcrossQuiz();
    expect(store.get().quiz).not.toBeNull();
    await vi.advanceTimersByTimeAsync(0);

    await controller.resetProgress();

    expect(store.get().quiz).toBeNull();
    expect(player.play).not.toHaveBeenCalled();
  });

  it("plays from the beginning with the summary closed", () => {
    expect(controller.openSummary()).toBe(true);

    controller.watchFromStart();

    expect(store.get().summaryOpen).toBe(false);
    expect(player.seek).toHaveBeenCalledWith(0);
    expect(video.play).toHaveBeenCalled();
  });
});

describe("LectureController and the summary at the end of the recording", () => {
  let store: Store<ContentState>;
  let controller: LectureController;
  let onMediaEvent: (name: MediaEventName, video: HTMLVideoElement) => void;
  let video: HTMLVideoElement;

  beforeEach(async () => {
    vi.useFakeTimers();
    fakeBrowser.reset();
    send.mockReset();
    answer({
      ingest: [{ ok: true, data: {} }],
      getQuizData: [{ ok: true, data: quizData() }],
      submitAttempt: [{ ok: true, data: {} }],
    });
    store = createStore<ContentState>({ ...initialContentState });
    video = {
      currentTime: 0,
      duration: 3600,
      paused: false,
      ended: false,
      playbackRate: 1,
    } as unknown as HTMLVideoElement;
    const player = {
      player: { video, container: { focus: () => {} } },
      subscribe: (listener: PlayerListener) => {
        onMediaEvent = listener.onMediaEvent ?? (() => {});
        return () => {};
      },
      pauseAll: vi.fn(() => []),
      play: vi.fn(),
      seek: vi.fn(),
      allVideos: () => [video],
    } as unknown as PlayerTracker;
    controller = new LectureController(REF, store, player);
    await controller.start();
    await vi.advanceTimersByTimeAsync(0);
  });

  afterEach(() => {
    controller.dispose();
    vi.useRealTimers();
  });

  /** Seeks to `fromSec`, presses play and watches to the end. */
  async function watchToEnd(fromSec: number) {
    Object.assign(video, { ended: false, currentTime: fromSec });
    onMediaEvent("seeking", video);
    onMediaEvent("play", video);
    for (const second of [fromSec + 1, 3599, 3600]) {
      video.currentTime = second;
      onMediaEvent("timeupdate", video);
    }
    Object.assign(video, { ended: true });
    onMediaEvent("ended", video);
    await vi.advanceTimersByTimeAsync(0);
  }

  async function answerTheQuiz() {
    onMediaEvent("seeking", video);
    for (const second of [1197, 1198.5, 1200, 1201.5]) {
      video.currentTime = second;
      onMediaEvent("timeupdate", video);
    }
    controller.answer(0);
    controller.next();
    controller.continueWatching();
    await vi.advanceTimersByTimeAsync(0);
  }

  it("opens again every time the student reaches the end", async () => {
    await answerTheQuiz();

    await watchToEnd(3500);
    expect(store.get().summaryOpen).toBe(true);

    // Going back and playing on closes it; the end opens it again.
    await watchToEnd(3000);
    expect(store.get().summaryOpen).toBe(true);

    controller.closeSummary();
    await watchToEnd(3500);
    expect(store.get().summaryOpen).toBe(true);
  });

  it("stays closed while nothing was answered", async () => {
    await watchToEnd(3500);

    expect(store.get().summaryOpen).toBe(false);
  });
});

describe("LectureController and rewatching from the summary", () => {
  let store: Store<ContentState>;
  let controller: LectureController;
  let onMediaEvent: (name: MediaEventName, video: HTMLVideoElement) => void;
  let video: HTMLVideoElement & { play: ReturnType<typeof vi.fn> };
  let player: PlayerTracker & {
    seek: ReturnType<typeof vi.fn>;
    play: ReturnType<typeof vi.fn>;
    pauseAll: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    fakeBrowser.reset();
    send.mockReset();
    answer({
      ingest: [{ ok: true, data: {} }],
      getQuizData: [{ ok: true, data: quizData() }],
    });
    store = createStore<ContentState>({ ...initialContentState });
    video = {
      currentTime: 3600,
      duration: 3600,
      paused: true,
      ended: true,
      playbackRate: 1,
      play: vi.fn(() => Promise.resolve()),
    } as unknown as typeof video;
    player = {
      player: { video, container: { focus: () => {} } },
      subscribe: (listener: PlayerListener) => {
        onMediaEvent = listener.onMediaEvent ?? (() => {});
        return () => {};
      },
      pauseAll: vi.fn(() => []),
      play: vi.fn(),
      seek: vi.fn(),
      allVideos: () => [video],
    } as unknown as typeof player;
    controller = new LectureController(REF, store, player);
    await controller.start();
    await vi.advanceTimersByTimeAsync(0);
    controller.openSummary();
  });

  afterEach(() => {
    controller.dispose();
    vi.useRealTimers();
  });

  it("plays from the explanation while the summary waits behind its pill", () => {
    controller.rewatchFromSummary(1100);

    expect(store.get()).toMatchObject({
      summaryOpen: true,
      summaryRewatching: true,
    });
    expect(player.seek).toHaveBeenCalledWith(1100);
    expect(video.play).toHaveBeenCalled();
    // The player's own hotkeys work while rewatching.
    expect(controller.ownsKeyboard).toBe(false);

    onMediaEvent("play", video);
    expect(store.get().summaryOpen).toBe(true);
  });

  it("still pauses at a quiz not taken yet, closing the summary", () => {
    controller.rewatchFromSummary(1100);
    onMediaEvent("seeking", video);
    for (const second of [1197, 1198.5, 1200, 1201.5]) {
      video.currentTime = second;
      onMediaEvent("timeupdate", video);
    }

    expect(store.get().quiz?.blockId).toBeDefined();
    expect(store.get()).toMatchObject({
      summaryOpen: false,
      summaryRewatching: false,
    });
  });

  it("over an open quiz, closes the summary instead", () => {
    controller.closeSummary();
    onMediaEvent("seeking", video);
    for (const second of [1197, 1198.5, 1200, 1201.5]) {
      video.currentTime = second;
      onMediaEvent("timeupdate", video);
    }
    expect(store.get().quiz).not.toBeNull();
    controller.openSummary();

    controller.rewatchFromSummary(1100);

    expect(player.seek).toHaveBeenCalledWith(1100);
    expect(video.play).not.toHaveBeenCalled();
    expect(store.get()).toMatchObject({
      summaryOpen: false,
      summaryRewatching: false,
    });
    expect(store.get().quiz).not.toBeNull();
  });

  it("comes back as it was, pausing the video", () => {
    controller.rewatchFromSummary(1100);
    const focusKey = store.get().focusKey;
    player.pauseAll.mockReturnValueOnce([video]);

    controller.backToSummary();

    expect(store.get()).toMatchObject({
      summaryOpen: true,
      summaryRewatching: false,
      focusKey: focusKey + 1,
    });
    expect(controller.ownsKeyboard).toBe(true);

    // Closing it afterwards plays on from where the student came back.
    controller.closeSummary();
    expect(player.play).toHaveBeenCalledWith([video]);
  });

  it("comes back by itself at the end of the recording", () => {
    controller.rewatchFromSummary(1100);

    onMediaEvent("ended", video);

    expect(store.get()).toMatchObject({
      summaryOpen: true,
      summaryRewatching: false,
    });
  });

  it("comes back from the popup's Open Lecture Summary", () => {
    controller.rewatchFromSummary(1100);

    expect(controller.openSummary()).toBe(true);

    expect(store.get()).toMatchObject({
      summaryOpen: true,
      summaryRewatching: false,
    });
  });

  it("closes from the pill and keeps the video playing", () => {
    controller.rewatchFromSummary(1100);

    controller.closeSummary();

    expect(store.get()).toMatchObject({
      summaryOpen: false,
      summaryRewatching: false,
    });
    // Only opening the summary paused anything.
    expect(player.pauseAll).toHaveBeenCalledTimes(1);
    expect(player.play).not.toHaveBeenCalled();
  });
});
