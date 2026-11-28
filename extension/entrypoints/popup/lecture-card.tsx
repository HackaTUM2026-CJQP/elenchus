import { useState, type ComponentType, type ReactNode } from "react";

import {
  CircleCheck,
  CirclePause,
  ExternalLink,
  GraduationCap,
  Info,
  ListChecks,
  LoaderCircle,
  RotateCw,
  TriangleAlert,
  WifiOff,
} from "lucide-react";

import { StartOverPanel } from "@/components/start-over-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import { formatClock, formatPercent, pluralize } from "@/lib/format";
import type { LectureStatusSnapshot } from "@/lib/lecture-status";
import {
  hasLectureOverride,
  isQuizEnabledForLecture,
  setLectureQuizzesEnabled,
  type Settings,
} from "@/lib/settings";
import { sendTabMessage } from "@/lib/tab-messaging";
import { TUM_LIVE_ORIGIN } from "@/lib/tum-live";

import { SwitchRow } from "./controls";
import type { ActiveTabState } from "./use-active-tab";

type Icon = ComponentType<{ className?: string }>;

export function LectureCard({
  tab,
  settings,
  onRefresh,
}: {
  tab: ActiveTabState;
  settings: Settings | null;
  onRefresh: () => void;
}) {
  switch (tab.kind) {
    case "loading":
      return (
        <MessageCard
          icon={LoaderCircle}
          spin
          title="Checking this tab…"
          description="Looking for a TUM Live recording."
        />
      );
    case "other_site":
      return (
        <MessageCard
          icon={GraduationCap}
          title="No lecture in this tab"
          description="Open a recording on TUM Live and quizzes appear on their own at natural breaks."
          action={
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                void browser.tabs.create({ url: `${TUM_LIVE_ORIGIN}/` });
                window.close();
              }}
            >
              <ExternalLink data-icon="inline-start" />
              Open TUM Live
            </Button>
          }
        />
      );
    case "tum_live_page":
      return (
        <MessageCard
          icon={GraduationCap}
          title="Pick a recording"
          description="Quizzes start as soon as you open a lecture recording on TUM Live."
        />
      );
    case "needs_reload":
      return (
        <MessageCard
          icon={RotateCw}
          title="Reload to start quizzes"
          description="This tab was opened before the extension was installed or updated."
          action={
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                void browser.tabs.reload(tab.tabId).then(onRefresh);
              }}
            >
              <RotateCw data-icon="inline-start" />
              Reload tab
            </Button>
          }
        />
      );
    case "lecture":
      return (
        <LectureStatusCard
          tabId={tab.tabId}
          lecture={tab.lecture}
          settings={settings}
          onRefresh={onRefresh}
        />
      );
  }
}

function MessageCard({
  icon: IconComponent,
  spin = false,
  title,
  description,
  action,
}: {
  icon: Icon;
  spin?: boolean;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <IconComponent
            className={
              spin
                ? "size-4 animate-spin text-muted-foreground"
                : "size-4 text-muted-foreground"
            }
          />
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      {action ? <CardContent>{action}</CardContent> : null}
    </Card>
  );
}

function statusLine(
  lecture: LectureStatusSnapshot,
  quizzesEnabled: boolean,
): { icon: Icon; text: string; spin?: boolean; warn?: boolean } {
  if (!quizzesEnabled) {
    return { icon: CirclePause, text: "Quizzes are off for this lecture." };
  }
  switch (lecture.phase) {
    case "loading":
      return {
        icon: LoaderCircle,
        spin: true,
        text: "Looking up this lecture…",
      };
    case "processing":
      return {
        icon: LoaderCircle,
        spin: true,
        text:
          lecture.backendStatus === "pending"
            ? "Queued for processing. The first quiz is ready before minute 20."
            : "Preparing the first quizzes. They're ready before minute 20.",
      };
    case "ready": {
      const ready = `${pluralize(lecture.questionCount, "question")} ready`;
      if (lecture.backendStatus === "first_chunk_ready") {
        return {
          icon: CircleCheck,
          text: `${ready}; later parts are still being prepared.`,
        };
      }
      return {
        icon: CircleCheck,
        text:
          lecture.nextQuizAtSec === null
            ? `${ready}.`
            : `${ready}. Next quiz around ${formatClock(lecture.nextQuizAtSec)}.`,
      };
    }
    case "no_questions":
      return {
        icon: Info,
        text: "No quizzes can be generated for this lecture.",
      };
    case "course_not_enabled":
      return {
        icon: Info,
        text: "Quizzes aren't enabled for this course yet. Your lecturer can turn them on.",
      };
    case "failed":
      return {
        icon: TriangleAlert,
        warn: true,
        text: lecture.message ?? "This recording could not be processed.",
      };
    case "offline":
      return {
        icon: WifiOff,
        warn: true,
        text: lecture.message ?? "Can't reach the quiz server right now.",
      };
  }
}

