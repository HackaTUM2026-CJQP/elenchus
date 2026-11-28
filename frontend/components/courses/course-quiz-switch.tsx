"use client";

import { startTransition, useOptimistic, useState } from "react";

import { ToggleLeftIcon } from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";

import { setCourseQuizzes } from "@/lib/actions/courses";

/**
 * A course's quiz switch. Turning quizzes on applies at once (the page says
 * what the lecturer agrees to); turning them off asks first, because students
 * lose the quizzes and running processing stops.
 */
export function CourseQuizSwitch({
  courseId,
  courseName,
  enabled,
  labelledBy,
}: {
  courseId: number;
  courseName: string;
  enabled: boolean;
  /** The element that names the course. */
  labelledBy: string;
}) {
  const [checked, setChecked] = useOptimistic(enabled);
  const [confirmOpen, setConfirmOpen] = useState(false);

  function apply(next: boolean) {
    startTransition(async () => {
      setChecked(next);
      const result = await setCourseQuizzes(courseId, next);
      if (!result.ok) {
        toast.error(
          next ? "Couldn't turn on quizzes" : "Couldn't turn off quizzes",
          { description: result.message },
        );
      } else if (next) {
        toast.success(`Quizzes turned on for ${courseName}`, {
          description:
            "Its recordings are processed when a student opens one with the extension or you import it.",
        });
      } else {
        toast.success(`Quizzes turned off for ${courseName}`, {
          description: "Students no longer see quizzes for its lectures.",
        });
      }
    });
  }

  return (
    <div className="flex shrink-0 items-center gap-2.5">
      <span
        aria-hidden
        className="w-6 text-right text-caption text-muted-foreground"
      >
        {checked ? "On" : "Off"}
      </span>
      <Switch
        checked={checked}
        aria-labelledby={labelledBy}
        onCheckedChange={(next) => {
          if (next) {
            apply(true);
          } else {
            setConfirmOpen(true);
          }
        }}
      />

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Turn off quizzes for {courseName}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Students stop seeing quizzes for its lectures, and lectures that
              are still being processed stop. Questions and statistics generated
              so far stay visible here in the dashboard.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them on</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmOpen(false);
                apply(false);
              }}
            >
              <ToggleLeftIcon data-icon="inline-start" aria-hidden />
              Turn off quizzes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
