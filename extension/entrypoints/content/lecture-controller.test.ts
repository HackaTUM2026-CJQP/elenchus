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
  startQuizBlock,
} from "@/lib/session-store";
import { setLectureQuizzesEnabled, updateSettings } from "@/lib/settings";

import { LectureController } from "./lecture-controller";
import type { PlayerTracker } from "./player";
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

    expect(store.get().quizMarkers).toEqual([{ atSec: 1200, upcoming: true }]);
  });

  it("turns the marker into a done one once the block is finished", async () => {
    await startWithQuiz();

    await startQuizBlock(REF.tumStreamId, {
      id: "slot-1",
      breakSlotId: 1,
      triggerTimeSec: 1200,
      questionIds: ["q1"],
    });
    await finishQuizBlock(REF.tumStreamId, "slot-1");
    await vi.advanceTimersByTimeAsync(0);

    expect(store.get().quizMarkers).toEqual([{ atSec: 1200, upcoming: false }]);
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
