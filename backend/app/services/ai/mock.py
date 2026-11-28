"""Mock AI provider (``MOCK_AWS=true``).

Deterministic, but built from the transcript and slides it is given, so it
works on mock lectures, seeded demo data and real transcripts alike:

- Questions come in two styles: "what is X?" with the lecture's own
  definitions of other terms as distractors, and fill-in-the-blank on a key
  sentence with other key terms of the lecture as distractors.
- Rephrasing rewords the stem, swaps in fresh distractors from the context and
  reshuffles the options so the correct answer moves.
- Explanations summarize the most substantial sentences of the window;
  follow-ups quote the sentences that best match the question.
"""

import random
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from app.models import OPTION_COUNT, Language
from app.services.ai.base import (
    AIProvider,
    BreakSlotDraft,
    ChatMessage,
    ChunkContext,
    ChunkPlan,
    FrameImage,
    LectureContext,
    QuestionDraft,
    QuestionToRephrase,
    RephrasedQuestion,
    SlideNote,
)
from app.services.media_base import Keyframe
from app.services.mock_content import (
    MockLectureScript,
    read_mock_frame_payload,
    seeded_int,
)
from app.services.text_analysis import (
    Definition,
    Term,
    blank_out,
    capitalize_first,
    contains_term,
    extract_terms,
    find_definition,
    keywords,
    overlap,
    sentence_score,
    split_sentences,
    word_set,
)
from app.services.timeline import (
    Chunk,
    fallback_break_slots,
    format_timestamp,
    pause_boundaries,
)
from app.services.transcription.base import TranscriptSegment

_FALLBACK_TERMS: dict[Language, tuple[str, ...]] = {
    "en": (
        "abstraction",
        "iteration",
        "normalization",
        "interpolation",
        "serialization",
        "parallelization",
        "memoization",
        "caching",
    ),
    "de": (
        "Abstraktion",
        "Iteration",
        "Normalisierung",
        "Interpolation",
        "Serialisierung",
        "Parallelisierung",
        "Memoisierung",
        "Zwischenspeicherung",
    ),
}
_ARTICLES = word_set("a an the der die das ein eine")
_QUOTATION_RE = re.compile(r"(“[^”]*”|„[^“]*“|\"[^\"]*\")")
_WORD_RE = re.compile(r"[A-Za-zÄÖÜäöüß]+")
# How long a definition or a new slide counts as the current topic.
RECENT_DEFINITION_SEC = 120.0
RECENT_SLIDE_SEC = 150.0
# Sentences shorter than this make poor gap texts (intros, transitions).
MIN_CLOZE_WORDS = 9

