/**
 * Everything the content script does for one recording page: reads TUM
 * Live's watch data, asks the background script to ingest the lecture,
 * polls the quiz data while the backend is still processing, plans the
 * quizzes from the settings, pauses the player at the planned break slots
 * and runs the quiz flow (answers, rewatching, skipping, anonymous stats,
 * rephrasing).
 *
 * The React UI renders `store` and calls the {@link ContentActions} methods.
 */
import type { QuizDataOut } from "@/lib/api-client";
import {
  isStillProcessing,
  loadFailurePhase,
  phaseFromQuizData,
  type LectureStatusSnapshot,
} from "@/lib/lecture-status";
import { sendBackgroundMessage, type FeedbackPayload } from "@/lib/messaging";
import { PlaybackTracker } from "@/lib/quiz/playback";
import {
  answerQuestion,
  beginRewatch,
  endRewatch,
  nextQuestion,
  skipQuiz,
  startQuizFlow,
  type AnswerOutcome,
  type QuestionResult,
  type QuizFlowState,
} from "@/lib/quiz/quiz-flow";
import {
  nextQuizAfter,
  planQuizzes,
  quizCrossed,
  upcomingQuizzes,
  type PlannedQuiz,
} from "@/lib/quiz/scheduler";
import {
  blockOutcome,
  clearQuestionFeedback,
  computeLectureScore,
  emptyLectureSession,
  finishQuizBlock,
  getLectureSession,
  markSummaryShown,
  recordAnswer,
  recordQuestionFeedback,
  resetQuizProgress,
  startQuizBlock,
  storeRephrase,
  watchLectureSession,
  type LectureSession,
} from "@/lib/session-store";
import {
  frequencyOf,
  getSettings,
  isQuizEnabledForLecture,
  watchSettings,
  type Settings,
} from "@/lib/settings";
import type { RecordingRef } from "@/lib/tum-live";
import { fetchWatchInfo, type WatchInfo } from "@/lib/tum-live-watch";

import type { MediaEventName, PlayerRef, PlayerTracker } from "./player";
import type { ContentActions, ContentState, QuizMarker, Store } from "./store";

/** First poll while the backend works on the lecture; grows by
 * {@link POLL_BACKOFF} up to {@link POLL_MAX_MS}. */
const POLL_INITIAL_MS = 5_000;
const POLL_MAX_MS = 60_000;
const POLL_BACKOFF = 1.5;
/** After a new chunk arrived, the next one takes minutes. */
const POLL_AFTER_PROGRESS_MS = 20_000;
/** Retries while the backend can't be reached. */
const RETRY_INITIAL_MS = 5_000;
const RETRY_MAX_MS = 120_000;

/** How far ahead (in wall-clock time) a pause point gets an exact timer, so
 * the video stops on the break instead of up to a `timeupdate` later. */
const PRECISE_PAUSE_WINDOW_MS = 600;

interface LoadError {
  kind: ReturnType<typeof loadFailurePhase>;
  message: string;
}

export class LectureController implements ContentActions {
  private disposed = false;
  private readonly abort = new AbortController();
  private readonly cleanups: (() => void)[] = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  private settings: Settings | null = null;
  private session: LectureSession;
  private watch: WatchInfo | null = null;
  /** The watch data was requested (it may have failed): ingest can start
   * with whatever hints it gave. */
  private watchLoaded = false;
  private quizData: QuizDataOut | null = null;
  private loadError: LoadError | null = null;
  private loadingStarted = false;
  private pollDelayMs = POLL_INITIAL_MS;
  private retryDelayMs = RETRY_INITIAL_MS;

  private plan: PlannedQuiz[] = [];
  private readonly playback = new PlaybackTracker();
  /** Blocks closed on this page; never opened again, even before storage
   * has caught up. */
  private readonly closedBlocks = new Set<string>();
  /** Videos the extension paused, resumed by "Continue watching". */
  private pausedVideos: HTMLVideoElement[] = [];
  private summaryPausedVideos: HTMLVideoElement[] = [];
  private preciseTimer: ReturnType<typeof setTimeout> | null = null;
  private seekCount = 0;
  /** Grows with every "Start quizzes over", so saves that started before
   * one don't write old progress into the fresh session. */
  private resetCount = 0;

  constructor(
    private readonly ref: RecordingRef,
    private readonly store: Store<ContentState>,
    private readonly player: PlayerTracker,
  ) {
    this.session = emptyLectureSession(ref.tumStreamId);
  }

