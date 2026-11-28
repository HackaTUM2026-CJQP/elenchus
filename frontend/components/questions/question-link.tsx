"use client";

import type { ComponentProps } from "react";

import { questionHash } from "@/lib/question-hash";
import { openQuestion } from "@/lib/question-selection";

/**
 * Opens a question's details on the lecture page. Renders a real link to
 * `#question-<id>`, so it also works as a shareable deep link.
 */
export function QuestionLink({
  questionId,
  onClick,
  ...props
}: Omit<ComponentProps<"a">, "href"> & { questionId: string }) {
  return (
    <a
      href={questionHash(questionId)}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        openQuestion(questionId);
      }}
      {...props}
    />
  );
}