# Rephrasing: stem rewrites (first matching pattern wins), word swaps and
# framing prefixes, per language.
_REWRITES: dict[Language, tuple[tuple[re.Pattern[str], tuple[str, ...]], ...]] = {
    "en": (
        (
            re.compile(
                r"^Which term completes this statement from the lecture\?\s*(?P<rest>.+)$",
                re.DOTALL,
            ),
            (
                "Which word or phrase fills the gap? {rest}",
                "Complete the gap with the matching term: {rest}",
                "What is missing in this statement from the lecture? {rest}",
            ),
        ),
        (
            re.compile(
                r"^According to the lecture, what is (?P<rest>.+)\?$", re.DOTALL
            ),
            (
                "How did the lecture describe {rest}?",
                "Which description of {rest} matches the lecture?",
                "What best characterizes {rest}, as explained in the lecture?",
            ),
        ),
        (
            re.compile(
                r"^Which of the following (?P<noun>\w+) (?P<rest>.+)$", re.DOTALL
            ),
            (
                "Which of these {noun} {rest}",
                "Looking at the options, which of the {noun} {rest}",
            ),
        ),
        (
            re.compile(r"^What is (?P<rest>.+)\?$", re.DOTALL),
            ("What best describes {rest}?", "Which option correctly describes {rest}?"),
        ),
        (re.compile(r"^Why (?P<rest>.+)$", re.DOTALL), ("For what reason {rest}",)),
        (
            re.compile(
                r"^How (?!many\b|much\b|often\b|long\b|far\b)(?P<rest>.+)$", re.DOTALL
            ),
            ("In what way {rest}",),
        ),
        (re.compile(r"^When (?P<rest>.+)$", re.DOTALL), ("In which situation {rest}",)),
    ),
    "de": (
        (
            re.compile(
                r"^Welcher Begriff vervollständigt diese Aussage aus der Vorlesung\?"
                r"\s*(?P<rest>.+)$",
                re.DOTALL,
            ),
            (
                "Welcher Begriff gehört in die Lücke? {rest}",
                "Ergänzen Sie den passenden Begriff: {rest}",
                "Was fehlt in dieser Aussage aus der Vorlesung? {rest}",
            ),
        ),
        (
            re.compile(r"^Was ist laut Vorlesung (?P<rest>.+)\?$", re.DOTALL),
            (
                "Wie wurde {rest} in der Vorlesung beschrieben?",
                "Wie wurde {rest} in der Vorlesung erklärt?",
                "Was genau ist laut Vorlesung {rest}?",
            ),
        ),
        (
            re.compile(r"^Welche der folgenden (?P<rest>.+)$", re.DOTALL),
            ("Welche dieser {rest}", "Welche der unten stehenden {rest}"),
        ),
        (re.compile(r"^Warum (?P<rest>.+)$", re.DOTALL), ("Aus welchem Grund {rest}",)),
        (re.compile(r"^Wozu (?P<rest>.+)$", re.DOTALL), ("Zu welchem Zweck {rest}",)),
        (
            re.compile(r"^Wann (?P<rest>.+)$", re.DOTALL),
            ("In welcher Situation {rest}",),
        ),
        (
            re.compile(
                r"^Wie (?!viele\b|viel\b|oft\b|lange\b)(?P<rest>.+)$", re.DOTALL
            ),
            ("Auf welche Weise {rest}",),
        ),
    ),
}
_SYNONYMS: dict[Language, dict[str, str]] = {
    "en": {
        "correct": "accurate",
        "true": "accurate",
        "false": "inaccurate",
        "statement": "claim",
        "statements": "claims",
        "describes": "characterizes",
        "main": "central",
        "important": "essential",
        "purpose": "goal",
        "advantage": "benefit",
        "advantages": "benefits",
        "problem": "issue",
        "method": "approach",
    },
    "de": {
        "richtig": "zutreffend",
        "korrekt": "zutreffend",
        "falsch": "unzutreffend",
        "Aussage": "Behauptung",
        "Aussagen": "Behauptungen",
        "beschreibt": "charakterisiert",
        "wichtig": "wesentlich",
        "Methode": "Vorgehensweise",
        "Vorteil": "Nutzen",
        "Problem": "Schwierigkeit",
    },
}
_PREFIXES: dict[Language, tuple[str, ...]] = {
    "en": (
        "Recall the part about {topic}: {text}",
        "Think back to the section on {topic}. {text}",
        "Quick check on {topic}: {text}",
    ),
    "de": (
        "Erinnern Sie sich an den Teil zu {topic}: {text}",
        "Denken Sie an den Abschnitt über {topic} zurück. {text}",
        "Kurzer Check zu {topic}: {text}",
    ),
}
_EXPLANATION_PREFIXES: dict[Language, tuple[str, ...]] = {
    "en": ("In short: ", "Remember: ", "Key idea: "),
    "de": ("Kurz gesagt: ", "Merke: ", "Kernidee: "),
}
_LOWERCASE_STARTERS = word_set(
    """which what why how when where who is are does do can a an the
    welche welcher welches was warum wie wann wo wer ist sind kann"""
)


@dataclass(frozen=True, slots=True)
class _Sentence:
    text: str
    start_sec: float
    end_sec: float


