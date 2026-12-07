"""Recording timeline: dead-air trimming, chunk planning and break slots.

All times are seconds into the recording, the frame TUM Live uses for
silences, sections and subtitles and that transcripts, slides, break slots and
questions are stored in. The player counts from the cut instead (player time =
recording time - startOffset); converting is the extension's job.

Break slots pause at topic changes and never mid-sentence: every slot sits on
a pause boundary, preferring a section start the lecturer set on TUM Live,
then the end of a transcript sentence, and a silence only as a fallback (TUM
Live reports only silences of 30 s or more, mostly before and after the
lecture). The AI planning prompt asks for the same order.

TUM Live's silence detection misses quiet lecturers: it can report half an
hour of speech as silent. So ingestion skips TUM Live's dead air only where a
speech detector finds no speech either (`split_range`, `has_lecture_speech`),
and drops the parts of its silences that the transcript shows spoken
(`without_speech`).
"""

import math
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

# Dead-air trimming (mission 3.4.1).
LEADING_SILENCE_MAX_START_SEC = 30
TRAILING_SILENCE_MAX_GAP_SEC = 60
DEAD_AIR_MIN_SEC = 120
# TUM Live's dead air is checked for speech in pieces this long; a piece with
# this much speech belongs to the lecture (a stray word or a microphone check
# before it doesn't).
DEAD_AIR_PIECE_SEC = 300
DEAD_AIR_MIN_SPEECH_SEC = 20.0
# What is left of a TUM Live silence once the transcript's speech is taken
# out counts as a silence only if it is this long (TUM Live's own minimum).
MIN_SILENCE_SEC = 30.0

# Break slots: a pause starts this long after the last word of a sentence
# (at most half the gap to the next segment, so it never cuts into it).
PAUSE_LEAD_SEC = 0.5
# Candidates are moved to the best pause boundary within this distance.
SNAP_MAX_SHIFT_SEC = 60.0
# The audio of a chunk is cut at its end, often mid-sentence; the transcriber
# still ends the cut-off sentence with a period. A last segment ending this
# close to a cut that the lecture continues after is no clean pause point.
CHUNK_CUT_MARGIN_SEC = 3.0
# A section start marks the pause boundary closest to it within this window
# (lecturers set chapter times by hand, to the second).
SECTION_MATCH_BEFORE_SEC = 30.0
SECTION_MATCH_AFTER_SEC = 5.0
# Two break slots closer than this collapse into the better one.
MIN_SLOT_GAP_SEC = 150.0
# No break slot right after the lecture starts: nothing to ask about yet.
MIN_SLOT_AFTER_SPEECH_START_SEC = 90.0
# Fallback grid when the AI proposes no usable slot: roughly every 5 minutes.
FALLBACK_FIRST_SLOT_SEC = 240.0
FALLBACK_SLOT_EVERY_SEC = 300.0

BoundaryKind = Literal["section", "sentence", "silence", "segment"]

# Section starts beat sentence ends, which beat silences, which beat the end
# of a segment that doesn't finish a sentence.
_KIND_WEIGHT: dict[BoundaryKind, float] = {
    "section": 1.0,
    "sentence": 0.8,
    "silence": 0.6,
    "segment": 0.3,
}
_KIND_QUALITY: dict[BoundaryKind, float] = {
    "section": 0.95,
    "sentence": 0.85,
    "silence": 0.7,
    "segment": 0.5,
}
_SENTENCE_END_RE = re.compile(r"[.!?…][\"'”’»)\]]*$")


@dataclass(frozen=True, slots=True)
class Silence:
    """A stretch without speech as TUM Live reports it (only gaps >= 30 s)."""

    start: float
    end: float

    @property
    def length(self) -> float:
        return self.end - self.start


@dataclass(frozen=True, slots=True)
class Section:
    """A chapter the lecturer set on TUM Live: where a new topic starts."""

    start_sec: float
    title: str


@dataclass(frozen=True, slots=True)
class SpeechBounds:
    start_sec: int
    end_sec: int

    @property
    def duration_sec(self) -> int:
        return max(0, self.end_sec - self.start_sec)


