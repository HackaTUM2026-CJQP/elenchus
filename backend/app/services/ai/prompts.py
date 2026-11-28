"""Prompts for the Bedrock AI provider.

Long material (transcript, slides, PDF text) comes first in tagged blocks and
the instructions last, which works best for long-context prompts. Every JSON
task states its exact output format; times are always seconds into the
recording, the frame the transcript lines are labelled with, so the model can
copy them instead of converting.
"""

from collections.abc import Sequence

from app.models import Language
from app.services.ai.base import (
    ChunkContext,
    LectureContext,
    LectureInfo,
    QuestionToRephrase,
    SlideNote,
)
from app.services.timeline import Section, Silence, format_timestamp
from app.services.transcription.base import TranscriptSegment

LANGUAGE_NAMES: dict[Language, str] = {"de": "German", "en": "English"}
OPTION_LETTERS = "ABCD"

# Upper bounds that keep prompts within a comfortable context size.
MAX_TRANSCRIPT_CHARS = 160_000
MAX_SLIDES_CHARS = 30_000
MAX_EXPLAIN_TRANSCRIPT_CHARS = 20_000
MAX_DECK_CHARS = 12_000

JSON_ONLY = (
    "Reply with exactly one JSON object and nothing else: no prose before or "
    "after it, no markdown code fences, no comments."
)


def language_name(language: Language) -> str:
    return LANGUAGE_NAMES.get(language, "English")


# Formatting


def format_transcript(
    segments: Sequence[TranscriptSegment], max_chars: int = MAX_TRANSCRIPT_CHARS
) -> str:
    """``[start-end] text`` lines; an overly long transcript keeps evenly
    spaced lines so every part of it stays represented."""
    lines = [
        f"[{segment.start_sec:.1f}-{segment.end_sec:.1f}] {segment.text}"
        for segment in segments
    ]
    total = sum(len(line) + 1 for line in lines)
    if total <= max_chars or not lines:
        return "\n".join(lines) or "(no transcript)"
    keep = max(1, int(len(lines) * max_chars / total))
    step = len(lines) / keep
    sampled = [lines[int(index * step)] for index in range(keep)]
    return "(long transcript: evenly spaced excerpts)\n" + "\n".join(sampled)


def format_slides(
    slides: Sequence[SlideNote], max_chars: int = MAX_SLIDES_CHARS
) -> str:
    blocks = []
    used = 0
    for slide in slides:
        block = f"[{slide.timestamp_sec:.1f}]\n{slide.markdown.strip()}"
        if used + len(block) > max_chars:
            break
        blocks.append(block)
        used += len(block) + 2
    return "\n\n".join(blocks) or "(no slides)"


def format_silences(silences: Sequence[Silence]) -> str:
    return (
        ", ".join(f"{silence.start:.1f}-{silence.end:.1f}" for silence in silences)
        or "(none)"
    )


def format_sections(sections: Sequence[Section]) -> str:
    return (
        "\n".join(f"[{section.start_sec:.1f}] {section.title}" for section in sections)
        or "(none: the lecturer set no sections in this part)"
    )


def _deck(text: str | None, max_chars: int = MAX_DECK_CHARS) -> str:
    if not text:
        return ""
    return f"\n<slide_deck_text>\n{text.strip()[:max_chars]}\n</slide_deck_text>\n"


def _lecture_header(lecture: LectureInfo) -> str:
    return f'Lecture: "{lecture.title}" (course: {lecture.course_name}).'


def _option_lines(options: Sequence[str]) -> str:
    return "\n".join(
        f"{OPTION_LETTERS[index]}) {option}" for index, option in enumerate(options)
    )


