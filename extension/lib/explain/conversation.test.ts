import { describe, expect, it } from "vitest";

import {
  applyError,
  applyReply,
  askFollowUp,
  buildExplainRequest,
  canAskFollowUp,
  MAX_MESSAGE_CHARS,
  MAX_QUESTION_CHARS,
  MAX_REQUEST_MESSAGES,
  normalizeQuestion,
  retry,
  startConversation,
  type ExplainConversation,
} from "./conversation";

const REPLY = {
  reply: "  The lecturer derived **Bayes' rule**.  ",
  window_start_sec: 420,
  window_end_sec: 600,
  language: "en" as const,
};

function explained(): ExplainConversation {
  return applyReply(startConversation(540, 60), REPLY);
}

describe("startConversation", () => {
  it("anchors the pause in player and recording seconds", () => {
    const conversation = startConversation(540, 60);
    expect(conversation).toMatchObject({
      anchorPlayerSec: 540,
      anchorRecordingSec: 600,
      turns: [],
      status: "loading",
      error: null,
      window: null,
    });
  });

  it("never sends a negative position", () => {
    expect(startConversation(-3, 0).anchorRecordingSec).toBe(0);
  });
});

describe("buildExplainRequest", () => {
  it("asks for the initial explanation with no messages and the frame", () => {
    expect(
      buildExplainRequest(
        startConversation(540, 60),
        "data:image/jpeg;base64,AAA",
      ),
    ).toEqual({
      current_time_sec: 600,
      messages: [],
      frame_image_base64: "data:image/jpeg;base64,AAA",
    });
  });

  it("sends the conversation ending with the question", () => {
    const asked = askFollowUp(explained(), "  Why divide by P(B)? ")!;
    expect(buildExplainRequest(asked, null)).toEqual({
      current_time_sec: 600,
      messages: [
        { role: "assistant", content: "The lecturer derived **Bayes' rule**." },
        { role: "user", content: "Why divide by P(B)?" },
      ],
      frame_image_base64: null,
    });
  });

  it("keeps within the backend's message limits", () => {
    const turns = Array.from({ length: 51 }, (_, index) => ({
      role: index % 2 === 0 ? ("assistant" as const) : ("user" as const),
      content: index === 49 ? "x".repeat(MAX_MESSAGE_CHARS + 50) : `m${index}`,
    }));
    const request = buildExplainRequest(
      { ...explained(), turns, status: "loading" },
      null,
    );
    expect(request.messages).toHaveLength(MAX_REQUEST_MESSAGES);
    expect(request.messages?.at(-1)).toEqual({
      role: "assistant",
      content: "m50",
    });
    expect(request.messages?.at(-2)?.content).toHaveLength(MAX_MESSAGE_CHARS);
  });
});

describe("replies and errors", () => {
  it("adds the trimmed reply and remembers the explained window", () => {
    const conversation = explained();
    expect(conversation.turns).toEqual([
      { role: "assistant", content: "The lecturer derived **Bayes' rule**." },
    ]);
    expect(conversation.status).toBe("idle");
    expect(conversation.window).toEqual({ startSec: 420, endSec: 600 });
  });

  it("keeps the first window for follow-ups", () => {
    const asked = askFollowUp(explained(), "And then?")!;
    const answered = applyReply(asked, {
      ...REPLY,
      window_start_sec: 1,
      window_end_sec: 2,
    });
    expect(answered.window).toEqual({ startSec: 420, endSec: 600 });
    expect(answered.turns).toHaveLength(3);
  });

  it("shows the backend's message and lets the student retry", () => {
    const failed = applyError(
      startConversation(10, 0),
      "This part of the lecture hasn't been processed yet.",
      409,
    );
    expect(failed.status).toBe("error");
    expect(failed.error).toBe(
      "This part of the lecture hasn't been processed yet.",
    );
    const retried = retry(failed)!;
    expect(retried.status).toBe("loading");
    expect(retried.error).toBeNull();
    expect(retry(retried)).toBeNull();
  });

  it("explains an unknown lecture", () => {
    expect(
      applyError(startConversation(10, 0), "Not Found", 404).error,
    ).toMatch(/doesn't know this lecture/);
    expect(applyError(startConversation(10, 0), "  ").error).toBe(
      "Could not explain this part of the lecture.",
    );
  });

  it("retries a failed follow-up with the same question", () => {
    const asked = askFollowUp(explained(), "Why?")!;
    const failed = applyError(asked, "Can't reach the quiz server.");
    const request = buildExplainRequest(retry(failed)!, null);
    expect(request.messages?.at(-1)).toEqual({ role: "user", content: "Why?" });
  });
});

describe("follow-up questions", () => {
  it("waits for the initial explanation", () => {
    const loading = startConversation(10, 0);
    expect(canAskFollowUp(loading)).toBe(false);
    expect(askFollowUp(loading, "Why?")).toBeNull();
    expect(askFollowUp(applyError(loading, "offline"), "Why?")).toBeNull();
  });

  it("takes one question at a time", () => {
    const asked = askFollowUp(explained(), "Why?")!;
    expect(asked.status).toBe("loading");
    expect(canAskFollowUp(asked)).toBe(false);
    expect(askFollowUp(asked, "And?")).toBeNull();
  });

  it("ignores empty questions and cuts long ones", () => {
    expect(askFollowUp(explained(), "   ")).toBeNull();
    expect(normalizeQuestion(" a ")).toBe("a");
    expect(normalizeQuestion("y".repeat(MAX_QUESTION_CHARS + 10))).toHaveLength(
      MAX_QUESTION_CHARS,
    );
  });
});