class MockAIProvider(AIProvider):
    def describe_slides(
        self, frames: Sequence[Keyframe], language: Language
    ) -> list[SlideNote]:
        scripts: dict[str, MockLectureScript] = {}
        notes = []
        for frame in frames:
            payload = read_mock_frame_payload(frame.jpeg)
            seed = payload.get("seed") if payload else None
            if not isinstance(seed, str):
                continue  # not a mock frame: nothing known about its content
            script = scripts.setdefault(seed, MockLectureScript(seed, language))
            section = script.section_at(frame.timestamp_sec)
            notes.append(
                SlideNote(frame.timestamp_sec, section.slide_markdown(language))
            )
        return notes

    def plan_chunk(self, context: ChunkContext) -> ChunkPlan:
        generator = _QuestionGenerator(
            context.language,
            context.segments,
            context.slides,
            seed=f"chunk:{context.lecture.tum_stream_id}:{context.chunk_start_sec}",
            avoid=context.existing_questions,
        )
        questions = generator.generate(
            context.chunk_start_sec, context.chunk_end_sec, context.max_questions
        )
        return ChunkPlan(break_slots=self._break_slots(context), questions=questions)

    def rephrase_question(
        self, question: QuestionToRephrase, context: LectureContext, language: Language
    ) -> RephrasedQuestion:
        variant = len(question.previous_rephrasings)
        rng = random.Random(seeded_int("rephrase", question.question_id, variant))
        seen = {
            text.casefold()
            for text in (question.question_text, *question.previous_rephrasings)
        }
        candidates = _stem_variants(
            question.question_text, question.topic_tag, language
        )
        rotation = variant % len(candidates) if candidates else 0
        ordered = candidates[rotation:] + candidates[:rotation]
        new_text = next((text for text in ordered if text.casefold() not in seen), None)
        if new_text is None:
            prefixes = _EXPLANATION_PREFIXES[language]
            new_text = (
                f"{prefixes[variant % len(prefixes)]}{question.question_text} "
                f"({variant + 1})"
            )

        correct = question.options[question.correct_option_index]
        distractors = [
            option
            for index, option in enumerate(question.options)
            if index != question.correct_option_index
        ]
        fresh = _fresh_distractors(question, context, language, rng)
        for slot, replacement in zip(rng.sample(range(len(distractors)), 2), fresh):
            distractors[slot] = replacement

        options = [correct, *distractors]
        for _ in range(6):
            rng.shuffle(options)
            if options.index(correct) != question.correct_option_index:
                break
        return RephrasedQuestion(
            question_text=new_text,
            options=options,
            correct_option_index=options.index(correct),
            explanation=_reword_explanation(question, context, language, variant),
        )

    def weak_spot_questions(
        self, context: LectureContext, count: int, language: Language
    ) -> list[QuestionDraft]:
        generator = _QuestionGenerator(
            language,
            context.segments,
            context.slides,
            seed=(
                f"weak:{context.lecture.tum_stream_id}:{context.window_start_sec}:"
                f"{context.window_end_sec}:{'|'.join(context.focus_topics)}"
            ),
            avoid=context.avoid_questions,
            focus=context.focus_topics,
        )
        return generator.generate(
            context.window_start_sec, context.window_end_sec, count
        )

    def explain(
        self,
        context: LectureContext,
        messages: Sequence[ChatMessage],
        frame: FrameImage | None,
        language: Language,
    ) -> str:
        sentences = _sentences(context.segments)
        slide = _latest_slide(context.slides, context.window_end_sec)
        title = _slide_title(slide) if slide else None
        if not messages:
            return _initial_explanation(context, sentences, title, language)
        question = messages[-1].content.strip()
        return _follow_up(context, sentences, slide, title, question, language)

    def _break_slots(self, context: ChunkContext) -> list[BreakSlotDraft]:
        chunk = Chunk(
            start_sec=int(context.chunk_start_sec),
            end_sec=int(context.chunk_end_sec),
            is_first=context.is_first_chunk,
            is_last=context.is_last_chunk,
        )
        # The same pause points the planning prompt asks Bedrock for: section
        # starts first, then sentence ends, silences only as a fallback.
        boundaries = pause_boundaries(
            context.segments,
            context.silences,
            context.chunk_start_sec,
            context.chunk_end_sec,
            sections=context.sections,
            continues_after_end=not context.is_last_chunk,
        )
        terms = extract_terms(
            (segment.text for segment in context.segments),
            emphasized=(slide.markdown for slide in context.slides),
        )
        slots = []
        for proposal in fallback_break_slots(
            boundaries, chunk=chunk, speech_start_sec=context.chunk_start_sec
        ):
            topic = (
                None
                if proposal.kind == "section"  # the section's title says it all
                else _topic_before(
                    proposal.timestamp_sec, context.slides, context.segments, terms
                )
            )
            reason = (
                f"The explanation of {topic} has just finished"
                if topic
                else proposal.reason
            )
            slots.append(
                BreakSlotDraft(
                    timestamp_sec=proposal.timestamp_sec,
                    quality_score=proposal.quality_score,
                    reason=reason,
                )
            )
        return slots


