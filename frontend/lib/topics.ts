import type { LectureSummary, NeedsAttentionItem } from "@/lib/api-client";
import { humanizeTopic } from "@/lib/format";

export type FlaggedQuestion = {
  lecture: LectureSummary;
  item: NeedsAttentionItem;
};

export type TopicGroup = {
  key: string;
  topic: string;
  /** Accuracy of the topic's weakest question. */
  lowestAccuracy: number;
  /** Answers to the topic's flagged questions. */
  answers: number;
  /** Flagged questions, weakest first. */
  questions: FlaggedQuestion[];
  /** Lectures the topic came up in, each with its weakest question. */
  lectures: FlaggedQuestion[];
};

/**
 * Groups the backend's needs-attention questions by topic, so a topic that
 * several questions (or lectures) struggle with shows up once. Topics with the
 * weakest question come first.
 */
export function groupByTopic(flagged: FlaggedQuestion[]): TopicGroup[] {
  const groups = new Map<string, TopicGroup>();
  const sorted = [...flagged].sort((a, b) => a.item.accuracy - b.item.accuracy);
  for (const entry of sorted) {
    const topic = humanizeTopic(entry.item.topic_tag);
    const key = topic.toLocaleLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        topic,
        lowestAccuracy: entry.item.accuracy,
        answers: 0,
        questions: [],
        lectures: [],
      };
      groups.set(key, group);
    }
    group.answers += entry.item.attempts;
    group.questions.push(entry);
    if (
      !group.lectures.some(
        (known) => known.lecture.tum_stream_id === entry.lecture.tum_stream_id,
      )
    ) {
      group.lectures.push(entry);
    }
  }
  return [...groups.values()];
}
