/**
 * The extension's UI inside TUM Live's player. It covers the `.video-js`
 * element but lets clicks through except on its own cards and buttons, so
 * nothing gets in the way while the video plays.
 */
import { cn } from "cn";

import { computeLectureScore, emptyLectureSession } from "@/lib/session-store";

import { BackToQuizPill } from "./back-to-quiz-pill";
import { QuizOverlay } from "./quiz-overlay";
import {
  useStore,
  type ContentActions,
  type ContentState,
  type Store,
} from "./store";
import { LectureSummary } from "./summary/lecture-summary";

export function App({
  store,
  actions,
}: {
  store: Store<ContentState>;
  actions: ContentActions;
}) {
  const {
    lecture,
    quiz,
    summaryOpen,
    summaryRewatching,
    session,
    quizData,
    courseNotEnabled,
    shareAnonymousStats,
    quizzesEnabled,
    dark,
    focusKey,
  } = useStore(store);
  if (!lecture) {
    return null;
  }
  const lectureScore = computeLectureScore(
    session ?? emptyLectureSession(lecture.tumStreamId),
  );

  return (
    <div
      className={cn(
        "@container pointer-events-none absolute inset-0 z-[2147483000] overflow-hidden font-sans text-sm leading-normal text-foreground antialiased",
        dark && "dark",
      )}
    >
      {quiz && !quiz.rewatching && !summaryOpen ? (
        <QuizOverlay
          quiz={quiz}
          lectureScore={lectureScore}
          feedbackByQuestion={session?.feedback ?? {}}
          feedbackEnabled={shareAnonymousStats}
          focusKey={focusKey}
          actions={actions}
        />
      ) : null}
      {quiz?.rewatching && !summaryOpen ? (
        <BackToQuizPill quiz={quiz} actions={actions} />
      ) : null}
      {summaryOpen ? (
        <LectureSummary
          lecture={lecture}
          session={session}
          quizData={quizData}
          canStartOver={!courseNotEnabled}
          quizzesEnabled={quizzesEnabled}
          rewatching={summaryRewatching}
          focusKey={focusKey}
          actions={actions}
        />
      ) : null}
    </div>
  );
}