  get tumStreamId(): number {
    return this.ref.tumStreamId;
  }

  get courseSlug(): string {
    return this.ref.courseSlug;
  }

  async start(): Promise<void> {
    this.store.set({
      lecture: {
        tumStreamId: this.ref.tumStreamId,
        courseSlug: this.ref.courseSlug,
        title: null,
        startOffsetSec: 0,
      },
      quiz: null,
      summaryOpen: false,
      summaryRewatching: false,
      session: this.session,
      quizData: null,
      courseNotEnabled: false,
      quizMarkers: [],
    });
    this.cleanups.push(
      watchSettings((settings) => this.applySettings(settings)),
      watchLectureSession(this.ref.tumStreamId, (session) =>
        this.applySession(session),
      ),
      this.player.subscribe({
        onPlayerChange: (player) => this.onPlayerChange(player),
        onMediaEvent: (name, video) => this.onMediaEvent(name, video),
      }),
    );
    if (this.player.player) {
      this.onPlayerChange(this.player.player);
    }

    const [settings, session] = await Promise.all([
      getSettings(),
      getLectureSession(this.ref.tumStreamId),
    ]);
    if (this.disposed) {
      return;
    }
    this.settings ??= settings;
    this.applySession(session);

    this.watch = await fetchWatchInfo(this.ref, this.abort.signal);
    if (this.disposed) {
      return;
    }
    this.watchLoaded = true;
    this.updateLectureInfo();
    this.applySettings(this.settings);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.abort.abort();
    this.cleanups.splice(0).forEach((cleanup) => cleanup());
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    this.clearPreciseTimer();
    this.store.set({
      lecture: null,
      quiz: null,
      summaryOpen: false,
      summaryRewatching: false,
      quizData: null,
      courseNotEnabled: false,
      quizMarkers: [],
    });
  }

  // ---------------------------------------------------------------------
  // Loading: ingest, quiz data, polling

  private get enabled(): boolean {
    return (
      this.settings !== null &&
      isQuizEnabledForLecture(this.settings, this.ref.tumStreamId)
    );
  }

  private get startOffsetSec(): number {
    return this.watch?.startOffsetSec ?? 0;
  }

