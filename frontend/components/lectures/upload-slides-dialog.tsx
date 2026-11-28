"use client";

import { startTransition, useActionState, useId, useState } from "react";

import { FileUpIcon, Loader2Icon } from "lucide-react";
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

import {
  uploadLectureSlides,
  type UploadSlidesState,
} from "@/lib/actions/lectures";
import { pluralize } from "@/lib/format";
import { isPdfFile, MAX_SLIDES_BYTES } from "@/lib/slides";

const INITIAL_STATE: UploadSlidesState = { status: "idle" };

/** Attaches (or replaces) the slide PDF of an imported lecture. */
export function UploadSlidesDialog({ tumStreamId }: { tumStreamId: number }) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [showError, setShowError] = useState(false);
  const fileId = useId();
  const hintId = useId();
  const errorId = useId();

  const [state, formAction, pending] = useActionState(
    async (previous: UploadSlidesState, formData: FormData) => {
      const slides = formData.get("slides");
      if (!(slides instanceof File) || slides.size === 0) {
        return {
          status: "error",
          message: "Choose the slide PDF to upload.",
        } as const;
      }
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
      const next = await uploadLectureSlides(previous, formData);
      if (next.status === "success") {
        toast.success("Slides uploaded", {
          description: `${pluralize(next.pages, "page")} of text now give the AI context for new questions and explanations.`,
        });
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
      <DialogTrigger render={<Button variant="outline" size="lg" />}>
        <FileUpIcon data-icon="inline-start" aria-hidden />
        Upload slides PDF
      </DialogTrigger>
      <DialogContent className="gap-0 p-0 sm:max-w-lg">
        <form
          key={formKey}
          className="flex flex-col"
          aria-describedby={error ? errorId : undefined}
          onSubmit={(event) => {
            // Submitting manually keeps the file selected if the upload fails.
            event.preventDefault();
            setShowError(true);
            const formData = new FormData(event.currentTarget);
            startTransition(() => formAction(formData));
          }}
        >
          <DialogHeader className="gap-1.5 border-b px-6 pt-6 pb-5">
            <DialogTitle className="pr-8 text-lg leading-7 font-semibold">
              Upload the slides
            </DialogTitle>
            <DialogDescription>
              The text of the slide PDF gives the AI extra context for the parts
              still being processed, rephrased questions and explanations.
              Uploading again replaces the slides.
            </DialogDescription>
          </DialogHeader>

          <input type="hidden" name="tum_stream_id" value={tumStreamId} />

          <div className="flex flex-col gap-6 px-6 py-6">
            <div className="grid gap-2">
              <Label htmlFor={fileId}>Slides PDF</Label>
              <Input
                id={fileId}
                name="slides"
                type="file"
                accept="application/pdf,.pdf"
                required
                aria-describedby={hintId}
                aria-invalid={error ? true : undefined}
                disabled={pending}
                className="h-9 cursor-pointer py-1.5 file:mr-3 file:h-6 file:cursor-pointer file:rounded-md file:bg-muted file:px-2 file:text-foreground"
              />
              <p id={hintId} className="text-caption text-muted-foreground">
                The Moodle slide PDF, up to 25 MB. Scanned slides without text
                can&apos;t be read.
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
              {pending ? "Uploading…" : "Upload slides"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