@dataclass(frozen=True, slots=True)
class Chunk:
    start_sec: int
    end_sec: int
    is_first: bool
    is_last: bool

    @property
    def duration_sec(self) -> int:
        return self.end_sec - self.start_sec


class TimeSpan(Protocol):
    """Anything with a time span, such as a stretch of speech."""

    @property
    def start_sec(self) -> float: ...

    @property
    def end_sec(self) -> float: ...


class TimedText(TimeSpan, Protocol):
    """Anything with a time span and text, such as a transcript segment."""

    @property
    def text(self) -> str: ...


class SlotCandidate(Protocol):
    """A proposed break slot, such as the AI's `BreakSlotDraft`."""

    @property
    def timestamp_sec(self) -> float: ...

    @property
    def quality_score(self) -> float: ...

    @property
    def reason(self) -> str | None: ...


@dataclass(frozen=True, slots=True)
class PauseBoundary:
    """A moment where a pause interrupts nothing: right after a sentence or
    segment ends, or at the start of a silence. `section` marks the one
    right before a section starts (`label` is the section's title)."""

    time_sec: float
    kind: BoundaryKind
    silence_length_sec: float = 0.0
    label: str | None = None


@dataclass(frozen=True, slots=True)
class BreakSlot:
    timestamp_sec: float
    quality_score: float
    reason: str | None


def trim_dead_air(
    duration_sec: float,
    silences: Iterable[Silence],
    *,
    start_offset_sec: float | None = None,
    end_offset_sec: float | None = None,
) -> SpeechBounds:
    """The part of the recording worth processing.

    A leading silence that starts within the first 30 s and lasts at least
    2 minutes moves the start to its end; a trailing silence that ends within
    60 s of the end and lasts at least 2 minutes moves the end to its start.
    TUM Live's cut (`startOffset`/`endOffset`) narrows the range further.
    The result is empty (`end == start`) when nothing is left.
    """
    duration = max(0.0, float(duration_sec))
    ordered = sorted(silences, key=lambda silence: silence.start)
    start, end = 0.0, duration

    leading = next(
        (
            silence
            for silence in ordered
            if silence.start <= LEADING_SILENCE_MAX_START_SEC
            and silence.length >= DEAD_AIR_MIN_SEC
        ),
        None,
    )
    if leading is not None:
        start = leading.end
    trailing = next(
        (
            silence
            for silence in reversed(ordered)
            if duration - silence.end <= TRAILING_SILENCE_MAX_GAP_SEC
            and silence.length >= DEAD_AIR_MIN_SEC
        ),
        None,
    )
    if trailing is not None and trailing is not leading:
        end = trailing.start

    if start_offset_sec is not None and start_offset_sec > 0:
        start = max(start, start_offset_sec)
    if end_offset_sec is not None and end_offset_sec > 0:
        end = min(end, end_offset_sec)

    start = min(max(0.0, start), duration)
    end = min(max(start, end), duration)
    start_sec = round(start)
    return SpeechBounds(start_sec=start_sec, end_sec=max(start_sec, round(end)))


def split_range(
    start_sec: int, end_sec: int, piece_sec: int = DEAD_AIR_PIECE_SEC
) -> list[tuple[int, int]]:
    """`[start_sec, end_sec)` cut into consecutive pieces of `piece_sec`, in
    order; empty when the range is. A rest shorter than a fifth of a piece
    joins the last full piece (a few seconds of audio say little and may be
    too short to extract)."""
    pieces = [
        (start, min(start + piece_sec, end_sec))
        for start in range(start_sec, end_sec, piece_sec)
    ]
    if len(pieces) > 1 and pieces[-1][1] - pieces[-1][0] < piece_sec / 5:
        pieces[-2:] = [(pieces[-2][0], end_sec)]
    return pieces


def has_lecture_speech(spans: Iterable[TimeSpan]) -> bool:
    """Whether a piece of dead air with these stretches of speech belongs to
    the lecture: at least `DEAD_AIR_MIN_SPEECH_SEC` of speech in all."""
    spoken = sum(max(0.0, span.end_sec - span.start_sec) for span in spans)
    return spoken >= DEAD_AIR_MIN_SPEECH_SEC