_QUESTION_RULES = """\
Question rules:
- Test understanding of the lecture's concepts: definitions, how and why things
  work, relationships, consequences, applying an idea to a small example. No
  trivia: no dates, jokes, organisational remarks, names of people (unless the
  concept is named after them) or numbers mentioned only in passing; nothing
  about slides, the lecturer or the order of the talk.
- Each question must be answerable from what the lecturer says in the given
  transcript (the slides only support it), with exactly one clearly correct
  option.
- Exactly 4 options, without letter prefixes. Distractors are plausible
  misconceptions or closely related ideas from the lecture, in the same style
  and of similar length as the correct option. Never "all/none of the above"
  or "both A and B".
- explanation: 1-2 sentences on why the correct option is right (and, if it
  helps, why the most tempting distractor is wrong). Refer to options by their
  content, never by letter or position: the options are shuffled later.
- topic_tag: the concept in 1-4 words.
- importance_score: 1-10 (10 = core concept the rest of the course builds on,
  1 = minor detail)."""

_QUESTION_JSON = (
    '{"question_text": "...", "options": ["...", "...", "...", "..."], '
    '"correct_option_index": 0, "explanation": "...", "covered_start_sec": 0.0, '
    '"covered_end_sec": 0.0, "answer_timestamp_sec": 0.0, "topic_tag": "...", '
    '"importance_score": 7}'
)


# Slide notes


def slides_system(language: Language) -> str:
    return (
        "You turn frames of recorded university lectures into concise notes of "
        "what is on screen, so a quiz generator can use them as context. "
        f"Write descriptions in {language_name(language)}, but copy slide text, "
        "code and formulas in their original language. " + JSON_ONLY
    )


def slides_frame_label(number: int, timestamp_sec: float) -> str:
    return f"Frame {number} (at {timestamp_sec:.1f} s):"


def slides_instructions(frame_count: int) -> str:
    return f"""\
Above are {frame_count} frame(s) of a lecture recording, in time order.

For every frame, decide whether it shows lecture content (a slide, code, a
whiteboard or tablet drawing, a diagram, a document, a demo). If it does, write
concise markdown (at most about 120 words):
- the slide title as "### Title",
- the key bullet points, keeping the original wording,
- formulas in LaTeX between $...$,
- the essence of code (language, what it does, important lines),
- a one-sentence description of any diagram, plot or picture and what it shows.
Leave out logos, page numbers, footers and navigation elements.

Set "is_slide" to false (and "markdown" to "") when the frame only shows the
lecturer or the room, a blank or loading screen, or a desktop without content.

Output format:
{{"frames": [{{"frame": 1, "is_slide": true, "markdown": "### Title\\n- ..."}}]}}
with one entry per frame, "frame" being the frame number given above."""


# Chunk planning (break slots + questions)


def plan_system(language: Language) -> str:
    return (
        "You are an experienced university teaching assistant who designs "
        "active-recall quizzes for recorded lectures. You find pause points at "
        "topic changes, never in the middle of a sentence or an explanation, and "
        "write conceptual multiple-choice questions in "
        f"{language_name(language)} about what the lecturer says. " + JSON_ONLY
    )


