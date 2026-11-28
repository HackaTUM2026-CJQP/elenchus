/**
 * "Explain what just happened": when the student pauses the video
 * themselves, a pill offers an AI explanation of the last ~3 minutes. The
 * panel asks the background script (`explainPause`) with the pause position
 * and, when the browser allows reading it, the paused frame; follow-up
 * questions carry the conversation so far. Playing the video closes the
 * panel and forgets the conversation.
 *
 * Kept apart from the lecture controller: it only reads the shared content
 * state (quiz, summary, start offset) and follows the same player.
 */
import {
  applyError,
  applyReply,
  askFollowUp,
  buildExplainRequest,
  retry,
  startConversation,
  type ExplainConversation,
} from "@/lib/explain/conversation";
import { captureVideoFrame } from "@/lib/explain/frame";
import {
  canExplainPause,
  isSameSpot,
  PILL_SHOW_DELAY_MS,
} from "@/lib/explain/pause";
import { sendBackgroundMessage } from "@/lib/messaging";
import {
  getSettings,
  isQuizEnabledForLecture,
  watchSettings,
  type Settings,
} from "@/lib/settings";
import type { RecordingRef } from "@/lib/tum-live";

import type { MediaEventName, PlayerTracker } from "../player";
import type { ContentState, Store } from "../store";

export interface ExplainUiState {
  /** The "Explain what just happened" pill is offered. */
  pillVisible: boolean;
  /** The open panel's conversation (null: the panel is closed). */
  panel: ExplainConversation | null;
  /** Changes whenever the panel should take the keyboard focus. */
  focusKey: number;
}

export const initialExplainUiState: ExplainUiState = {
  pillVisible: false,
  panel: null,
  focusKey: 0,
};

/** What the pill and the panel can ask for. */
export interface ExplainActions {
  open(): void;
  close(): void;
  /** Sends a follow-up question; false when it can't be sent now. */
  ask(text: string): boolean;
  retry(): void;
}

export class ExplainController implements ExplainActions {
  private disposed = false;
  private readonly cleanups: (() => void)[] = [];
  private settings: Settings | null = null;
  /** The student paused the video (not the extension, not the end). */
  private manualPause = false;
  private showTimer: ReturnType<typeof setTimeout> | null = null;
  /** Kept while the video stays paused at the same spot, so closing and
   * reopening the panel doesn't ask again. */
  private conversation: ExplainConversation | null = null;
  private frame: string | null = null;
  /** Answers to older requests are dropped. */
  private requestSeq = 0;

  constructor(
    private readonly ref: RecordingRef,
    private readonly content: Store<ContentState>,
    private readonly player: PlayerTracker,
    private readonly ui: Store<ExplainUiState>,
  ) {}

  start(): void {
    this.cleanups.push(
      watchSettings((settings) => {
        this.settings = settings;
        this.sync();
      }),
      this.player.subscribe({
        onPlayerChange: () => this.reset(),
        onMediaEvent: (name) => this.onMediaEvent(name),
      }),
      this.content.subscribe(() => this.sync()),
    );
    getSettings().then(
      (settings) => {
        if (!this.disposed) {
          this.settings ??= settings;
          this.sync();
        }
      },
      (error: unknown) => console.error("Could not read the settings:", error),
    );
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.clearShowTimer();
    this.requestSeq += 1;
    this.cleanups.splice(0).forEach((cleanup) => cleanup());
    this.ui.set({ pillVisible: false, panel: null });
  }

  // ---------------------------------------------------------------------
  // Player and page state

  private onMediaEvent(name: MediaEventName): void {
    if (this.disposed) {
      return;
    }
    switch (name) {
      case "pause":
        // Wait a moment: scrubbing the progress bar pauses and plays again.
        this.clearShowTimer();
        this.showTimer = setTimeout(() => {
          this.showTimer = null;
          this.manualPause = this.canExplain();
          this.sync();
        }, PILL_SHOW_DELAY_MS);
        return;
      case "play":
      case "ended":
        this.reset();
        return;
      case "seeking":
      case "seeked":
        this.sync();
        return;
      default:
        return;
    }
  }

  private get enabled(): boolean {
    return (
      this.settings !== null &&
      isQuizEnabledForLecture(this.settings, this.ref.tumStreamId)
    );
  }