def plan_chunks(
    bounds: SpeechBounds,
    *,
    processed_until_sec: int = 0,
    first_chunk_sec: int,
    chunk_sec: int,
    max_chunk_sec: int,
) -> list[Chunk]:
    """The chunks still to process, in order (mission 3.4.2).

    Chunk 1 covers the first `first_chunk_sec` seconds of speech, later
    chunks `chunk_sec` each. A remainder that fits within `max_chunk_sec`
    becomes the last chunk instead of leaving a short tail, so chunks are
    1500-1800 s long by default (only a lecture shorter than that, or the tail
    after a full chunk, is shorter). Everything before `processed_until_sec`
    (always the end of a finished chunk) is skipped; chunk 1 counts as done
    once `processed_until_sec` lies beyond the start of speech.
    """
    chunks: list[Chunk] = []
    is_first = processed_until_sec <= bounds.start_sec
    cursor = max(bounds.start_sec, processed_until_sec)
    while cursor < bounds.end_sec:
        nominal = first_chunk_sec if is_first else chunk_sec
        remaining = bounds.end_sec - cursor
        length = remaining if remaining <= max(max_chunk_sec, nominal) else nominal
        chunks.append(
            Chunk(
                start_sec=cursor,
                end_sec=cursor + length,
                is_first=is_first,
                is_last=cursor + length >= bounds.end_sec,
            )
        )
        cursor += length
        is_first = False
    return chunks


def question_budget(chunk_duration_sec: float) -> tuple[int, int]:
    """How many questions (min, max) to generate for a chunk: 6-8 for a full
    chunk, about one per 3-4 minutes for shorter ones, at least one."""
    if chunk_duration_sec >= 1200:
        return 6, 8
    high = max(1, min(8, round(chunk_duration_sec / 180)))
    low = max(1, min(high, round(chunk_duration_sec / 240)))
    return low, high


def clip_silences(
    silences: Iterable[Silence], start_sec: float, end_sec: float
) -> list[Silence]:
    """The silences overlapping `[start_sec, end_sec]`, cut to that range."""
    clipped = [
        Silence(start=max(silence.start, start_sec), end=min(silence.end, end_sec))
        for silence in silences
        if silence.end > start_sec and silence.start < end_sec
    ]
    return sorted(clipped, key=lambda silence: silence.start)


def without_speech(
    silences: Iterable[Silence],
    speech: Iterable[TimeSpan],
    *,
    min_sec: float = MIN_SILENCE_SEC,
) -> list[Silence]:
    """`silences` without the time in which `speech` (transcript segments)
    shows someone talking, sorted. A silence without speech stays as it is;
    of one with speech, only the pieces of at least `min_sec` remain. TUM
    Live misses quiet speech, and a silence's start is a pause boundary, so a
    wrong silence could pause the video mid-sentence."""
    spans = sorted(
        (span for span in speech if span.end_sec > span.start_sec),
        key=lambda span: span.start_sec,
    )
    kept: list[Silence] = []
    for silence in sorted(silences, key=lambda silence: silence.start):
        pieces: list[Silence] = []
        cursor = silence.start
        for span in spans:
            if span.end_sec <= cursor:
                continue
            if span.start_sec >= silence.end:
                break
            pieces.append(Silence(cursor, span.start_sec))
            cursor = max(cursor, span.end_sec)
        if not pieces:
            kept.append(silence)
            continue
        pieces.append(Silence(cursor, silence.end))
        kept.extend(piece for piece in pieces if piece.length >= min_sec)
    return kept


def ends_sentence(text: str) -> bool:
    return bool(_SENTENCE_END_RE.search(text.strip()))