function LectureStatusCard({
  tabId,
  lecture,
  settings,
  onRefresh,
}: {
  tabId: number;
  lecture: LectureStatusSnapshot;
  settings: Settings | null;
  onRefresh: () => void;
}) {
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [startedOver, setStartedOver] = useState(false);
  const quizzesEnabled = settings
    ? isQuizEnabledForLecture(settings, lecture.tumStreamId)
    : true;
  const status = statusLine(lecture, quizzesEnabled);
  const { score } = lecture;
  const StatusIcon = status.icon;
  // The course's lecturer hasn't enabled quizzes: the per-lecture switch
  // can't change that, so the status line is all the card says about it.
  const courseNotEnabled = lecture.phase === "course_not_enabled";
  // Without questions and answers there is nothing to score or summarize:
  // the status line says so once and the card stays quiet.
  const nothingToShow =
    (lecture.phase === "no_questions" || courseNotEnabled) && score.asked === 0;
  const hasProgress = score.asked > 0 || lecture.finishedBlocks > 0;
  // Without the lecturer's consent no quiz comes back: starting over would
  // only delete the answers.
  const canStartOver = hasProgress && !courseNotEnabled;

  async function openSummary() {
    setSummaryError(null);
    const result = await sendTabMessage(tabId, { type: "openLectureSummary" });
    if (result.ok && result.data.opened) {
      window.close();
      return;
    }
    setSummaryError(
      result.ok
        ? "The summary is available once the lecture has loaded."
        : "The page did not respond. Reload the tab and try again.",
    );
  }

  // The page forgets the progress itself, so an answer it is still saving
  // can't bring the old progress back.
  async function startOver() {
    const result = await sendTabMessage(tabId, {
      type: "resetQuizProgress",
      tumStreamId: lecture.tumStreamId,
    });
    if (!result.ok) {
      throw new Error(
        "Your answers could not be deleted. Reload the tab and try again.",
      );
    }
    if (!result.data.reset) {
      throw new Error("This tab shows another lecture now.");
    }
    setStartedOver(true);
    onRefresh();
  }

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="line-clamp-2">
          {lecture.title ?? `Lecture ${lecture.tumStreamId}`}
        </CardTitle>
        <CardDescription className="line-clamp-2">
          {lecture.courseName ?? lecture.courseSlug}
        </CardDescription>
        {nothingToShow ? null : (
          <CardAction>
            {score.accuracy === null ? (
              <Badge variant="outline">No answers yet</Badge>
            ) : (
              <Badge>{formatPercent(score.accuracy)} correct</Badge>
            )}
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p
          className={
            status.warn
              ? "flex items-start gap-2 text-sm text-destructive"
              : "flex items-start gap-2 text-sm text-muted-foreground"
          }
        >
          <StatusIcon
            className={
              status.spin
                ? "mt-0.5 size-4 shrink-0 animate-spin"
                : "mt-0.5 size-4 shrink-0"
            }
          />
          <span>{status.text}</span>
        </p>
        {score.asked > 0 ? (
          <p className="text-xs text-muted-foreground">
            {score.correct} of {score.answered} correct
            {score.skipped > 0 ? ` · ${score.skipped} skipped` : ""}
            {lecture.finishedBlocks > 0
              ? ` · ${pluralize(lecture.finishedBlocks, "quiz", "quizzes")} done`
              : ""}
          </p>
        ) : null}
        {settings && !courseNotEnabled ? (
          <SwitchRow
            label="Quizzes on this lecture"
            description={
              hasLectureOverride(settings, lecture.tumStreamId)
                ? `Only this lecture. Your default for other lectures is ${settings.quizzesEnabled ? "on" : "off"}.`
                : undefined
            }
            checked={quizzesEnabled}
            onCheckedChange={(enabled) => {
              void setLectureQuizzesEnabled(lecture.tumStreamId, enabled);
            }}
          />
        ) : null}
      </CardContent>
      {nothingToShow ? null : (
        <CardFooter className="flex flex-col items-stretch gap-2">
          <Button onClick={() => void openSummary()}>
            <ListChecks data-icon="inline-start" />
            Open Lecture Summary
          </Button>
          {summaryError ? (
            <p className="text-xs text-destructive">{summaryError}</p>
          ) : null}
          {canStartOver ? <StartOverPanel onConfirm={startOver} /> : null}
          {/* Until the student answers again. */}
          {startedOver && !hasProgress ? (
            <p role="status" className="text-xs text-muted-foreground">
              {quizzesEnabled
                ? "The quizzes start over. Each one pauses the video again when you watch past it."
                : "Your answers are deleted. Turn quizzes on for this lecture to be asked again."}
            </p>
          ) : null}
        </CardFooter>
      )}
    </Card>
  );
}