class _QuestionGenerator:
    """Builds questions from one context; never asks about a term twice."""

    def __init__(
        self,
        language: Language,
        segments: Sequence[TranscriptSegment],
        slides: Sequence[SlideNote],
        *,
        seed: str,
        avoid: Sequence[str] = (),
        focus: Sequence[str] = (),
    ) -> None:
        self.language = language
        self.seed = seed
        self.sentences = _sentences(segments)
        self.slides = sorted(slides, key=lambda slide: slide.timestamp_sec)
        self.terms = extract_terms(
            (sentence.text for sentence in self.sentences),
            emphasized=(slide.markdown for slide in self.slides),
        )
        self.max_score = max((term.score for term in self.terms), default=1.0)
        self.focus = [topic.casefold() for topic in focus if topic.strip()]

        self.definitions: list[tuple[Definition, _Sentence]] = []
        seen_terms: set[str] = set()
        for sentence in self.sentences:
            definition = find_definition(sentence.text, language)
            if definition and definition.term.casefold() not in seen_terms:
                seen_terms.add(definition.term.casefold())
                self.definitions.append((definition, sentence))

        # Terms the existing questions already ask about are skipped at first.
        avoided = " ".join(avoid).casefold()
        self.avoid_texts = {text.casefold() for text in avoid}
        self.asked: set[str] = set()  # terms of this generator's own questions
        self.used: set[str] = {
            term.key for term in self.terms if avoided and term.key in avoided
        }
        self.used |= {
            definition.term.casefold()
            for definition, _ in self.definitions
            if avoided and definition.term.casefold() in avoided
        }

    def generate(
        self, start_sec: float, end_sec: float, count: int
    ) -> list[QuestionDraft]:
        """Up to ``count`` questions spread over ``[start_sec, end_sec]``,
        alternating the two styles; windows without material are made up for
        from the whole range."""
        if count <= 0 or not self.sentences:
            return []
        width = max(1.0, (end_sec - start_sec) / count)
        windows = [
            (start_sec + index * width, min(end_sec, start_sec + (index + 1) * width))
            for index in range(count)
        ]
        drafts: list[QuestionDraft] = []
        for index, (window_start, window_end) in enumerate(windows):
            draft = self._question(window_start, window_end, index)
            if draft is not None:
                drafts.append(draft)
        index = len(windows)
        for relaxed in (False, True):
            if relaxed:
                # Out of fresh terms: ask about known ones again, in new wording.
                self.used = set(self.asked)
            while len(drafts) < count:
                draft = self._question(start_sec, end_sec, index)
                index += 1
                if draft is None:
                    break
                drafts.append(draft)
        return sorted(drafts, key=lambda draft: draft.answer_timestamp_sec)

    def _question(
        self, start_sec: float, end_sec: float, index: int
    ) -> QuestionDraft | None:
        in_window = [s for s in self.sentences if start_sec <= s.start_sec < end_sec]
        if not in_window:
            return None
        builders: list[
            Callable[[list[_Sentence], float, float, int], QuestionDraft | None]
        ]
        builders = [self._definition_question, self._cloze_question]
        if index % 2:
            builders.reverse()
        for build in builders:
            draft = build(in_window, start_sec, end_sec, index)
            if (
                draft is not None
                and draft.question_text.casefold() not in self.avoid_texts
            ):
                return draft
        return None

    def _definition_question(
        self, in_window: list[_Sentence], start_sec: float, end_sec: float, index: int
    ) -> QuestionDraft | None:
        window_ids = {id(sentence) for sentence in in_window}
        candidates = [
            (definition, sentence)
            for definition, sentence in self.definitions
            if id(sentence) in window_ids
            and definition.term.casefold() not in self.used
        ]
        candidates.sort(key=lambda item: not self._is_focus(item[0].term))
        if not candidates:
            return None
        definition, sentence = candidates[0]
        others: dict[str, str] = {}
        for other, _ in self.definitions:
            text = capitalize_first(other.definition)
            if other.term.casefold() != definition.term.casefold():
                others.setdefault(text.casefold(), text)
        correct = capitalize_first(definition.definition)
        others.pop(correct.casefold(), None)
        if len(others) < OPTION_COUNT - 1:
            return None
        rng = self._rng("definition", definition.term, index)
        options, correct_index = _shuffled(
            correct, rng.sample(sorted(others.values()), OPTION_COUNT - 1), rng
        )
        self.used.add(definition.term.casefold())
        self.asked.add(definition.term.casefold())
        subject = self._subject(definition)
        timestamp = format_timestamp(sentence.start_sec)
        if self.language == "de":
            text = f"Was ist laut Vorlesung {subject}?"
            explanation = (
                f"Bei {timestamp} wird es in der Vorlesung definiert: „{sentence.text}“"
            )
        else:
            text = f"According to the lecture, what is {subject}?"
            explanation = f"At {timestamp} the lecture defines it: “{sentence.text}”"
        return QuestionDraft(
            question_text=text,
            options=options,
            correct_option_index=correct_index,
            explanation=explanation,
            covered_start_sec=start_sec,
            covered_end_sec=end_sec,
            answer_timestamp_sec=sentence.start_sec,
            topic_tag=capitalize_first(definition.term),
            importance_score=round(7.5 + rng.uniform(0, 2), 1),
        )

    def _cloze_question(
        self, in_window: list[_Sentence], start_sec: float, end_sec: float, index: int
    ) -> QuestionDraft | None:
        best: tuple[float, _Sentence, Term] | None = None
        for sentence in in_window:
            word_count = len(sentence.text.split())
            if (
                sentence.text.rstrip().endswith("?")
                or not MIN_CLOZE_WORDS <= word_count <= 45
            ):
                continue
            for term in self.terms:
                if (
                    term.key in self.used
                    or not _gap_term(term, self.language)
                    or not contains_term(sentence.text, term.text)
                ):
                    continue
                score = term.score * (1.3 if term.words > 1 else 1.0)
                if self._is_focus(term.text):
                    score *= 3
                if best is None or score > best[0]:
                    best = (score, sentence, term)
                break  # the sentence's strongest term
        if best is None:
            return None
        _, sentence, term = best
        cloze = blank_out(sentence.text, term.text)
        rng = self._rng("cloze", term.key, index)
        distractors = self._distractor_terms(term, rng)
        if cloze is None or len(distractors) < OPTION_COUNT - 1:
            return None
        options, correct_index = _shuffled(term.text, distractors, rng)
        self.used.add(term.key)
        self.asked.add(term.key)
        timestamp = format_timestamp(sentence.start_sec)
        if self.language == "de":
            text = f"Welcher Begriff vervollständigt diese Aussage aus der Vorlesung? „{cloze}“"
            explanation = (
                f"Bei {timestamp} heißt es in der Vorlesung: „{sentence.text}“"
            )
        else:
            text = f"Which term completes this statement from the lecture? “{cloze}”"
            explanation = f"At {timestamp} the lecture says: “{sentence.text}”"
        topic = self._topic_at(sentence)
        return QuestionDraft(
            question_text=text,
            options=options,
            correct_option_index=correct_index,
            explanation=explanation,
            covered_start_sec=start_sec,
            covered_end_sec=end_sec,
            answer_timestamp_sec=sentence.start_sec,
            topic_tag=topic or capitalize_first(term.text),
            importance_score=round(3 + 6 * min(1.0, term.score / self.max_score), 1),
        )

    def _distractor_terms(self, answer: Term, rng: random.Random) -> list[str]:
        def compatible(term: Term) -> bool:
            return (
                term.key != answer.key
                and not _overlapping(term.key, answer.key)
                and _gap_term(term, self.language)
            )

        same_shape = [
            term
            for term in self.terms
            if compatible(term) and (term.words > 1) == (answer.words > 1)
        ]
        pool = same_shape or [term for term in self.terms if compatible(term)]
        top = pool[:12]
        picks = [term.text for term in rng.sample(top, min(OPTION_COUNT - 1, len(top)))]
        for fallback in _FALLBACK_TERMS[self.language]:
            if len(picks) >= OPTION_COUNT - 1:
                break
            if (
                not _overlapping(fallback.casefold(), answer.key)
                and fallback not in picks
            ):
                picks.append(fallback)
        return picks[: OPTION_COUNT - 1]

    def _topic_at(self, sentence: _Sentence) -> str | None:
        """What a sentence is about: the term it defines, else the term defined
        shortly before it, else the slide on screen if it changed recently."""
        own = find_definition(sentence.text, self.language)
        if own is not None:
            return capitalize_first(own.term)
        recent = [
            definition.term
            for definition, defined_in in self.definitions
            if 0 <= sentence.start_sec - defined_in.start_sec <= RECENT_DEFINITION_SEC
        ]
        if recent:
            return capitalize_first(recent[-1])
        slide = _latest_slide(self.slides, sentence.start_sec)
        if (
            slide is not None
            and 0 <= sentence.start_sec - slide.timestamp_sec <= RECENT_SLIDE_SEC
        ):
            return _slide_title(slide)
        return None

    def _subject(self, definition: Definition) -> str:
        """The defined subject as it reads mid-sentence: "a hash table",
        "gradient descent" (the term's usual spelling), "Big O notation"."""
        words = definition.subject.split()
        article = words[0].casefold() if words[0].casefold() in _ARTICLES else None
        core = " ".join(words[1:]) if article else definition.subject
        usual = next(
            (term.text for term in self.terms if term.key == core.casefold()), None
        )
        if usual is None and core[:1].isupper() and core[1:2].islower():
            usual = core[:1].lower() + core[1:] if self.language == "en" else core
        core = usual or core
        return f"{article} {core}" if article else core

    def _is_focus(self, text: str) -> bool:
        folded = text.casefold()
        return any(topic in folded or folded in topic for topic in self.focus)

    def _rng(self, *parts: object) -> random.Random:
        return random.Random(seeded_int(self.seed, *parts))


