"use client";

import {
  startTransition,
  useActionState,
  useId,
  useRef,
  useState,
} from "react";
import Link from "next/link";

import {
  FileUpIcon,
  Loader2Icon,
  PlusIcon,
  ToggleLeftIcon,
  ToggleRightIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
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
import { courseSettingsHref } from "@/lib/course-nav";
import { parseTumLiveUrl, TUM_LIVE_URL_HINT } from "@/lib/tum-live";
import { cn } from "@/lib/utils";

const INITIAL_STATE: ImportLectureState = { status: "idle" };

function announce(state: Extract<ImportLectureState, { status: "success" }>) {
  if (state.enabledCourse) {
    toast.success(`Quizzes turned on for ${state.enabledCourse}`, {
      description: "You can turn them off again under Courses.",
    });
  }
  if (state.lectureStatus === "failed") {
    toast.error("TUM Live recording could not be processed", {
      description: "The lecture's page shows the reason.",
    });
  } else if (state.alreadyKnown) {
    toast.info("This lecture was already imported", {
      description: "Its questions are reused, nothing is transcribed again.",
    });
  } else {
    toast.success("Lecture import started", {
      description:
        "The first ~25 minutes are processed first, so the first quiz is ready soon.",
    });
  }
}

export function ImportLectureDialog() {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [showError, setShowError] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const urlId = useId();
  const urlHintId = useId();
  const errorId = useId();

  const [state, formAction, pending] = useActionState(
    async (previous: ImportLectureState, formData: FormData) => {
      const url = String(formData.get("lecture_url") ?? "");
      if (!parseTumLiveUrl(url)) {
        return { status: "error", message: TUM_LIVE_URL_HINT } as const;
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
  const notEnabled =
    showError && state.status === "course_not_enabled" ? state : null;

  /** The lecturer agreed to process the course: turn it on, then import. */
  function enableAndImport() {
    const form = formRef.current;
    if (!form) {
      return;
    }
    const formData = new FormData(form);
    formData.set("enable_course", "1");
    setShowError(true);
    startTransition(() => formAction(formData));
  }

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
          ref={formRef}
          className="flex flex-col"
          aria-describedby={error || notEnabled ? errorId : undefined}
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
                // An answer about another link would be misleading.
                onChange={() => setShowError(false)}
              />
              <p id={urlHintId} className="text-caption text-muted-foreground">
                A recording link from live.rbg.tum.de or tum.live.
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

            {notEnabled && (
              <div
                id={errorId}
                role="alert"
                className="flex flex-col gap-3 rounded-lg border bg-muted/50 p-3"
              >
                <div className="flex gap-2.5">
                  <ToggleLeftIcon
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <div className="flex flex-col gap-1">
                    <p className="text-sm font-medium">{notEnabled.message}</p>
                    <p className="text-caption text-muted-foreground">
                      {notEnabled.course
                        ? "Turning them on means you agree that the course's recordings are transcribed and processed by AI. You can turn them off again under Courses."
                        : "Turn them on under Courses, then import the lecture again."}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pl-6.5">
                  {notEnabled.course && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending}
                      onClick={enableAndImport}
                    >
                      {pending ? (
                        <Loader2Icon
                          data-icon="inline-start"
                          className="animate-spin"
                          aria-hidden
                        />
                      ) : (
                        <ToggleRightIcon data-icon="inline-start" aria-hidden />
                      )}
                      Turn on quizzes and import
                    </Button>
                  )}
                  <Link
                    href={
                      notEnabled.course
                        ? courseSettingsHref(notEnabled.course.id)
                        : "/courses"
                    }
                    onClick={() => setOpen(false)}
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                    )}
                  >
                    Open courses
                  </Link>
                </div>
              </div>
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
