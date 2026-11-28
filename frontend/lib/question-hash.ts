/**
 * The open question of a lecture page lives in the URL hash
 * (`#question-<id>`). Kept apart from `question-selection`, which uses React
 * hooks, so Server Components can link to a question too.
 */
export const QUESTION_HASH_PREFIX = "#question-";

export function questionHash(questionId: string): string {
  return `${QUESTION_HASH_PREFIX}${questionId}`;
}

/** The link that opens a question's details on its lecture page. */
export function questionUrl(tumStreamId: number, questionId: string): string {
  return `/lectures/${tumStreamId}${questionHash(questionId)}`;
}