def _sentences(segments: Sequence[TranscriptSegment]) -> list[_Sentence]:
    """Transcript segments split into sentences, with time shared out by length."""
    sentences = []
    for segment in sorted(segments, key=lambda segment: segment.start_sec):
        parts = split_sentences(segment.text)
        if len(parts) <= 1:
            if segment.text.strip():
                sentences.append(
                    _Sentence(segment.text.strip(), segment.start_sec, segment.end_sec)
                )
            continue
        total = sum(len(part) for part in parts)
        cursor = segment.start_sec
        for part in parts:
            duration = (segment.end_sec - segment.start_sec) * len(part) / total
            sentences.append(
                _Sentence(part, round(cursor, 2), round(cursor + duration, 2))
            )
            cursor += duration
    return sentences


def _shuffled(
    correct: str, distractors: Sequence[str], rng: random.Random
) -> tuple[list[str], int]:
    options = [correct, *distractors]
    rng.shuffle(options)
    return options, options.index(correct)


def _gap_term(term: Term, language: Language) -> bool:
    """Whether a term works as a gap answer or distractor: noun-like, and a
    phrase only when the lecture says it at least twice (filters out chance
    word pairs such as "rate determines")."""
    return _noun_like(term.text, language) and (term.words == 1 or term.count >= 2)