  private get startOffsetSec(): number {
    return this.content.get().lecture?.startOffsetSec ?? 0;
  }

  /** Whether the paused video may be explained now; `ignoreSeeking` keeps an
   * open panel while the student moves the paused video. */
  private canExplain(ignoreSeeking = false): boolean {
    const { quiz, summaryOpen, lecture, courseNotEnabled } = this.content.get();
    const video = this.player.player?.video;
    return (
      lecture !== null &&
      canExplainPause({
        // The backend refuses explanations for a course without quizzes.
        enabled: this.enabled && !courseNotEnabled,
        quizActive: quiz !== null,
        summaryOpen,
        video: video
          ? {
              paused: video.paused,
              ended: video.ended,
              seeking: ignoreSeeking ? false : video.seeking,
              currentTime: video.currentTime,
              duration: video.duration,
            }
          : null,
      })
    );
  }

  /** Brings the pill and the panel in line with the page. */
  private sync(): void {
    if (this.disposed) {
      return;
    }
    const { panel, pillVisible } = this.ui.get();
    if (panel && !(this.manualPause && this.canExplain(true))) {
      // A quiz or the summary took over, or the lecture was turned off.
      this.ui.set({ panel: null, pillVisible: false });
      return;
    }
    const showPill = !panel && this.manualPause && this.canExplain();
    if (showPill !== pillVisible) {
      this.ui.set({ pillVisible: showPill });
    }
  }

  /** Playback resumed, ended or the player changed: the pill and the panel
   * go away and the conversation is forgotten. */
  private reset(): void {
    this.clearShowTimer();
    this.manualPause = false;
    this.conversation = null;
    this.frame = null;
    this.requestSeq += 1;
    const { panel, pillVisible } = this.ui.get();
    if (panel || pillVisible) {
      this.ui.set({ panel: null, pillVisible: false });
    }
  }

  private clearShowTimer(): void {
    if (this.showTimer !== null) {
      clearTimeout(this.showTimer);
      this.showTimer = null;
    }
  }

  // ---------------------------------------------------------------------
  // Actions

  open(): void {
    const video = this.player.player?.video;
    if (this.disposed || !video || !this.manualPause || !this.canExplain()) {
      return;
    }
    const position = video.currentTime;
    const previous = this.conversation;
    if (!previous || !isSameSpot(previous.anchorPlayerSec, position)) {
      this.requestSeq += 1;
      this.conversation = startConversation(position, this.startOffsetSec);
      // Without a frame when the cross-origin video can't be read.
      this.frame = captureVideoFrame(video);
      void this.request();
    }
    this.ui.set((state) => ({
      panel: this.conversation,
      pillVisible: false,
      focusKey: state.focusKey + 1,
    }));
  }

  close(): void {
    if (!this.ui.get().panel) {
      return;
    }
    this.ui.set({ panel: null });
    this.sync();
    // Back on the player, so Space resumes the video.
    this.player.player?.container.focus({ preventScroll: true });
  }

  ask(text: string): boolean {
    const current = this.conversation;
    const next = current ? askFollowUp(current, text) : null;
    if (!next || !this.ui.get().panel) {
      return false;
    }
    this.setConversation(next);
    void this.request();
    return true;
  }

  retry(): void {
    const current = this.conversation;
    const next = current ? retry(current) : null;
    if (!next) {
      return;
    }
    this.setConversation(next);
    void this.request();
  }

  private setConversation(conversation: ExplainConversation): void {
    this.conversation = conversation;
    if (this.ui.get().panel) {
      this.ui.set({ panel: conversation });
    }
  }

  /** Asks for the answer the conversation waits for. */
  private async request(): Promise<void> {
    const conversation = this.conversation;
    if (!conversation || conversation.status !== "loading") {
      return;
    }
    const seq = ++this.requestSeq;
    const result = await sendBackgroundMessage({
      type: "explainPause",
      tum_stream_id: this.ref.tumStreamId,
      request: buildExplainRequest(conversation, this.frame),
    });
    if (
      this.disposed ||
      seq !== this.requestSeq ||
      this.conversation !== conversation
    ) {
      return;
    }
    this.setConversation(
      result.ok
        ? applyReply(conversation, result.data)
        : applyError(conversation, result.error, result.status),
    );
  }
}
