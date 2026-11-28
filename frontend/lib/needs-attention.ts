import type { LectureSummary, QuestionAnalytics } from "@/lib/api-client";
import { humanizeTopic } from "@/lib/format";

/** A question the backend flags as needing attention, with its lecture. */
export type FlaggedQuestion = {
  lecture: LectureSummary;
  question: QuestionAnalytics;
};

export type TopicGroup = {
  key: string;
  topic: string;
  /** Flagged questions of the topic, weakest first. */
  questions: FlaggedQuestion[];
};

function accuracyOf(entry: FlaggedQuestion): number {
  return entry.question.accuracy ?? 0;
}

/**
 * Groups flagged questions by topic, so a topic that several questions (or
 * lectures) struggle with shows up once. The topic with the weakest question
 * comes first.
 */
export function groupByTopic(flagged: FlaggedQuestion[]): TopicGroup[] {
  const groups = new Map<string, TopicGroup>();
  const weakestFirst = [...flagged].sort(
    (a, b) => accuracyOf(a) - accuracyOf(b),
  );
  for (const entry of weakestFirst) {
    const topic = humanizeTopic(entry.question.topic_tag);
    const key = topic.toLocaleLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { key, topic, questions: [] };
      groups.set(key, group);
    }
    group.questions.push(entry);
  }
  return [...groups.values()];
}