def _noun_like(term: str, language: Language) -> bool:
    """Whether a term can stand in a gap as a noun phrase: German nouns are
    capitalized; English terms without adverbs or past participles."""
    words = term.split()
    if language == "de":
        return words[-1][:1].isupper()
    return not any(word.casefold().endswith("ly") for word in words) and not words[
        -1
    ].casefold().endswith("ed")


def _overlapping(first: str, second: str) -> bool:
    if first in second or second in first:
        return True
    return bool(set(first.split()) & set(second.split()))


def _latest_slide(slides: Sequence[SlideNote], time_sec: float) -> SlideNote | None:
    shown = [slide for slide in slides if slide.timestamp_sec <= time_sec]
    if shown:
        return max(shown, key=lambda slide: slide.timestamp_sec)
    return min(slides, key=lambda slide: slide.timestamp_sec) if slides else None


def _slide_title(slide: SlideNote | None) -> str | None:
    if slide is None:
        return None
    for line in slide.markdown.splitlines():
        title = line.strip().lstrip("#").strip().strip("*").strip()
        if title:
            return title[:120]
    return None


def _topic_before(
    time_sec: float,
    slides: Sequence[SlideNote],
    segments: Sequence[TranscriptSegment],
    terms: Sequence[Term],
) -> str | None:
    title = _slide_title(_latest_slide(slides, time_sec))
    if title:
        return title
    recent = " ".join(
        segment.text
        for segment in segments
        if time_sec - 180 <= segment.start_sec < time_sec
    )
    return next((term.text for term in terms if contains_term(recent, term.text)), None)


