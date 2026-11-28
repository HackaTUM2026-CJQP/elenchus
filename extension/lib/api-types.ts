/**
 * Types of the backend endpoints the extension uses, written by hand from the
 * binding API contract (`.overnight/api-contract.md`) and the FastAPI schemas
 * in `backend/app/schemas/`. JSON keys stay snake_case, exactly as on the wire.
 * Seconds are seconds into the recording, datetimes are ISO 8601 strings and
 * IDs of questions and lectures are UUID strings.
 *
 * Dashboard-only endpoints (lecture list, question editing, analytics, PDF
 * upload) are deliberately left out: the extension never calls them.
 */

export type LectureStatus =
  | "pending"
  | "processing_first_chunk"
  | "first_chunk_ready"
  | "completed"
  | "failed";

export type Language = "de" | "en";

export type QuestionSource = "ai" | "lecturer";

/** A stretch of at least 30 s without speech, as TUM Live reports it. */
export interface Silence {
  start: number;
  end: number;
}

export interface BreakSlotOut {
  id: number;
  timestamp_sec: number;
  quality_score: number;
  reason: string | null;
}

export interface QuestionOut {
  id: string;
  lecture_id: string;
  tum_stream_id: number;
  covered_start_sec: number;
  covered_end_sec: number;
  /** Where the lecture explains the answer: the "Rewatch this part" target. */
  answer_timestamp_sec: number;
  topic_tag: string;
  question_text: string;
  /** Exactly four options, in stored order. */
  options: string[];
  /** Index into `options` (0..3). */
  correct_option_index: number;
  explanation: string;
  /** 1..10, higher means more important. */
  importance_score: number;
  source: QuestionSource;
  is_verified_by_lecturer: boolean;
  is_pinned_mandatory: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/** A practice question generated on demand; not stored with the lecture. */
export interface GeneratedQuestion {
  id: string;
  question_text: string;
  options: string[];
  correct_option_index: number;
  explanation: string;
  answer_timestamp_sec: number;
  covered_start_sec: number;
  covered_end_sec: number;
  topic_tag: string;
}

/**
 * The extension's form of `POST /api/lectures/ingest`. Only the course slug,
 * the stream ID and non-identifying hints from the watch response are sent:
 * never playlist URLs, cookies or anything tied to the student.
 */
export interface IngestRequest {
  course_slug: string;
  tum_stream_id: number;
  title?: string | null;
  duration_sec?: number | null;
  silences?: Silence[] | null;
}

export interface IngestResponse {
  lecture_id: string;
  tum_stream_id: number;
  status: LectureStatus;
  processed_until_sec: number;
  already_known: boolean;
}

export interface QuizDataOut {
  lecture_id: string;
  tum_stream_id: number;
  title: string;
  status: LectureStatus;
  error_message: string | null;
  /** Recording second up to which break slots and questions exist. */
  processed_until_sec: number;
  speech_start_sec: number;
  speech_end_sec: number | null;
  duration_sec: number | null;
  detected_language: Language;
  /** Sorted by `timestamp_sec`. */
  break_slots: BreakSlotOut[];
  /** Active questions only, sorted by `answer_timestamp_sec`. */
  questions: QuestionOut[];
}

export interface AttemptCreate {
  /** hex(SHA-256(<install id> + ":" + question_id)), 16..64 characters. */
  dedup_key: string;
  /** Index into the question's stored options; null when skipped. */
  selected_option_index: number | null;
  is_correct: boolean;
  rewatched_before_answer?: boolean;
  skipped?: boolean;
}

export interface AttemptRecorded {
  /** False when this install had already answered the question. */
  recorded: boolean;
}

export interface RephraseRequest {
  force_new?: boolean;
}

export interface RephraseOut {
  id: string;
  question_id: string;
  question_text: string;
  options: string[];
  correct_option_index: number;
  explanation: string;
  created_at: string;
}

export interface TimeWindow {
  start_sec: number;
  end_sec: number;
}

/**
 * What to practice. Without any selector the backend uses the whole
 * processed part of the lecture.
 */
export interface WeakSpotRequest {
  question_ids?: string[] | null;
  time_windows?: TimeWindow[] | null;
  topic_tags?: string[] | null;
  /** 1..5, default 3. */
  count?: number;
}

export interface WeakSpotQuestionsOut {
  questions: GeneratedQuestion[];
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ExplainRequest {
  current_time_sec: number;
  /** The conversation so far, ending with the user's message; empty asks for
   * the initial explanation. */
  messages: ChatMessage[];
  /** The current video frame as JPEG or PNG (<= 4 MB), base64 with or
   * without a `data:` prefix. */
  frame_image_base64?: string | null;
}

export interface ExplainOut {
  reply: string;
  window_start_sec: number;
  window_end_sec: number;
  language: Language;
}