def plan_prompt(context: ChunkContext) -> str:
    language = language_name(context.language)
    start, end = context.chunk_start_sec, context.chunk_end_sec
    minutes = max(1.0, (end - start) / 60)
    slot_count = max(1, round(minutes / 5.5))
    position = []
    if context.is_first_chunk:
        position.append("This is the beginning of the lecture.")
    if context.is_last_chunk:
        position.append("This part ends the lecture.")
    existing = "\n".join(f"- {text}" for text in context.existing_questions[:80])
    existing_block = (
        f"\nDo not repeat or closely paraphrase these existing questions:\n{existing}\n"
        if existing
        else ""
    )
    count = (
        f"{context.min_questions}-{context.max_questions}"
        if context.min_questions != context.max_questions
        else str(context.max_questions)
    )
    return f"""\
{_lecture_header(context.lecture)}
This part covers {start:.1f} s to {end:.1f} s of the recording \
({format_timestamp(start)} to {format_timestamp(end)}, about {minutes:.0f} min). \
{" ".join(position)}
All times are seconds into the recording.

<transcript format="[start-end] text">
{format_transcript(context.segments)}
</transcript>

<sections note="chapters the lecturer set on TUM Live: [start time] title; \
each start is a topic change">
{format_sections(context.sections)}
</sections>

<slides format="[time] markdown of the slide on screen from that time">
{format_slides(context.slides)}
</slides>

<silences note="stretches of at least 30 s without speech; TUM Live reports \
only these long ones">
{format_silences(context.silences)}
</silences>
{_deck(context.uploaded_slides_text)}
Do two things for this part of the lecture.

1. break_slots: where the video pauses for a quiz. Pause at topic changes:
   the lecturer has finished one topic, including the explanation, example
   or derivation that belongs to it, and is about to start the next. Never
   pause in the middle of a sentence, and never in the middle of an
   explanation, derivation, enumeration or example. Choose pause points in
   this order of preference:
   a. a section start from <sections>: pause right before it, at the END
      time of the last transcript line that ends before the section starts;
   b. the end of a transcript sentence after which the lecturer moves on to
      a new topic or slide: use the END time of that transcript line;
   c. only where neither exists nearby, the start of a silence from
      <silences>.
   timestamp_sec is never a time inside a transcript line. Space the pauses
   roughly every 4-7 minutes (about {slot_count} here), none in the first 90 s
   of the lecture. quality_score is 0..1 (1 = clear topic change at a section
   start); reason names, in a few words, the topic that has just ended.

2. questions: {count} multiple-choice questions in {language} about this part,
   spread over the whole part. The transcript text is what the lecturer
   actually said: write every question about content it explains. Slides and
   the slide deck only help to understand the transcript (names, formulas,
   diagrams); don't ask about anything the lecturer doesn't talk about.
   - covered_start_sec / covered_end_sec: the span of the lecture the question
     is about, inside {start:.1f}-{end:.1f}.
   - answer_timestamp_sec: the start time of the transcript line where the
     lecturer explains the answer ("Rewatch this part" jumps there), inside
     {start:.1f}-{end:.1f}.
   - Write every question, option, explanation and topic_tag in {language}.

{_QUESTION_RULES}
{existing_block}
Output format:
{{"break_slots": [{{"timestamp_sec": 0.0, "quality_score": 0.9, "reason": "..."}}],
 "questions": [{_QUESTION_JSON}]}}"""


# Rephrasing


def rephrase_system(language: Language) -> str:
    return (
        "You rewrite multiple-choice questions for spaced retrieval practice: the "
        "same concept, asked in a fresh way, so a student can't answer from "
        "memory of the wording or the option layout. Write in "
        f"{language_name(language)}. " + JSON_ONLY
    )


def rephrase_prompt(
    question: QuestionToRephrase, context: LectureContext, target_index: int
) -> str:
    language = language_name(context.lecture.language)
    correct = question.options[question.correct_option_index]
    previous = "\n".join(f"- {text}" for text in question.previous_rephrasings[:20])
    previous_block = (
        f"\nEarlier rephrasings (yours must differ from these too):\n{previous}\n"
        if previous
        else ""
    )
    return f"""\
{_lecture_header(context.lecture)}

<transcript format="[start-end] text">
{format_transcript(context.segments, MAX_EXPLAIN_TRANSCRIPT_CHARS)}
</transcript>

<slides>
{format_slides(context.slides, MAX_SLIDES_CHARS // 3)}
</slides>
{_deck(context.uploaded_slides_text, MAX_DECK_CHARS // 2)}
<original_question topic="{question.topic_tag}">
{question.question_text}
{_option_lines(question.options)}
Correct: {OPTION_LETTERS[question.correct_option_index]}) {correct}
Explanation: {question.explanation}
</original_question>
{previous_block}
Write ONE new multiple-choice question in {language} that tests exactly the
same concept and has the same correct answer in substance:
- Fresh wording: approach it from a different angle (for example ask for the
  reason, a consequence, an application to a small scenario, or the reverse
  direction), not just synonyms.
- Fresh distractors: do not reuse the original's wrong options; make them
  plausible misconceptions from the same topic.
- The correct answer may be reworded. Put it at index {target_index} \
(option {OPTION_LETTERS[target_index]}).
- Exactly 4 distinct options without letter prefixes; never "all/none of the
  above".
- explanation: 1-2 sentences on why the correct option is right, referring
  to options by their content, never by letter or position.

Output format:
{{"question_text": "...", "options": ["...", "...", "...", "..."], \
"correct_option_index": {target_index}, "explanation": "..."}}"""


