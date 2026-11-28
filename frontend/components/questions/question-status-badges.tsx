import {
  BadgeCheckIcon,
  EyeOffIcon,
  PinIcon,
  SparklesIcon,
  UserPenIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";

import type { QuestionOut } from "@/lib/api-client";
import { cn } from "@/lib/utils";

export type QuestionFlags = Pick<
  QuestionOut,
  "is_verified_by_lecturer" | "is_pinned_mandatory" | "is_active"
>;

/**
 * The states a lecturer sets. Each badge has an icon and a word, so the
 * colors are only a second cue.
 */
export function QuestionStatusBadges({
  flags,
  className,
}: {
  flags: QuestionFlags;
  className?: string;
}) {
  return (
    <>
      {flags.is_verified_by_lecturer && (
        <Badge
          className={cn(
            "h-6 bg-emerald-500/12 px-2 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200",
            className,
          )}
        >
          <BadgeCheckIcon data-icon="inline-start" aria-hidden />
          Verified
        </Badge>
      )}
      {flags.is_pinned_mandatory && (
        <Badge
          className={cn(
            "h-6 bg-violet-500/12 px-2 text-violet-800 dark:bg-violet-400/15 dark:text-violet-200",
            className,
          )}
        >
          <PinIcon data-icon="inline-start" aria-hidden />
          Mandatory
        </Badge>
      )}
      {!flags.is_active && (
        <Badge
          variant="outline"
          className={cn(
            "h-6 border-dashed border-foreground/30 px-2 text-foreground",
            className,
          )}
        >
          <EyeOffIcon data-icon="inline-start" aria-hidden />
          Hidden
        </Badge>
      )}
    </>
  );
}

/** Who wrote the question: shown quietly, it is context, not a state. */
export function QuestionSource({
  source,
  short = false,
  className,
}: {
  source: QuestionOut["source"];
  short?: boolean;
  className?: string;
}) {
  const Icon = source === "ai" ? SparklesIcon : UserPenIcon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-caption whitespace-nowrap text-muted-foreground",
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {source === "ai" ? (
        short ? (
          <>
            AI<span className="sr-only">-generated</span>
          </>
        ) : (
          "AI-generated"
        )
      ) : (
        "By lecturer"
      )}
    </span>
  );
}
