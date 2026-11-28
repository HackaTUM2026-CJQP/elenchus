/**
 * Messages from the popup to the content script of the active tab
 * (`browser.tabs.sendMessage`). The popup asks for the lecture's status and
 * live score, and asks the page to open the lecture summary or to start the
 * quizzes over. The content script answers with {@link listenForTabMessages};
 * answers use the same {@link MessageResult} envelope as the background
 * script.
 */
import type { LecturePageStatus } from "@/lib/lecture-status";
import {
  describeError,
  failure,
  isMessageResult,
  isRecord,
  respondWith,
  type MessageResult,
} from "@/lib/messaging";

export interface GetLectureStatusMessage {
  type: "getLectureStatus";
}

export interface OpenLectureSummaryMessage {
  type: "openLectureSummary";
}

/** "Start quizzes over": the page forgets the lecture's quiz progress, so
 * its own writes (an answer still being saved) can't undo the reset. */
export interface ResetQuizProgressMessage {
  type: "resetQuizProgress";
  /** The lecture the popup showed; the page resets only that one. */
  tumStreamId: number;
}

export type TabMessage =
  | GetLectureStatusMessage
  | OpenLectureSummaryMessage
  | ResetQuizProgressMessage;

export type TabMessageType = TabMessage["type"];

export interface TabResponses {
  getLectureStatus: LecturePageStatus;
  /** `opened` is false when the page has no lecture to summarize. */
  openLectureSummary: { opened: boolean };
  /** `reset` is false when the page no longer shows that lecture; an error
   * when the progress could not be deleted. */
  resetQuizProgress: { reset: boolean };
}

const TAB_MESSAGE_TYPES: readonly TabMessageType[] = [
  "getLectureStatus",
  "openLectureSummary",
  "resetQuizProgress",
];

export function isTabMessage(value: unknown): value is TabMessage {
  return (
    isRecord(value) &&
    typeof value.type === "string" &&
    (TAB_MESSAGE_TYPES as readonly string[]).includes(value.type)
  );
}

/**
 * Sends a message to the content script in a tab. Never throws: when no
 * content script listens (not a TUM Live page, or a page that was open
 * before the extension was installed) the result is an error.
 */
export async function sendTabMessage<M extends TabMessage>(
  tabId: number,
  message: M,
): Promise<MessageResult<TabResponses[M["type"]]>> {
  try {
    const answer: unknown = await browser.tabs.sendMessage(tabId, message);
    if (isMessageResult(answer)) {
      return answer as MessageResult<TabResponses[M["type"]]>;
    }
    return failure("The page did not answer.");
  } catch (error) {
    return failure(describeError(error));
  }
}

export type TabMessageHandlers = {
  [K in TabMessageType]: (
    message: Extract<TabMessage, { type: K }>,
  ) => TabResponses[K] | Promise<TabResponses[K]>;
};

/**
 * Answers the popup's messages in a content script. A handler returns the
 * data or throws (the error message is sent back). Returns a function that
 * stops listening, e.g. for `ctx.onInvalidated`.
 */
export function listenForTabMessages(handlers: TabMessageHandlers): () => void {
  const listener = (
    message: unknown,
    sender: Browser.runtime.MessageSender,
    sendResponse: (response: MessageResult<unknown>) => void,
  ): true | undefined => {
    if (!isTabMessage(message) || sender.id !== browser.runtime.id) {
      return undefined;
    }
    const handle = handlers[message.type] as (message: TabMessage) => unknown;
    return respondWith(sendResponse, async () => ({
      ok: true,
      data: await handle(message),
    }));
  };
  browser.runtime.onMessage.addListener(listener);
  return () => browser.runtime.onMessage.removeListener(listener);
}