# Weak-spot practice


def weak_spot_system(language: Language) -> str:
    return (
        "You write targeted practice questions for a student who struggled with "
        f"parts of a recorded university lecture. Write in {language_name(language)}. "
        + JSON_ONLY
    )


def weak_spot_prompt(context: LectureContext, count: int) -> str:
    language = language_name(context.lecture.language)
    start, end = context.window_start_sec, context.window_end_sec
    focus = ", ".join(context.focus_topics[:20]) or "(the parts below)"
    avoid = "\n".join(f"- {text}" for text in context.avoid_questions[:80])
    avoid_block = (
        f"\nThe student has already seen these questions; ask different ones:\n{avoid}\n"
        if avoid
        else ""
    )
    return f"""\
{_lecture_header(context.lecture)}
The student struggled with: {focus}.
All times are seconds into the recording.

<transcript format="[start-end] text">
{format_transcript(context.segments)}
</transcript>

<slides format="[time] markdown">
{format_slides(context.slides)}
</slides>
{_deck(context.uploaded_slides_text)}
Write {count} NEW multiple-choice questions in {language} that help the student
master these topics, based only on the transcript and slides above. Prefer
questions that check understanding from a different angle than a first quiz
would (why/how, applying the idea, telling similar concepts apart).
- covered_start_sec / covered_end_sec and answer_timestamp_sec must be times of
  transcript lines above (between {start:.1f} and {end:.1f});
  answer_timestamp_sec is where the answer is explained.
- Write every question, option, explanation and topic_tag in {language}.

{_QUESTION_RULES}
{avoid_block}
Output format:
{{"questions": [{_QUESTION_JSON}]}}"""


# Explanations


def explain_system(language: Language) -> str:
    return f"""\
You are a friendly, precise tutor for a student watching a recorded university
lecture. The student paused the video and wants to understand what just
happened. Base your answers on the lecture context you are given (transcript,
slides and, if attached, the current video frame). If a question goes beyond
it, say so in one short sentence and then give a brief general explanation.

Answer in {language_name(language)}, even if the lecture or the context is in
another language. Keep it short: 3-6 sentences or up to 5 bullet points, plain
markdown without headings. Use the lecture's own terms, symbols and examples.
The student's player renders only basic markdown, so never write LaTeX or
$...$ math: write formulas in plain text with Unicode symbols, for example
L_i = Σ_(k≠y_i) max(0, s_k − s_(y_i) + 1). Don't mention that you were given a
transcript or slide notes; refer to times only as M:SS when it helps, never as
seconds."""


def explain_context(context: LectureContext, has_frame: bool) -> str:
    end = context.window_end_sec
    frame_note = (
        "The attached image is the video frame at the moment the student paused.\n"
        if has_frame
        else ""
    )
    return f"""\
{_lecture_header(context.lecture)}
The student paused at {format_timestamp(end)} ({end:.1f} s into the recording).

<transcript_last_minutes format="[start-end] text, seconds into the recording">
{format_transcript(context.segments, MAX_EXPLAIN_TRANSCRIPT_CHARS)}
</transcript_last_minutes>

<slides format="[time] markdown">
{format_slides(context.slides, MAX_SLIDES_CHARS // 3)}
</slides>
{_deck(context.uploaded_slides_text, MAX_DECK_CHARS // 2)}{frame_note}"""


def explain_initial_request() -> str:
    return (
        "Explain what just happened in the last few minutes of the lecture: the "
        "main idea, how it connects to what came before, and anything on the "
        "current slide that is easy to misunderstand."
    )


# Repair retry


def repair_prompt(problems: Sequence[str], truncated: bool) -> str:
    listed = "\n".join(f"- {problem}" for problem in problems[:15])
    cut = (
        "\nYour answer was cut off because it was too long: keep every text "
        "field shorter this time.\n"
        if truncated
        else ""
    )
    return f"""\
Your answer could not be used:
{listed}
{cut}
Reply again with the complete, corrected JSON object in exactly the requested
format. {JSON_ONLY}"""
