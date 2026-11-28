import { useEffect, useState } from "react";

import {
  getLectureSession,
  watchLectureSession,
  type LectureSession,
} from "@/lib/session-store";

/**
 * The student's progress on a lecture, updated live when it changes in any
 * tab. Null until loaded, or when `tumStreamId` is null.
 */
export function useLectureSession(
  tumStreamId: number | null,
): LectureSession | null {
  const [state, setState] = useState<{
    tumStreamId: number;
    session: LectureSession;
  } | null>(null);

  useEffect(() => {
    if (tumStreamId === null) {
      return;
    }
    let active = true;
    const unwatch = watchLectureSession(tumStreamId, (session) =>
      setState({ tumStreamId, session }),
    );
    getLectureSession(tumStreamId).then(
      (session) => {
        if (active) {
          setState((current) =>
            current?.tumStreamId === tumStreamId
              ? current
              : { tumStreamId, session },
          );
        }
      },
      (error: unknown) =>
        console.error("Could not load the lecture progress:", error),
    );
    return () => {
      active = false;
      unwatch();
    };
  }, [tumStreamId]);

  return state !== null && state.tumStreamId === tumStreamId
    ? state.session
    : null;
}
