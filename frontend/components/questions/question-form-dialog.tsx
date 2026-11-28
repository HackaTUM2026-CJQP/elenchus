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
    <p id={id} className="text-xs text-destructive">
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
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-2xl">
        <form
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            // Submitting manually keeps the inputs filled when saving fails.
            event.preventDefault();
            setShowErrors(true);
            const formData = new FormData(event.currentTarget);
            startTransition(() => formAction(formData));
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {mode === "create" ? "Add Custom Question" : "Edit Question"}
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
            <legend className="mb-2 text-sm font-medium">Answer options</legend>
            <p
              id={id("options-hint")}
              className="-mt-1 text-xs text-muted-foreground"
            >
              Select the radio button next to the correct answer.
            </p>
            {initialValues.options.map((option, index) => {
              const letter = OPTION_LETTERS[index];
              return (
                <div key={index} className="flex items-center gap-2">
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
                    className="w-4 text-center text-sm font-medium text-muted-foreground"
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
                  />
                </div>
              );
            })}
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

          <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
            <div className="grid gap-2">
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
              />
              <FieldError
                id={id("topic_tag-error")}
                message={fieldErrors.topic_tag}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={id("importance_score")}>Importance (1–10)</Label>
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
              />
              <FieldError
                id={id("importance_score-error")}
                message={fieldErrors.importance_score}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid content-start gap-2">
              <Label htmlFor={id("answer_timestamp")}>Explained at</Label>
              <Input
                id={id("answer_timestamp")}
                name="answer_timestamp"
                required
                placeholder="12:34"
                defaultValue={initialValues.answer_timestamp}
                aria-invalid={fieldErrors.answer_timestamp ? true : undefined}
                aria-describedby={describedBy(
                  "answer_timestamp",
                  id("answer_timestamp-hint"),
                )}
                disabled={pending}
              />
              <p
                id={id("answer_timestamp-hint")}
                className="text-xs text-muted-foreground"
              >
                Where &ldquo;Rewatch this part&rdquo; jumps to.
              </p>
              <FieldError
                id={id("answer_timestamp-error")}
                message={fieldErrors.answer_timestamp}
              />
            </div>
            <div className="grid content-start gap-2">
              <Label htmlFor={id("covered_start")}>
                Covers from
                {mode === "create" && (
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    (optional)
                  </span>
                )}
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
              />
              <FieldError
                id={id("covered_start-error")}
                message={fieldErrors.covered_start}
              />
            </div>
            <div className="grid content-start gap-2">
              <Label htmlFor={id("covered_end")}>
                Covers until
                {mode === "create" && (
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    (optional)
                  </span>
                )}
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
              />
              <FieldError
                id={id("covered_end-error")}
                message={fieldErrors.covered_end}
              />
            </div>
          </div>

          {mode === "create" && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="is_pinned_mandatory"
                className="size-4 cursor-pointer accent-amber-500"
                disabled={pending}
              />
              Pin as mandatory (students always get this question)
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

          <DialogFooter>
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