def _stem_variants(text: str, topic: str, language: Language) -> list[str]:
    variants: list[str] = []
    for pattern, templates in _REWRITES[language]:
        match = pattern.match(text.strip())
        if match is not None:
            variants.extend(
                template.format(**match.groupdict()) for template in templates
            )
            break
    swapped = _swap_words(text, language)
    if swapped != text:
        variants.append(swapped)
    topic = topic.strip() or ("this topic" if language == "en" else "diesem Thema")
    for base in (*variants[:1], text):
        for prefix in _PREFIXES[language]:
            variants.append(prefix.format(topic=topic, text=_soften_start(base)))
    unique: list[str] = []
    for variant in variants:
        if variant not in unique and variant != text:
            unique.append(variant)
    return unique


def _swap_words(text: str, language: Language) -> str:
    """Swap words for synonyms, leaving quotations of the lecture untouched."""

    def replace(match: re.Match[str]) -> str:
        word = match.group(0)
        swap = _SYNONYMS[language].get(word) or _SYNONYMS[language].get(word.lower())
        if swap is None:
            return word
        return capitalize_first(swap) if word[:1].isupper() else swap

    parts = _QUOTATION_RE.split(text)
    return "".join(
        part if index % 2 else _WORD_RE.sub(replace, part)
        for index, part in enumerate(parts)
    )


def _soften_start(text: str) -> str:
    """Lowercase the first word after a prefix when it is a plain question word."""
    first = text.split(" ", 1)[0]
    if first.casefold() in _LOWERCASE_STARTERS:
        return text[:1].lower() + text[1:]
    return text


def _fresh_distractors(
    question: QuestionToRephrase,
    context: LectureContext,
    language: Language,
    rng: random.Random,
) -> list[str]:
    """Up to two new wrong options in the style of the existing ones."""
    existing = {option.casefold() for option in question.options}
    if all(len(option.split()) <= 5 for option in question.options):
        terms = extract_terms(
            (segment.text for segment in context.segments),
            emphasized=(slide.markdown for slide in context.slides),
        )
        correct = question.options[question.correct_option_index].casefold()
        pool = [
            term.text
            for term in terms[:15]
            if term.key not in existing and not _overlapping(term.key, correct)
        ]
    else:
        pool = []
        for sentence in _sentences(context.segments):
            definition = find_definition(sentence.text, language)
            if definition is None:
                continue
            text = capitalize_first(definition.definition)
            if text.casefold() not in existing:
                existing.add(text.casefold())
                pool.append(text)
    return rng.sample(pool, min(2, len(pool)))


def _reword_explanation(
    question: QuestionToRephrase,
    context: LectureContext,
    language: Language,
    variant: int,
) -> str:
    explanation = question.explanation.strip()
    if not explanation:
        nearest = min(
            _sentences(context.segments),
            key=lambda sentence: abs(
                sentence.start_sec - question.answer_timestamp_sec
            ),
            default=None,
        )
        explanation = nearest.text if nearest else ""
    prefixes = _EXPLANATION_PREFIXES[language]
    return f"{prefixes[variant % len(prefixes)]}{_swap_words(explanation, language)}".strip()


def _last_distinct(items: Sequence[str], count: int) -> list[str]:
    """The last ``count`` distinct items, in their original order."""
    picked: list[str] = []
    for item in reversed(items):
        if item.casefold() not in {other.casefold() for other in picked}:
            picked.append(item)
        if len(picked) == count:
            break
    return picked[::-1]


def _statement_key(sentence: str) -> str:
    """A sentence without lead-ins such as "So, to summarize:", to spot repeats."""
    text = sentence.strip().rstrip(".!?…").casefold()
    for separator in (": ", "? "):
        if separator in text:
            text = text.rsplit(separator, 1)[1]
    return text.strip()


