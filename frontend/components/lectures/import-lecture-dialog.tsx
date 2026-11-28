"use client";

import { startTransition, useActionState, useId, useState } from "react";

import { FileUpIcon, Loader2Icon, PlusIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { importLecture, type ImportLectureState } from "@/lib/actions/lectures";
import { pluralize } from "@/lib/format";
import { isPdfFile, MAX_SLIDES_BYTES } from "@/lib/slides";
import { parseTumLiveUrl, TUM_LIVE_URL_HINT } from "@/lib/tum-live";

const INITIAL_STATE: ImportLectureState = { status: "idle" };

function announce(state: Extract<ImportLectureState, { status: "success" }>) {
  const slides =
    state.slidesPages !== null
      ? ` Slides attached (${pluralize(state.slidesPages, "page")}).`
      : "";
  if (state.lectureStatus === "failed") {
    toast.error("TUM Live recording could not be processed", {
      description: `The lecture card shows the reason.${slides}`,
    });
  } else if (state.alreadyKnown) {
    toast.info("This lecture was already imported", {
      description: `Its questions are reused, nothing is transcribed again.${slides}`,
    });
  } else {
    toast.success("Lecture import started", {
      description: `The first ~25 minutes are processed first, so the first quiz is ready soon.${slides}`,
    });
  }
}

export function ImportLectureDialog() {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [showError, setShowError] = useState(false);
  const urlId = useId();
  const urlHintId = useId();
  const fileId = useId();
  const fileHintId = useId();
  const errorId = useId();

  const [state, formAction, pending] = useActionState(
    async (previous: ImportLectureState, formData: FormData) => {
      const url = String(formData.get("lecture_url") ?? "");
      if (!parseTumLiveUrl(url)) {
        return { status: "error", message: TUM_LIVE_URL_HINT } as const;
      }
      const slides = formData.get("slides");
      if (slides instanceof File && slides.size > 0) {
        if (!isPdfFile(slides)) {
          return {
            status: "error",
            message: "The slides must be a PDF file.",
          } as const;
        }
        if (slides.size > MAX_SLIDES_BYTES) {
          return {
            status: "error",
            message: "The PDF must be 25 MB or smaller.",
          } as const;
        }
      }

      const next = await importLecture(previous, formData);
      if (next.status === "success") {
        announce(next);
        startTransition(() => {
          setOpen(false);
          setFormKey((key) => key + 1);
        });
      }
      return next;
    },
    INITIAL_STATE,
  );

  const error =
    showError && !pending && state.status === "error" ? state.message : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setShowError(false);
        }
      }}
    >
      <DialogTrigger render={<Button />}>
        <PlusIcon data-icon="inline-start" aria-hidden />
        Import lecture
      </DialogTrigger>
      <DialogContent className="gap-0 p-0 sm:max-w-lg">
        <form
          key={formKey}
          className="flex flex-col"
          aria-describedby={error ? errorId : undefined}
          onSubmit={(event) => {
            // Submitting manually keeps the inputs filled if the import fails.
            event.preventDefault();
            setShowError(true);
            const formData = new FormData(event.currentTarget);
            startTransition(() => formAction(formData));
          }}
        >
          <DialogHeader className="gap-1.5 border-b px-6 pt-6 pb-5">
            <DialogTitle className="pr-8 text-lg leading-7 font-semibold">
              Import a TUM Live lecture
            </DialogTitle>
            <DialogDescription>
              The backend transcribes the recording, reads the slides and
              generates the question pool, starting with the first 25 minutes.
              Only public recordings can be imported.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-6 px-6 py-6">
            <div className="grid gap-2">
              <Label htmlFor={urlId}>Recording URL</Label>
              <Input
                id={urlId}
                name="lecture_url"
                type="url"
                inputMode="url"
                required
                autoComplete="off"
                placeholder="https://live.rbg.tum.de/w/WiSe24ItP/54741"
                aria-describedby={urlHintId}
                aria-invalid={error ? true : undefined}
                disabled={pending}
                className="h-9"
              />
              <p id={urlHintId} className="text-caption text-muted-foreground">
                A recording link from live.rbg.tum.de or tum.live.
              </p>
            </div>

            <div className="grid gap-2">
              <Label htmlFor={fileId}>
                Slides{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </Label>
              <Input
                id={fileId}
                name="slides"
                type="file"
                accept="application/pdf,.pdf"
                aria-describedby={fileHintId}
                disabled={pending}
                className="h-9 cursor-pointer py-1.5 file:mr-3 file:h-6 file:cursor-pointer file:rounded-md file:bg-muted file:px-2 file:text-foreground"
              />
              <p id={fileHintId} className="text-caption text-muted-foreground">
                The Moodle slide PDF (up to 25 MB) gives the AI extra context
                for questions and explanations.
              </p>
            </div>

            {error && (
              <p
                id={errorId}
                role="alert"
                className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="mx-0 mb-0 px-6 py-4">
            <DialogClose render={<Button variant="outline" type="button" />}>
              Cancel
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? (
                <Loader2Icon
                  data-icon="inline-start"
                  className="animate-spin"
                  aria-hidden
                />
              ) : (
                <FileUpIcon data-icon="inline-start" aria-hidden />
              )}
              {pending ? "Importing…" : "Import lecture"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
