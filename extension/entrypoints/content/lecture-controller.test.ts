import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import type { QuizDataOut } from "@/lib/api-client";
import {
  sendBackgroundMessage,
  type BackgroundMessage,
  type MessageResult,
} from "@/lib/messaging";
import { question, slot } from "@/lib/quiz/test-fixtures";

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
