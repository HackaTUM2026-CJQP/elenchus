/**
 * "Start quizzes over" in the lecture summary and the popup: after a
 * confirmation, the lecture's quiz progress is forgotten and every quiz
 * pauses the video again when the student watches past it.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { ListRestart } from "lucide-react";

import { Button } from "@/components/ui/button";

export function StartOverPanel({
  onConfirm,
}: {
  /** Resolves once the progress is forgotten; rejects with a message for
   * the student when it could not be. */
  onConfirm: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  const titleId = useId();

  // The button that was pressed goes away: keep the focus inside the
  // dialog, on "Cancel" when asking and back on the button afterwards.
  useEffect(() => {
    if (confirming) {
      cancelRef.current?.focus({ preventScroll: true });
    } else if (wasConfirming.current) {
      openRef.current?.focus({ preventScroll: true });
    }
    wasConfirming.current = confirming;
  }, [confirming]);

  // After a failed attempt the pressed button was disabled: back to
  // "Cancel", next to the message.
  useEffect(() => {
    if (error) {
      cancelRef.current?.focus({ preventScroll: true });
    }
  }, [error]);

  function cancel() {
    setConfirming(false);
    setError(null);
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      setConfirming(false);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Your answers could not be deleted. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  // Escape backs out of the question instead of closing the whole card.
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && !busy) {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  }

  if (!confirming) {
    return (
      <div className="flex justify-center">
        <Button
          ref={openRef}
          variant="ghost"
          size="sm"
          onClick={() => setConfirming(true)}
          className="text-muted-foreground"
        >
          <ListRestart aria-hidden="true" />
          Start quizzes over
        </Button>
      </div>
    );
  }

  return (
    <section
      role="group"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3 rounded-lg border bg-muted/40 px-3 py-3"
    >
      <div className="flex flex-col gap-1">
        <h3 id={titleId} className="text-sm font-semibold">
          Start the quizzes over?
        </h3>
        <p className="text-caption text-muted-foreground">
          Your answers on this lecture are deleted from this browser, and every
          quiz pauses the video again when you watch past it.
        </p>
      </div>
      {error ? (
        <p role="alert" className="text-caption text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          ref={cancelRef}
          variant="outline"
          disabled={busy}
          onClick={cancel}
        >
          Cancel
        </Button>
        <Button
          variant="destructive"
          disabled={busy}
          onClick={() => void confirm()}
        >
          <ListRestart data-icon="inline-start" aria-hidden="true" />
          Start over
        </Button>
      </div>
    </section>
  );
}
