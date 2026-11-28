import {
  CircleAlertIcon,
  CircleCheckIcon,
  ClockIcon,
  Loader2Icon,
  SparklesIcon,
  type LucideIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";

import { STATUS_LABELS, type LectureStatus } from "@/lib/lecture-status";
import { cn } from "@/lib/utils";

const STATUS_STYLES: Record<
  LectureStatus,
  { icon: LucideIcon; className: string; spin?: boolean }
> = {
  pending: {
    icon: ClockIcon,
    className: "bg-muted text-muted-foreground",
  },
  processing_first_chunk: {
    icon: Loader2Icon,
    spin: true,
    className: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
  first_chunk_ready: {
    icon: SparklesIcon,
    className: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  },
  completed: {
    icon: CircleCheckIcon,
    className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  failed: {
    icon: CircleAlertIcon,
    className: "bg-destructive/10 text-destructive dark:bg-destructive/20",
  },
};

export function LectureStatusBadge({
  status,
  className,
}: {
  status: LectureStatus;
  className?: string;
}) {
  const style = STATUS_STYLES[status];
  const Icon = style.icon;
  return (
    <Badge className={cn(style.className, className)}>
      <Icon
        data-icon="inline-start"
        className={cn(style.spin && "animate-spin motion-reduce:animate-none")}
        aria-hidden
      />
      {STATUS_LABELS[status]}
    </Badge>
  );
}