  private setTimer(callback: () => void, delayMs: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.disposed) {
        callback();
      }
    }, delayMs);
    this.timers.add(timer);
  }

  /** Starts loading the lecture once quizzes are on for it: a lecture with
   * quizzes turned off isn't sent to the backend at all. */
  private ensureLoading(): void {
    if (
      this.loadingStarted ||
      !this.watchLoaded ||
      !this.enabled ||
      this.disposed
    ) {
      return;
    }
    this.loadingStarted = true;
    void this.ingest();
  }

  private async ingest(): Promise<void> {
    const watch = this.watch;
    // The slug, the stream ID, hints and the views' signed playlist URLs,
    // which the backend uses only in memory to download this lecture:
    // never downloads, cookies or session data.
    const result = await sendBackgroundMessage({
      type: "ingest",
      course_slug: this.ref.courseSlug,
      tum_stream_id: this.ref.tumStreamId,
      title: watch?.title ?? null,
      duration_sec: watch?.durationSec ?? null,
      silences: watch?.silences ?? null,
      playlist_urls: watch?.playlistUrls ?? null,
    });
    if (this.disposed) {
      return;
    }
    if (!result.ok) {
      this.handleLoadFailure(result.error, result.status, () => this.ingest());
      return;
    }
    this.loadError = null;
    this.retryDelayMs = RETRY_INITIAL_MS;
    await this.fetchQuizData();
  }

  private async fetchQuizData(): Promise<void> {
    const result = await sendBackgroundMessage({
      type: "getQuizData",
      tum_stream_id: this.ref.tumStreamId,
    });
    if (this.disposed) {
      return;
    }
    if (!result.ok) {
      if (result.status === 404) {
        // The backend forgot the lecture (e.g. a fresh database): ingest
        // it again.
        this.setTimer(() => void this.ingest(), this.nextRetryDelay());
        return;
      }
      this.handleLoadFailure(result.error, result.status, () =>
        this.fetchQuizData(),
      );
      return;
    }
    const previous = this.quizData;
    this.quizData = result.data;
    this.store.set({ quizData: result.data });
    this.loadError = null;
    this.retryDelayMs = RETRY_INITIAL_MS;
    this.updateLectureInfo();
    this.replan();

    if (!isStillProcessing(result.data.status)) {
      return;
    }
    // Questions arrive chunk by chunk: keep polling with a growing delay.
    if (
      previous &&
      result.data.processed_until_sec > previous.processed_until_sec
    ) {
      this.pollDelayMs = POLL_AFTER_PROGRESS_MS;
    }
    const delay = this.pollDelayMs;
    this.pollDelayMs = Math.min(POLL_MAX_MS, delay * POLL_BACKOFF);
    this.setTimer(() => void this.fetchQuizData(), delay);
  }

  private handleLoadFailure(
    message: string,
    status: number | undefined,
    retry: () => Promise<void>,
  ): void {
    const kind = loadFailurePhase(status);
    this.loadError = { kind, message };
    if (kind === "course_not_enabled") {
      this.stopForDisabledCourse();
    } else if (kind === "offline") {
      this.setTimer(() => void retry(), this.nextRetryDelay());
    }
    // "failed": TUM Live doesn't know the recording, or the request was
    // refused. Asking again won't help.
  }

  /**
   * The lecturer hasn't enabled quizzes for this course, or turned them off
   * while the lecture was still processing. Nothing is planned any more, so
   * the video is never paused, and the backend isn't asked again on this page
   * (a reload does). A quiz the extension had opened goes away and the video
   * it paused plays on; the lecture summary keeps the student's own answers.
   */
  private stopForDisabledCourse(): void {
    this.quizData = null;
    this.plan = [];
    this.publishMarkers();
    this.clearPreciseTimer();
    this.store.set({ courseNotEnabled: true });
    if (this.store.get().quiz) {
      const ended = this.player.player?.video.ended ?? false;
      this.closeQuiz({ resume: !ended });
    }
  }

  private nextRetryDelay(): number {
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(RETRY_MAX_MS, delay * 2);
    return delay;
  }

  private updateLectureInfo(): void {
    const current = this.store.get().lecture;
    if (!current) {
      return;
    }
    this.store.set({
      lecture: {
        ...current,
        title: this.watch?.title ?? this.quizData?.title ?? null,
        startOffsetSec: this.startOffsetSec,
      },
    });
  }

  // ---------------------------------------------------------------------
  // Settings, session and the plan

  private applySettings(settings: Settings): void {
    if (this.disposed) {
      return;
    }
    this.settings = settings;
    this.store.set({
      shareAnonymousStats: settings.shareAnonymousStats,
      quizzesEnabled: this.enabled,
    });
    if (!this.enabled) {
      // Turned off for this lecture: the open quiz goes away, the video
      // stays paused until the student plays it.
      if (this.store.get().quiz) {
        this.closeQuiz({ resume: false });
      }
    } else {
      this.ensureLoading();
    }
    this.replan();
  }

  private applySession(session: LectureSession): void {
    if (this.disposed) {
      return;
    }
    // Blocks are only ever added, so losing them means the quizzes were
    // started over, here, from the popup or in another tab.
    if (this.session.blocks.length > 0 && session.blocks.length === 0) {
      this.forgetClosedQuizzes();
    }
    this.session = session;
    this.store.set({ session });
    this.replan();
  }

  private replan(): void {
    this.plan = this.computePlan();
    this.publishMarkers();
  }

  private computePlan(): PlannedQuiz[] {
    const data = this.quizData;
    const settings = this.settings;
    if (!data || !settings) {
      return [];
    }
    const video = this.player.player?.video;
    const playerEnd =
      video && Number.isFinite(video.duration)
        ? video.duration + this.startOffsetSec
        : null;
    return planQuizzes({
      breakSlots: data.break_slots,
      questions: data.questions,
      speechStartSec: data.speech_start_sec,
      speechEndSec: data.speech_end_sec ?? data.duration_sec ?? playerEnd,
      processedUntilSec: data.processed_until_sec,
      fullyProcessed: data.status === "completed",
      frequency: frequencyOf(settings),
      questionsPerQuiz: settings.questionsPerQuiz,
      blocks: this.session.blocks,
      answeredQuestionIds: new Set(Object.keys(this.session.answers)),
    });
  }

  /** Plan entries that may still pause the video on this page. */
  private triggerablePlan(): PlannedQuiz[] {
    return this.plan.filter((quiz) => !this.closedBlocks.has(quiz.blockId));
  }

  /** Shows the plan on the progress bar (see `progress-markers.ts`): every
   * quiz while quizzes are on, upcoming while it can still pause the video,
   * otherwise with how its block went. */
  private publishMarkers(): void {
    const upcoming = new Set(
      upcomingQuizzes(this.triggerablePlan()).map((quiz) => quiz.blockId),
    );
    const offset = this.startOffsetSec;
    const markers: QuizMarker[] = this.enabled
      ? this.plan.map((quiz) => ({
          atSec: quiz.timeSec - offset,
          state: upcoming.has(quiz.blockId)
            ? "upcoming"
            : blockOutcome(this.session, quiz.questionIds),
        }))
      : [];
    if (!sameMarkers(this.store.get().quizMarkers, markers)) {
      this.store.set({ quizMarkers: markers });
    }
  }

  // ---------------------------------------------------------------------
  // Player

  private onPlayerChange(player: PlayerRef | null): void {
    this.playback.reset();
    this.clearPreciseTimer();
    if (!player) {
      return;
    }
    this.playback.setPlaybackRate(player.video.playbackRate);
    if (this.coversPlayer) {
      // A remounted player must not play behind an open quiz.
      this.player.pauseAll();
    }
    this.replan();
  }

  private onMediaEvent(name: MediaEventName, video: HTMLVideoElement): void {
    if (this.disposed) {
      return;
    }
    switch (name) {
      case "seeking":
        this.seekCount += 1;
        this.playback.markSeek();
        this.clearPreciseTimer();
        return;
      case "ratechange":
        this.playback.setPlaybackRate(video.playbackRate);
        return;
      case "loadedmetadata":
        this.replan();
        return;
      case "play":
        this.onPlay();
        return;
      case "timeupdate":
        this.onTimeUpdate(video);
        return;
      case "ended":
        this.onEnded(video);
        return;
      case "seeked":
      case "pause":
        return;
    }
  }

  private onPlay(): void {
    const { quiz, summaryOpen, summaryRewatching } = this.store.get();
    if (quiz && !quiz.rewatching) {
      // The video never resumes while the student reads a quiz.
      this.player.pauseAll();
      return;
    }
    if (summaryOpen && !summaryRewatching && !quiz) {
      // The student chose to watch on: the summary steps aside.
      this.summaryPausedVideos = [];
      this.store.set({ summaryOpen: false });
    }
  }

  private onTimeUpdate(video: HTMLVideoElement): void {
    const step = this.playback.update(video.currentTime);
    if (!step) {
      return;
    }
    const quiz = this.store.get().quiz;
    if (quiz) {
      // Watching on after "Rewatch this part" until the quiz's own pause
      // point brings the student back to the quiz.
      if (
        quiz.rewatching &&
        quiz.resumeAtPlayerSec > step.fromSec &&
        quiz.resumeAtPlayerSec <= step.toSec + 0.05
      ) {
        this.backToQuiz();
      }
      return;
    }
    // Rewatching from the summary, a quiz not taken yet still pauses the
    // video; it closes the summary (see `openQuiz`).
    if (this.summaryOnScreen || !this.enabled) {
      return;
    }
    const offset = this.startOffsetSec;
    const crossed = quizCrossed(
      this.triggerablePlan(),
      step.fromSec + offset,
      step.toSec + offset,
    );
    if (crossed) {
      this.openQuiz(crossed, video.currentTime);
      return;
    }
    this.schedulePrecisePause(video);
  }

  /** Arms a timer for a pause point a moment ahead, so the video stops right
   * on the break. The regular `timeupdate` check stays as the fallback. */
  private schedulePrecisePause(video: HTMLVideoElement): void {
    this.clearPreciseTimer();
    const offset = this.startOffsetSec;
    const now = video.currentTime;
    const next = nextQuizAfter(this.triggerablePlan(), now + offset);
    if (!next || video.paused) {
      return;
    }
    const rate = video.playbackRate > 0 ? video.playbackRate : 1;
    const delayMs = ((next.timeSec - offset - now) / rate) * 1000;
    if (delayMs > PRECISE_PAUSE_WINDOW_MS) {
      return;
    }
    const seeks = this.seekCount;
    this.preciseTimer = setTimeout(
      () => {
        this.preciseTimer = null;
        if (
          this.disposed ||
          seeks !== this.seekCount ||
          video.paused ||
          video.seeking ||
          this.store.get().quiz ||
          this.summaryOnScreen ||
          !this.enabled
        ) {
          return;
        }
        const pointSec = next.timeSec - offset;
        const position = video.currentTime;
        if (position >= pointSec - 0.2 && position - pointSec < 1) {
          this.openQuiz(next, position);
        }
      },
      Math.max(0, delayMs),
    );
  }

  private clearPreciseTimer(): void {
    if (this.preciseTimer !== null) {
      clearTimeout(this.preciseTimer);
      this.preciseTimer = null;
    }
  }

  private onEnded(video: HTMLVideoElement): void {
    if (this.store.get().quiz || this.summaryOnScreen) {
      return;
    }
    const step = this.playback.ended(video.duration);
    if (step && this.enabled) {
      const offset = this.startOffsetSec;
      const crossed = quizCrossed(
        this.triggerablePlan(),
        step.fromSec + offset,
        step.toSec + offset,
      );
      if (crossed) {
        this.openQuiz(crossed, video.currentTime);
        return;
      }
    }
    if (this.store.get().summaryRewatching) {
      // Rewatched to the end: the summary comes back by itself.
      this.backToSummary();
      return;
    }
    this.openSummaryAtEnd();
  }

  // ---------------------------------------------------------------------
  // Quiz flow

  private openQuiz(planned: PlannedQuiz, playerSec: number): void {
    if (this.store.get().quiz || !this.quizData) {
      return;
    }
    const byId = new Map(this.quizData.questions.map((q) => [q.id, q]));
    const questions = planned.questionIds.flatMap((id) => {
      const question = byId.get(id);
      return question ? [question] : [];
    });
    if (questions.length === 0) {
      return;
    }
    if (this.store.get().summaryRewatching) {
      // The rewatch reached a quiz: the quiz takes over from the summary.
      this.closeSummary();
    }
    this.clearPreciseTimer();
    this.pausedVideos = this.player.pauseAll();

    const previousResults = new Map<string, QuestionResult>();
    for (const question of questions) {
      const answer = this.session.answers[question.id];
      if (answer) {
        previousResults.set(
          question.id,
          answer.skipped ? "skipped" : answer.isCorrect ? "correct" : "wrong",
        );
      }
    }
    const flow = startQuizFlow({
      blockId: planned.blockId,
      breakSlotId: planned.breakSlotId,
      triggerTimeSec: planned.timeSec,
      resumeAtPlayerSec: playerSec,
      questions,
      previousResults,
    });
    this.setQuiz(flow, true);
    void startQuizBlock(this.ref.tumStreamId, {
      id: planned.blockId,
      breakSlotId: planned.breakSlotId,
      triggerTimeSec: planned.timeSec,
      questionIds: questions.map((q) => q.id),
    }).then(
      (session) => this.applySession(session),
      (error: unknown) => console.error("Could not save the quiz:", error),
    );
  }

  private setQuiz(quiz: QuizFlowState | null, focus = false): void {
    this.store.set((state) => ({
      quiz,
      focusKey: focus ? state.focusKey + 1 : state.focusKey,
    }));
  }

  answer(displayIndex: number): void {
    const quiz = this.store.get().quiz;
    if (!quiz) {
      return;
    }
    const result = answerQuestion(quiz, displayIndex);
    if (!result) {
      return;
    }
    this.setQuiz(result.state);
    void this.saveAnswer(quiz.blockId, result.outcome);
  }

  private async saveAnswer(
    blockId: string,
    outcome: AnswerOutcome,
  ): Promise<void> {
    try {
      const { session, isFirstAnswer } = await recordAnswer(
        this.ref.tumStreamId,
        {
          questionId: outcome.questionId,
          blockId,
          selectedOptionIndex: outcome.selectedOptionIndex,
          isCorrect: outcome.isCorrect,
          skipped: false,
          rewatchedBeforeAnswer: outcome.rewatchedBeforeAnswer,
        },
      );
      this.applySession(session);
      if (isFirstAnswer) {
        this.shareAttempt(outcome.questionId, {
          selected_option_index: outcome.selectedOptionIndex,
          is_correct: outcome.isCorrect,
          rewatched_before_answer: outcome.rewatchedBeforeAnswer,
          skipped: false,
        });
      }
      if (!outcome.isCorrect) {
        void this.prepareRephrase(outcome.questionId);
      }
    } catch (error) {
      console.error("Could not save the answer:", error);
    }
  }

  /** Sends the first attempt to the lecturer's anonymous stats, only when
   * the student shares them (the background script checks again and adds
   * the dedup key). */
  private shareAttempt(
    questionId: string,
    attempt: {
      selected_option_index: number | null;
      is_correct: boolean;
      rewatched_before_answer: boolean;
      skipped: boolean;
    },
  ): void {
    if (!this.settings?.shareAnonymousStats) {
      return;
    }
    void sendBackgroundMessage({
      type: "submitAttempt",
      question_id: questionId,
      attempt,
    }).then((result) => {
      if (!result.ok) {
        console.warn("Could not share the anonymous answer:", result.error);
      }
    });
  }

  /** Stores a vote and sends it to the lecturer, only while "Share anonymous
   * stats" is on (the buttons are hidden otherwise). */
  submitFeedback(questionId: string, feedback: FeedbackPayload): void {
    if (!this.settings?.shareAnonymousStats) {
      return;
    }
    const reason = feedback.vote === "down" ? (feedback.reason ?? null) : null;
    const trimmedComment =
      feedback.vote === "down" && feedback.comment
        ? feedback.comment.trim() || null
        : null;
    void recordQuestionFeedback(this.ref.tumStreamId, {
      questionId,
      vote: feedback.vote,
      reason,
      comment: trimmedComment,
    }).then(
      (session) => this.applySession(session),
      (error: unknown) => console.error("Could not save feedback:", error),
    );
    void sendBackgroundMessage({
      type: "submitFeedback",
      question_id: questionId,
      feedback: {
        vote: feedback.vote,
        reason,
        comment: trimmedComment,
      },
    }).then((result) => {
      if (!result.ok) {
        console.warn("Could not send question feedback:", result.error);
      }
    });
  }

  /** Takes a vote back, here and on the server. Always allowed, also after
   * turning "Share anonymous stats" off. */
  clearFeedback(questionId: string): void {
    void clearQuestionFeedback(this.ref.tumStreamId, questionId).then(
      (session) => this.applySession(session),
      (error: unknown) => console.error("Could not clear feedback:", error),
    );
    void sendBackgroundMessage({
      type: "deleteFeedback",
      question_id: questionId,
    }).then((result) => {
      if (!result.ok) {
        console.warn("Could not clear question feedback:", result.error);
      }
    });
  }

  /** Asks the backend for a freshly worded variant of a wrongly answered
   * question, kept for "Retry mistakes" in the lecture summary. */
  private async prepareRephrase(questionId: string): Promise<void> {
    if (this.session.rephrases[questionId]) {
      return;
    }
    const result = await sendBackgroundMessage({
      type: "rephraseQuestion",
      question_id: questionId,
    });
    if (this.disposed) {
      return;
    }
    if (!result.ok) {
      console.warn("Could not prepare a rephrased question:", result.error);
      return;
    }
    try {
      this.applySession(await storeRephrase(this.ref.tumStreamId, result.data));
    } catch (error) {
      console.error("Could not save the rephrased question:", error);
    }
  }

  next(): void {
    const quiz = this.store.get().quiz;
    if (quiz) {
      this.setQuiz(nextQuestion(quiz), true);
    }
  }

  rewatch(): void {
    const quiz = this.store.get().quiz;
    if (!quiz) {
      return;
    }
    const next = beginRewatch(quiz);
    const question = next.questions[next.index];
    if (next === quiz || !question) {
      return;
    }
    this.setQuiz(next);
    this.player.seek(question.answer_timestamp_sec - this.startOffsetSec);
    this.player.play(this.pausedVideos);
    this.player.player?.container.focus({ preventScroll: true });
  }

  backToQuiz(): void {
    const quiz = this.store.get().quiz;
    if (!quiz?.rewatching) {
      return;
    }
    const playing = this.player.pauseAll();
    this.pausedVideos = [...new Set([...this.pausedVideos, ...playing])];
    this.player.seek(quiz.resumeAtPlayerSec);
    this.setQuiz(endRewatch(quiz, Math.random), true);
  }

  skip(): void {
    const quiz = this.store.get().quiz;
    if (!quiz) {
      return;
    }
    if (quiz.phase === "summary") {
      this.continueWatching();
      return;
    }
    const { skippedQuestionIds } = skipQuiz(quiz);
    const ended = this.player.player?.video.ended ?? false;
    this.closeQuiz({ resume: !ended });
    void this.saveSkips(quiz.blockId, skippedQuestionIds).then(() => {
      if (ended) {
        this.openSummaryAtEnd();
      }
    });
  }

  private async saveSkips(
    blockId: string,
    questionIds: readonly string[],
  ): Promise<void> {
    // One write per question: the quizzes may start over in between.
    const resets = this.resetCount;
    try {
      for (const questionId of questionIds) {
        if (resets !== this.resetCount) {
          return;
        }
        const { session, isFirstAnswer } = await recordAnswer(
          this.ref.tumStreamId,
          {
            questionId,
            blockId,
            selectedOptionIndex: null,
            isCorrect: false,
            skipped: true,
            rewatchedBeforeAnswer: false,
          },
        );
        this.applySession(session);
        if (isFirstAnswer) {
          this.shareAttempt(questionId, {
            selected_option_index: null,
            is_correct: false,
            rewatched_before_answer: false,
            skipped: true,
          });
        }
      }
      this.applySession(await finishQuizBlock(this.ref.tumStreamId, blockId));
    } catch (error) {
      console.error("Could not save the skipped quiz:", error);
    }
  }

  continueWatching(): void {
    const quiz = this.store.get().quiz;
    if (!quiz) {
      return;
    }
    const ended = this.player.player?.video.ended ?? false;
    this.closeQuiz({ resume: !ended });
    void finishQuizBlock(this.ref.tumStreamId, quiz.blockId).then(
      (session) => {
        this.applySession(session);
        if (ended) {
          this.openSummaryAtEnd();
        }
      },
      (error: unknown) => console.error("Could not save the quiz:", error),
    );
  }

  private closeQuiz({ resume }: { resume: boolean }): void {
    const quiz = this.store.get().quiz;
    if (!quiz) {
      return;
    }
    this.closedBlocks.add(quiz.blockId);
    this.setQuiz(null);
    this.publishMarkers();
    const paused = this.pausedVideos;
    this.pausedVideos = [];
    this.player.player?.container.focus({ preventScroll: true });
    if (resume) {
      this.player.play(paused);
    }
  }

  seekToRecording(recordingSec: number): void {
    this.player.seek(recordingSec - this.startOffsetSec);
  }

  // ---------------------------------------------------------------------
  // Starting the quizzes over

  /**
   * "Start quizzes over" in the lecture summary and the popup: forgets this
   * lecture's quiz progress, so every quiz pauses the video again when the
   * student watches past it. The popup asks this page instead of writing
   * itself, so the reset queues behind this page's pending writes; a skipped
   * quiz still being saved stops at the reset (see {@link saveSkips}).
   * Rejects when the progress could not be deleted.
   */
  async resetProgress(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.forgetClosedQuizzes();
    this.applySession(await resetQuizProgress(this.ref.tumStreamId));
  }

  /** The open quiz goes away (the video stays where it is, paused), the
   * quizzes closed on this page may pause the video again and saves that
   * started before stop. */
  private forgetClosedQuizzes(): void {
    this.resetCount += 1;
    if (this.store.get().quiz) {
      this.closeQuiz({ resume: false });
    }
    this.closedBlocks.clear();
  }

  /** "Watch from the start" after starting the quizzes over: closes the
   * summary and plays the recording from the beginning. */
  watchFromStart(): void {
    this.summaryPausedVideos = [];
    this.store.set((state) => ({
      summaryOpen: false,
      summaryRewatching: false,
      focusKey: state.focusKey + 1,
    }));
    this.playFrom(0);
  }

  /** Plays every player from a position, ended ones included. */
  private playFrom(playerSec: number): void {
    this.player.seek(playerSec);
    // Not `player.play()`: it leaves ended videos alone, and at the end of
    // the recording they all have ended.
    for (const video of this.player.allVideos()) {
      video.play().catch(() => undefined);
    }
    this.player.player?.container.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------------
  // Lecture summary

  /** Opens the lecture summary ("Open Lecture Summary" in the popup).
   * Returns false while the lecture isn't loaded yet. */
  openSummary(): boolean {
    if (this.disposed || !this.player.player) {
      return false;
    }
    if (this.store.get().summaryRewatching) {
      this.backToSummary();
    } else if (!this.store.get().summaryOpen) {
      this.summaryPausedVideos = this.store.get().quiz
        ? []
        : this.player.pauseAll();
      this.store.set((state) => ({
        summaryOpen: true,
        focusKey: state.focusKey + 1,
      }));
    }
    return true;
  }

  closeSummary(): void {
    if (!this.store.get().summaryOpen) {
      return;
    }
    const paused = this.summaryPausedVideos;
    this.summaryPausedVideos = [];
    this.store.set((state) => ({
      summaryOpen: false,
      summaryRewatching: false,
      focusKey: state.focusKey + 1,
    }));
    if (this.store.get().quiz) {
      return;
    }
    this.player.player?.container.focus({ preventScroll: true });
    if (paused.length > 0) {
      this.player.play(paused);
    }
  }

  /**
   * "Rewatch at" inside the summary's retry, practice or review: the
   * summary steps aside (staying mounted, so a round keeps its place) and
   * the lecture plays from there until "Back to …", or the end of the
   * recording, brings the summary back. Over an open quiz the summary just
   * closes, since the quiz takes the player back.
   */
  rewatchFromSummary(recordingSec: number): void {
    const { summaryOpen, summaryRewatching, quiz } = this.store.get();
    if (!summaryOpen || summaryRewatching) {
      return;
    }
    if (quiz) {
      this.seekToRecording(recordingSec);
      this.closeSummary();
      return;
    }
    // The videos play now; nothing is left to resume on close.
    this.summaryPausedVideos = [];
    this.store.set({ summaryRewatching: true });
    this.playFrom(recordingSec - this.startOffsetSec);
  }

  backToSummary(): void {
    if (!this.store.get().summaryRewatching) {
      return;
    }
    // Paused like when the summary opens, so closing it plays on from here.
    this.summaryPausedVideos = this.player.pauseAll();
    this.store.set((state) => ({
      summaryRewatching: false,
      focusKey: state.focusKey + 1,
    }));
  }

  /** At the end of the recording the summary opens by itself, once per
   * lecture, when the student answered anything. */
  private openSummaryAtEnd(): void {
    if (
      this.session.summaryShownAt !== null ||
      Object.keys(this.session.answers).length === 0
    ) {
      return;
    }
    if (this.openSummary()) {
      void markSummaryShown(this.ref.tumStreamId).then(
        (session) => this.applySession(session),
        (error: unknown) => console.error("Could not save progress:", error),
      );
    }
  }

  // ---------------------------------------------------------------------
  // Keyboard shortcuts from outside the overlay (see keyboard-guard.ts)

  /** Whether an overlay that owns the keyboard is on screen. */
  get ownsKeyboard(): boolean {
    return this.coversPlayer;
  }

  /** A quiz or the summary is on screen over the player (not waiting
   * behind a "Back to …" pill while the student rewatches). */
  private get coversPlayer(): boolean {
    const quiz = this.store.get().quiz;
    return this.summaryOnScreen || (quiz !== null && !quiz.rewatching);
  }

  /** The summary is open and not stepped aside for rewatching. */
  private get summaryOnScreen(): boolean {
    const { summaryOpen, summaryRewatching } = this.store.get();
    return summaryOpen && !summaryRewatching;
  }

  handleEnterKey(): void {
    const { quiz, summaryOpen } = this.store.get();
    if (summaryOpen || !quiz) {
      this.store.set((state) => ({ focusKey: state.focusKey + 1 }));
      return;
    }
    if (quiz.phase === "feedback") {
      this.next();
    } else if (quiz.phase === "summary") {
      this.continueWatching();
    } else {
      this.setQuiz(quiz, true);
    }
  }

  handleEscapeKey(): void {
    if (this.store.get().summaryOpen) {
      this.closeSummary();
    } else {
      this.skip();
    }
  }

  // ---------------------------------------------------------------------
  // Popup status

  snapshot(): LectureStatusSnapshot {
    const data = this.quizData;
    const error = this.loadError;
    const video = this.player.player?.video;
    const offset = this.startOffsetSec;
    const position = video ? video.currentTime + offset : offset;
    const next =
      this.enabled && data
        ? nextQuizAfter(this.triggerablePlan(), position)
        : null;
    let phase: LectureStatusSnapshot["phase"];
    let message: string | null = null;
    if (data) {
      phase = phaseFromQuizData(data);
      message = data.status === "failed" ? data.error_message : null;
    } else if (error) {
      phase = error.kind;
      message = error.message;
    } else {
      phase = "loading";
    }
    return {
      tumStreamId: this.ref.tumStreamId,
      courseSlug: this.ref.courseSlug,
      courseName: this.watch?.courseName ?? null,
      title: this.watch?.title ?? data?.title ?? null,
      phase,
      backendStatus: data?.status ?? null,
      message,
      processedUntilSec: data?.processed_until_sec ?? 0,
      speechEndSec: data?.speech_end_sec ?? null,
      questionCount: data?.questions.length ?? 0,
      finishedBlocks: this.session.blocks.filter(
        (block) => block.status === "finished",
      ).length,
      nextQuizAtSec: next ? Math.max(0, next.timeSec - offset) : null,
      score: computeLectureScore(this.session),
    };
  }
}

function sameMarkers(
  a: readonly QuizMarker[],
  b: readonly QuizMarker[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (marker, i) =>
        marker.atSec === b[i]!.atSec && marker.state === b[i]!.state,
    )
  );
}
