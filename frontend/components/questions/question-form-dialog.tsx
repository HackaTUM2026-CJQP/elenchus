"use client";

import {
  startTransition,
  useActionState,
  useId,
  useState,
  type ReactElement,
} from "react";

import { Loader2Icon } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";

import { saveQuestion, type QuestionFormState } from "@/lib/actions/questions";
import type { QuestionOut } from "@/lib/api-client";
import { OPTION_LETTERS } from "@/lib/format";
import {
  EMPTY_QUESTION_FORM,
  LIMITS,
  parseQuestionForm,
  questionToFormValues,
  readQuestionFormValues,
  type QuestionFormField,
} from "@/lib/question-form";

const INITIAL_STATE: QuestionFormState = { status: "idle" };

type QuestionFormDialogProps =
  | { mode: "create"; tumStreamId: number; trigger: ReactElement }
  | { mode: "edit"; question: QuestionOut; trigger: ReactElement };

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) {
    return null;
  }
  return (
    <p id={id} className="text-caption text-destructive">
      {message}
    </p>
  );
}

export function QuestionFormDialog(props: QuestionFormDialogProps) {
  const { mode, trigger } = props;
  const [open, setOpen] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const baseId = useId();
  const id = (name: string) => `${baseId}-${name}`;

  const initialValues =
    props.mode === "edit"
      ? questionToFormValues(props.question)
      : EMPTY_QUESTION_FORM;

  const [state, formAction, pending] = useActionState(
    async (previous: QuestionFormState, formData: FormData) => {
      const parsed = parseQuestionForm(readQuestionFormValues(formData), {
        requireCoveredWindow: mode === "edit",
      });
      if (!parsed.ok) {
        return {
          status: "error",
          message: "Please fix the highlighted fields.",
          fieldErrors: parsed.fieldErrors,
        } as const;
      }
      const next = await saveQuestion(previous, formData);
      if (next.status === "success") {
        if (mode === "create") {
          toast.success("Question added", {
            description: "It is verified and part of the quiz pool.",
          });
        } else if (next.unchanged) {
          toast.info("Nothing changed");
        } else {
          toast.success("Question saved");
        }
        startTransition(() => setOpen(false));
      }
      return next;
    },
    INITIAL_STATE,
  );

  const visible = showErrors && !pending && state.status === "error";
  const fieldErrors: Partial<Record<QuestionFormField, string>> = visible
    ? state.fieldErrors
    : {};
  const formError = visible ? state.message : null;

  const describedBy = (field: QuestionFormField, hint?: string) =>
    [hint, fieldErrors[field] ? id(`${field}-error`) : undefined]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setShowErrors(false);
        }
      }}
    >
      <DialogTrigger render={trigger} />
      <DialogContent className="max-h-[calc(100svh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-2xl">
        <form
          className="flex flex-col"
          noValidate
          onSubmit={(event) => {
            // Submitting manually keeps the inputs filled when saving fails.
            event.preventDefault();
            setShowErrors(true);
            const formData = new FormData(event.currentTarget);
            startTransition(() => formAction(formData));
          }}
        >
          <DialogHeader className="gap-1.5 border-b px-6 pt-6 pb-5">
            <DialogTitle className="pr-8 text-lg leading-7 font-semibold">
              {mode === "create" ? "Add a question" : "Edit question"}
            </DialogTitle>
            <DialogDescription>
              {mode === "create"
                ? "Your own questions are marked as verified and join the quiz pool of this lecture."
                : "Changing the question, options or answer discards its cached rephrasings, so students get fresh variants."}
            </DialogDescription>
          </DialogHeader>

          <input type="hidden" name="mode" value={mode} />
          {props.mode === "create" ? (
            <input
              type="hidden"
              name="tum_stream_id"
              value={props.tumStreamId}
            />
          ) : (
            <>
              <input
                type="hidden"
                name="question_id"
                value={props.question.id}
              />
              <input
                type="hidden"
                name="original"
                value={JSON.stringify(initialValues)}
              />
            </>
          )}

          <div className="flex flex-col gap-6 px-6 py-6">
            <div className="grid gap-2">
              <Label htmlFor={id("question_text")}>Question</Label>
              <Textarea
                id={id("question_text")}
                name="question_text"
                required
                rows={3}
                maxLength={LIMITS.questionText}
                defaultValue={initialValues.question_text}
                aria-invalid={fieldErrors.question_text ? true : undefined}
                aria-describedby={describedBy("question_text")}
                disabled={pending}
              />
              <FieldError
                id={id("question_text-error")}
                message={fieldErrors.question_text}
              />
            </div>

            <fieldset
              className="grid gap-2"
              aria-describedby={describedBy("options", id("options-hint"))}
            >
              <legend className="text-sm font-medium">Answer options</legend>
              <p
                id={id("options-hint")}
                className="text-caption text-muted-foreground"
              >
                Select the circle next to the correct answer.
              </p>
              <div className="mt-1 grid gap-2">
                {initialValues.options.map((option, index) => {
                  const letter = OPTION_LETTERS[index];
                  return (
                    <div key={index} className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="correct_option_index"
                        value={index}
                        defaultChecked={
                          String(index) === initialValues.correct_option_index
                        }
                        aria-label={`Option ${letter} is the correct answer`}
                        className="size-4 shrink-0 cursor-pointer accent-emerald-600"
                        disabled={pending}
                      />
                      <span
                        className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-muted-foreground"
                        aria-hidden
                      >
                        {letter}
                      </span>
                      <Input
                        name={`option_${index}`}
                        required
                        maxLength={LIMITS.option}
                        defaultValue={option}
                        aria-label={`Option ${letter}`}
                        aria-invalid={fieldErrors.options ? true : undefined}
                        disabled={pending}
                        className="h-9"
                      />
                    </div>
                  );
                })}
              </div>
              <FieldError
                id={id("options-error")}
                message={fieldErrors.options}
              />
              <FieldError
                id={id("correct_option_index-error")}
                message={fieldErrors.correct_option_index}
              />
            </fieldset>

            <div className="grid gap-2">
              <Label htmlFor={id("explanation")}>Explanation</Label>
              <Textarea
                id={id("explanation")}
                name="explanation"
                required
                rows={3}
                maxLength={LIMITS.explanation}
                defaultValue={initialValues.explanation}
                placeholder="Shown after answering: why the correct option is right."
                aria-invalid={fieldErrors.explanation ? true : undefined}
                aria-describedby={describedBy("explanation")}
                disabled={pending}
              />
              <FieldError
                id={id("explanation-error")}
                message={fieldErrors.explanation}
              />
            </div>

            <div className="grid gap-x-4 gap-y-6 sm:grid-cols-[1fr_10rem]">
              <div className="grid content-start gap-2">
                <Label htmlFor={id("topic_tag")}>Topic</Label>
                <Input
                  id={id("topic_tag")}
                  name="topic_tag"
                  required
                  maxLength={LIMITS.topicTag}
                  defaultValue={initialValues.topic_tag}
                  placeholder="e.g. Backpropagation"
                  aria-invalid={fieldErrors.topic_tag ? true : undefined}
                  aria-describedby={describedBy("topic_tag")}
                  disabled={pending}
                  className="h-9"
                />
                <FieldError
                  id={id("topic_tag-error")}
                  message={fieldErrors.topic_tag}
                />
              </div>
              <div className="grid content-start gap-2">
                <Label htmlFor={id("importance_score")}>
                  Importance (1–10)
                </Label>
                <Input
                  id={id("importance_score")}
                  name="importance_score"
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={10}
                  step="any"
                  required
                  defaultValue={initialValues.importance_score}
                  aria-invalid={fieldErrors.importance_score ? true : undefined}
                  aria-describedby={describedBy("importance_score")}
                  disabled={pending}
                  className="h-9"
                />
                <FieldError
                  id={id("importance_score-error")}
                  message={fieldErrors.importance_score}
                />
              </div>
            </div>

            <fieldset className="grid gap-3">
              <legend className="text-sm font-medium">
                Position in the recording
              </legend>
              <div className="grid gap-x-4 gap-y-6 sm:grid-cols-3">
                <div className="grid content-start gap-2">
                  <Label
                    htmlFor={id("answer_timestamp")}
                    className="font-normal text-muted-foreground"
                  >
                    Explained at
                  </Label>
                  <Input
                    id={id("answer_timestamp")}
                    name="answer_timestamp"
                    required
                    placeholder="12:34"
                    defaultValue={initialValues.answer_timestamp}
                    aria-invalid={
                      fieldErrors.answer_timestamp ? true : undefined
                    }
                    aria-describedby={describedBy(
                      "answer_timestamp",
                      id("answer_timestamp-hint"),
                    )}
                    disabled={pending}
                    className="h-9 tabular-nums"
                  />
                  <p
                    id={id("answer_timestamp-hint")}
                    className="text-caption text-muted-foreground"
                  >
                    Where &ldquo;Rewatch this part&rdquo; jumps to.
                  </p>
                  <FieldError
                    id={id("answer_timestamp-error")}
                    message={fieldErrors.answer_timestamp}
                  />
                </div>
                <div className="grid content-start gap-2">
                  <Label
                    htmlFor={id("covered_start")}
                    className="font-normal text-muted-foreground"
                  >
                    Covers from
                    {mode === "create" && <span> (optional)</span>}
                  </Label>
                  <Input
                    id={id("covered_start")}
                    name="covered_start"
                    required={mode === "edit"}
                    placeholder={mode === "create" ? "5 min before" : "7:34"}
                    defaultValue={initialValues.covered_start}
                    aria-invalid={fieldErrors.covered_start ? true : undefined}
                    aria-describedby={describedBy("covered_start")}
                    disabled={pending}
                    className="h-9 tabular-nums"
                  />
                  <FieldError
                    id={id("covered_start-error")}
                    message={fieldErrors.covered_start}
                  />
                </div>
                <div className="grid content-start gap-2">
                  <Label
                    htmlFor={id("covered_end")}
                    className="font-normal text-muted-foreground"
                  >
                    Covers until
                    {mode === "create" && <span> (optional)</span>}
                  </Label>
                  <Input
                    id={id("covered_end")}
                    name="covered_end"
                    required={mode === "edit"}
                    placeholder={mode === "create" ? "Explained at" : "12:34"}
                    defaultValue={initialValues.covered_end}
                    aria-invalid={fieldErrors.covered_end ? true : undefined}
                    aria-describedby={describedBy("covered_end")}
                    disabled={pending}
                    className="h-9 tabular-nums"
                  />
                  <FieldError
                    id={id("covered_end-error")}
                    message={fieldErrors.covered_end}
                  />
                </div>
              </div>
            </fieldset>

            {mode === "create" && (
              <label className="flex items-start gap-3 rounded-lg border p-3 text-sm">
                <input
                  type="checkbox"
                  name="is_pinned_mandatory"
                  className="mt-0.5 size-4 cursor-pointer accent-violet-600"
                  disabled={pending}
                />
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">Pin as mandatory</span>
                  <span className="text-caption text-muted-foreground">
                    Students always get this question at its pause.
                  </span>
                </span>
              </label>
            )}

            {formError && (
              <p
                role="alert"
                className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {formError}
              </p>
            )}
          </div>

          <DialogFooter className="sticky bottom-0 mx-0 mb-0 bg-[color-mix(in_oklch,var(--popover),var(--muted)_50%)] px-6 py-4">
            <DialogClose render={<Button variant="outline" type="button" />}>
              Cancel
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending && (
                <Loader2Icon
                  data-icon="inline-start"
                  className="animate-spin"
                  aria-hidden
                />
              )}
              {pending
                ? "Saving…"
                : mode === "create"
                  ? "Add question"
                  : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