def _initial_explanation(
    context: LectureContext,
    sentences: list[_Sentence],
    title: str | None,
    language: Language,
) -> str:
    start = format_timestamp(context.window_start_sec)
    end = format_timestamp(context.window_end_sec)
    if not sentences:
        if title:
            if language == "de":
                return (
                    f"Zwischen {start} und {end} wurde nichts gesagt (vermutlich eine "
                    f"Pause). Die aktuelle Folie zeigt: {title}."
                )
            return (
                f"Nothing was said between {start} and {end} (probably a pause). "
                f"The current slide shows: {title}."
            )
        if language == "de":
            return f"Für {start} bis {end} gibt es noch kein Transkript."
        return f"There is no transcript for {start} to {end} yet."

    terms = extract_terms(
        (sentence.text for sentence in sentences),
        emphasized=(slide.markdown for slide in context.slides),
    )
    lecture_language = context.lecture.language
    ranked: list[_Sentence] = []
    statements: set[str] = set()
    for sentence in sorted(
        sentences,
        key=lambda sentence: -sentence_score(sentence.text, terms, lecture_language),
    ):
        statement = _statement_key(sentence.text)
        if statement not in statements:
            statements.add(statement)
            ranked.append(sentence)
        if len(ranked) == 3:
            break
    key_points = sorted(ranked, key=lambda sentence: sentence.start_sec)
    # Topics: the terms the window defines, else the slides shown, else key terms.
    defined = [
        definition.term
        for definition in (
            find_definition(sentence.text, lecture_language) for sentence in sentences
        )
        if definition is not None
    ]
    titles = [
        title
        for title in (
            _slide_title(slide)
            for slide in context.slides
            if slide.timestamp_sec <= context.window_end_sec
        )
        if title
    ]
    topics = (
        _last_distinct(defined, 2)
        or _last_distinct(titles, 2)
        or [term.text for term in terms[:2]]
    )
    minutes = max(1, round((context.window_end_sec - context.window_start_sec) / 60))
    bullet_list = "\n".join(f"- {sentence.text}" for sentence in key_points)
    if language == "de":
        topic_text = " und ".join(topics) if topics else "den aktuellen Stoff"
        lines = [
            f"In den letzten {minutes} Minuten ({start}–{end}) ging es um {topic_text}.",
            "Die wichtigsten Punkte:",
            bullet_list,
        ]
        if title:
            lines.append(f"Aktuelle Folie: {title}.")
    else:
        topic_text = " and ".join(topics) if topics else "the current material"
        lines = [
            (
                f"In the last {minutes} minutes ({start}–{end}) the lecture "
                f"covered {topic_text}."
            ),
            "Key points:",
            bullet_list,
        ]
        if title:
            lines.append(f"Current slide: {title}.")
    return "\n".join(lines)


def _follow_up(
    context: LectureContext,
    sentences: list[_Sentence],
    slide: SlideNote | None,
    title: str | None,
    question: str,
    language: Language,
) -> str:
    asked = question if len(question) <= 120 else f"{question[:117]}..."
    query = keywords(question)
    terms = extract_terms(sentence.text for sentence in sentences)
    lecture_language = context.lecture.language
    ranked = sorted(
        (sentence for sentence in sentences if overlap(query, sentence.text) > 0),
        key=lambda sentence: (
            -overlap(query, sentence.text),
            -sentence_score(sentence.text, terms, lecture_language),
        ),
    )[:2]
    slide_matches = (
        slide is not None and title is not None and overlap(query, slide.markdown) > 0
    )
    if ranked:
        quoted = [
            f"“{sentence.text}”"
            for sentence in sorted(ranked, key=lambda s: s.start_sec)
        ]
        if language == "de":
            reply = f"Zu „{asked}“: In der Vorlesung heißt es {quoted[0]}"
            if len(quoted) > 1:
                reply += f" Außerdem: {quoted[1]}"
            if slide_matches:
                reply += f" Die Folie „{title}“ fasst das zusammen."
        else:
            reply = f"About “{asked}”: the lecture says {quoted[0]}"
            if len(quoted) > 1:
                reply += f" It also says: {quoted[1]}"
            if slide_matches:
                reply += f" The slide “{title}” sums this up."
        return reply

    best = max(
        sentences,
        key=lambda sentence: sentence_score(sentence.text, terms, lecture_language),
        default=None,
    )
    if language == "de":
        if best is None:
            return f"Zu „{asked}“ gibt es in diesem Abschnitt noch kein Transkript."
        return (
            f"Die letzten Minuten behandeln „{asked}“ nicht direkt. Der Kernpunkt "
            f"war: „{best.text}“"
        )
    if best is None:
        return f"There is no transcript for this part yet, so I can't answer “{asked}”."
    return (
        f"The last minutes don't address “{asked}” directly. The main point was: "
        f"“{best.text}”"
    )