def pause_boundaries(
    segments: Iterable[TimedText],
    silences: Iterable[Silence],
    start_sec: float,
    end_sec: float,
    *,
    sections: Iterable[Section] = (),
    continues_after_end: bool = False,
) -> list[PauseBoundary]:
    """Every moment in `(start_sec, end_sec]` where a pause cuts nothing off,
    sorted by time: just after each transcript segment (a `sentence` when it
    ends with sentence punctuation) and at the start of each silence. For each
    of `sections`, the boundary closest to its start becomes a `section`
    boundary; a section with no boundary near its start adds none, so a
    section never makes a pause cut into a sentence.

    `continues_after_end`: the segments were transcribed from audio cut at
    `end_sec` and the lecture goes on, so the last segment ending within
    `CHUNK_CUT_MARGIN_SEC` of the cut may be a sentence cut in half (the
    transcriber still punctuates it) and is no boundary."""
    ordered = sorted(
        (segment for segment in segments if segment.text.strip()),
        key=lambda segment: (segment.start_sec, segment.end_sec),
    )
    boundaries: list[PauseBoundary] = []
    for index, segment in enumerate(ordered):
        if not start_sec < segment.end_sec <= end_sec:
            continue
        next_start = (
            ordered[index + 1].start_sec if index + 1 < len(ordered) else math.inf
        )
        if next_start < segment.end_sec:
            continue  # overlaps the next segment: not a clean cut
        if (
            continues_after_end
            and next_start == math.inf
            and end_sec - segment.end_sec < CHUNK_CUT_MARGIN_SEC
        ):
            continue  # possibly cut off by the end of the chunk's audio
        lead = min(PAUSE_LEAD_SEC, (next_start - segment.end_sec) / 2)
        kind: BoundaryKind = "sentence" if ends_sentence(segment.text) else "segment"
        boundaries.append(PauseBoundary(time_sec=segment.end_sec + lead, kind=kind))
    for silence in silences:
        if start_sec < silence.start < end_sec:
            boundaries.append(
                PauseBoundary(
                    time_sec=silence.start + min(1.0, silence.length / 2),
                    kind="silence",
                    silence_length_sec=silence.length,
                )
            )
    boundaries.sort(key=lambda boundary: boundary.time_sec)
    for section in sections:
        _mark_section(boundaries, section)
    return boundaries


def _mark_section(boundaries: list[PauseBoundary], section: Section) -> None:
    """Turn the boundary closest to `section`'s start (sentence ends before
    other segment ends) into its `section` boundary."""
    best: int | None = None
    best_score = math.inf
    for index, boundary in enumerate(boundaries):
        offset = boundary.time_sec - section.start_sec
        if boundary.kind == "section" or not (
            -SECTION_MATCH_BEFORE_SEC <= offset <= SECTION_MATCH_AFTER_SEC
        ):
            continue
        score = abs(offset) + (10.0 if boundary.kind == "segment" else 0.0)
        if score < best_score:
            best, best_score = index, score
    if best is not None:
        boundary = boundaries[best]
        boundaries[best] = PauseBoundary(
            time_sec=boundary.time_sec,
            kind="section",
            silence_length_sec=boundary.silence_length_sec,
            label=section.title,
        )


def snap_to_boundary(
    time_sec: float,
    boundaries: Sequence[PauseBoundary],
    *,
    max_shift_sec: float = SNAP_MAX_SHIFT_SEC,
) -> PauseBoundary | None:
    """The best boundary within `max_shift_sec`: section starts beat
    sentence ends, which beat silences, which beat other segment ends; nearer
    beats farther within a kind."""
    best: PauseBoundary | None = None
    best_score = -math.inf
    for boundary in boundaries:
        distance = abs(boundary.time_sec - time_sec)
        if distance > max_shift_sec:
            continue
        score = _KIND_WEIGHT[boundary.kind] - 0.5 * distance / max_shift_sec
        if score > best_score:
            best, best_score = boundary, score
    return best


def default_reason(boundary: PauseBoundary) -> str:
    if boundary.kind == "section":
        if boundary.label:
            return f'Before the section "{boundary.label}"'
        return "A new section starts"
    if boundary.kind == "silence":
        return f"Speech pause of {round(boundary.silence_length_sec)} s"
    if boundary.kind == "sentence":
        return "A sentence and its explanation have just ended"
    return "Short pause between two phrases"


