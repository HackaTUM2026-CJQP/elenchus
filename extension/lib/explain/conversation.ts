/**
 * The "Explain what just happened" conversation: the AI's explanation of
 * the minutes before the student paused, then follow-up questions about
 * them. Pure state transitions; the content script sends the requests.
 *
 * The backend is stateless, so every request carries the whole
 * conversation (within the backend's limits) and the pause position.
 */
import type {
  ChatMessageIn,
  ExplainOut,
  ExplainRequest,
} from "@/lib/api-client";

/** The backend accepts at most this many messages per request. */
export const MAX_REQUEST_MESSAGES = 40;
/** The backend accepts at most this many characters per message. */
export const MAX_MESSAGE_CHARS = 4000;
/** What the student may type into one follow-up question. */
export const MAX_QUESTION_CHARS = 1000;

export type ExplainRole = ChatMessageIn["role"];

export interface ExplainTurn {
  role: ExplainRole;
  content: string;
}

export type ExplainStatus = "loading" | "idle" | "error";

export interface ExplainConversation {
  /** Where the video was paused, in player seconds (what the student sees
   * on the player's clock). */
  anchorPlayerSec: number;
  /** The same position in recording seconds (what the backend expects). */
  anchorRecordingSec: number;
  turns: readonly ExplainTurn[];
  /** `loading`: waiting for the answer to the last request; `error`: it
   * failed and can be retried. */
  status: ExplainStatus;
  error: string | null;
  /** The part of the recording the backend explained, in recording
   * seconds (known after the first answer). */
  window: { startSec: number; endSec: number } | null;
}

/** A new conversation that waits for the initial explanation. */
export function startConversation(
  anchorPlayerSec: number,
  startOffsetSec: number,
): ExplainConversation {
  const player = Math.max(0, anchorPlayerSec);
  return {
    anchorPlayerSec: player,
    anchorRecordingSec: Math.max(0, player + startOffsetSec),
    turns: [],
    status: "loading",
    error: null,
    window: null,
  };
}

/**
 * The request for the conversation's pending answer: an empty message list
 * asks for the initial explanation, otherwise the conversation ends with the
 * student's question. Older turns are dropped beyond the backend's message
 * limit and long answers are cut to its length limit.
 */
export function buildExplainRequest(
  conversation: ExplainConversation,
  frameImageBase64: string | null,
): ExplainRequest {
  const messages = conversation.turns
    .slice(-MAX_REQUEST_MESSAGES)
    .map((turn) => ({
      role: turn.role,
      content: turn.content.trim().slice(0, MAX_MESSAGE_CHARS),
    }))
    .filter((turn) => turn.content.length > 0);
  return {
    current_time_sec: conversation.anchorRecordingSec,
    messages,
    frame_image_base64: frameImageBase64,
  };
}

/** Adds the backend's answer. */
export function applyReply(
  conversation: ExplainConversation,
  reply: ExplainOut,
): ExplainConversation {
  return {
    ...conversation,
    turns: [
      ...conversation.turns,
      { role: "assistant", content: reply.reply.trim() },
    ],
    status: "idle",
    error: null,
    window: conversation.window ?? {
      startSec: reply.window_start_sec,
      endSec: reply.window_end_sec,
    },
  };
}

/** Readable text for a failed request. */
export function describeExplainError(
  error: string,
  status: number | undefined,
): string {
  if (status === 404) {
    return "The quiz server doesn't know this lecture yet. Play on for a moment and try again.";
  }
  const message = error.trim();
  return message || "Could not explain this part of the lecture.";
}

/** Marks the pending request as failed; the student can retry it. */
export function applyError(
  conversation: ExplainConversation,
  error: string,
  status?: number,
): ExplainConversation {
  return {
    ...conversation,
    status: "error",
    error: describeExplainError(error, status),
  };
}

/** Sends the failed request again. */
export function retry(
  conversation: ExplainConversation,
): ExplainConversation | null {
  if (conversation.status !== "error") {
    return null;
  }
  return { ...conversation, status: "loading", error: null };
}

/** Normalizes what the student typed; null when nothing is left. */
export function normalizeQuestion(text: string): string | null {
  const question = text.trim().slice(0, MAX_QUESTION_CHARS).trim();
  return question.length > 0 ? question : null;
}

/**
 * Adds a follow-up question and waits for its answer. Returns null while
 * an answer is pending, before the initial explanation arrived, or when the
 * question is empty.
 */
export function askFollowUp(
  conversation: ExplainConversation,
  text: string,
): ExplainConversation | null {
  const question = normalizeQuestion(text);
  if (
    !question ||
    !canAskFollowUp(conversation) ||
    conversation.turns.length === 0
  ) {
    return null;
  }
  return {
    ...conversation,
    turns: [...conversation.turns, { role: "user", content: question }],
    status: "loading",
    error: null,
  };
}

/** Whether the follow-up input takes a question now. */
export function canAskFollowUp(conversation: ExplainConversation): boolean {
  return (
    conversation.status === "idle" &&
    conversation.turns.at(-1)?.role === "assistant"
  );
}