def finalize_break_slots(
    candidates: Iterable[SlotCandidate],
    boundaries: Sequence[PauseBoundary],
    *,
    chunk: Chunk,
    speech_start_sec: float,
) -> list[BreakSlot]:
    """Turn proposed slots into safe ones, sorted by time.

    Every slot is moved onto a pause boundary (never mid-sentence), slots
    outside the chunk or right after the start of speech are dropped, slots
    closer than `MIN_SLOT_GAP_SEC` collapse into the better one, and the last
    chunk gets a slot after its final sentence so the end of the lecture can
    be quizzed too.
    """
    earliest = max(chunk.start_sec, speech_start_sec + MIN_SLOT_AFTER_SPEECH_START_SEC)
    slots: list[BreakSlot] = []
    for candidate in candidates:
        boundary = snap_to_boundary(candidate.timestamp_sec, boundaries)
        if boundary is None or not earliest < boundary.time_sec <= chunk.end_sec:
            continue
        quality = (
            0.5 * _clamp01(candidate.quality_score)
            + 0.5 * (_KIND_QUALITY[boundary.kind])
        )
        reason = (candidate.reason or "").strip() or default_reason(boundary)
        slots.append(BreakSlot(round(boundary.time_sec, 2), round(quality, 3), reason))

    if chunk.is_last:
        final = next(
            (
                boundary
                for boundary in reversed(boundaries)
                if boundary.kind != "segment"
                and earliest < boundary.time_sec <= chunk.end_sec
            ),
            None,
        )
        if final is not None and final.time_sec >= chunk.end_sec - 180:
            slots.append(BreakSlot(round(final.time_sec, 2), 0.9, "End of the lecture"))

    accepted: list[BreakSlot] = []
    for slot in sorted(slots, key=lambda slot: -slot.quality_score):
        if all(
            abs(slot.timestamp_sec - other.timestamp_sec) >= MIN_SLOT_GAP_SEC
            for other in accepted
        ):
            accepted.append(slot)
    return sorted(accepted, key=lambda slot: slot.timestamp_sec)


@dataclass(frozen=True, slots=True)
class ProposedSlot:
    timestamp_sec: float
    quality_score: float
    reason: str | None
    kind: BoundaryKind | None = None
    """The pause boundary it sits on, if known."""


def fallback_break_slots(
    boundaries: Sequence[PauseBoundary], *, chunk: Chunk, speech_start_sec: float
) -> list[ProposedSlot]:
    """Deterministic slot proposals: one before every section start, and a
    grid of roughly every 5 minutes of speech, each placed on the best nearby
    pause boundary. `finalize_break_slots` thins out ones that are too close,
    keeping section starts."""
    proposals = [
        ProposedSlot(
            timestamp_sec=boundary.time_sec,
            quality_score=_KIND_QUALITY["section"],
            reason=default_reason(boundary),
            kind="section",
        )
        for boundary in boundaries
        if boundary.kind == "section"
        and chunk.start_sec < boundary.time_sec <= chunk.end_sec
    ]
    target = speech_start_sec + FALLBACK_FIRST_SLOT_SEC
    while target < chunk.end_sec:
        if target > chunk.start_sec:
            boundary = snap_to_boundary(
                target, boundaries, max_shift_sec=FALLBACK_SLOT_EVERY_SEC / 2
            )
            if boundary is not None:
                proposals.append(
                    ProposedSlot(
                        timestamp_sec=boundary.time_sec,
                        quality_score=_KIND_QUALITY[boundary.kind],
                        reason=default_reason(boundary),
                        kind=boundary.kind,
                    )
                )
        target += FALLBACK_SLOT_EVERY_SEC
    return sorted(proposals, key=lambda proposal: proposal.timestamp_sec)


def format_timestamp(seconds: float) -> str:
    """`M:SS` or `H:MM:SS`, as the TUM Live player shows times."""
    total = max(0, int(seconds))
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"


def _clamp01(value: float) -> float:
    if math.isnan(value):
        return 0.0
    return min(1.0, max(0.0, value))
