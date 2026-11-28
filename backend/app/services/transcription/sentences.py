"""Turning timed words into sentence-aligned transcript segments.

Both real transcribers produce word-level timings (faster-whisper's word
timestamps, Amazon Transcribe's ``items``); grouping them here keeps the
segment boundaries identical across engines: a segment ends after a word that
ends a sentence, and an overly long sentence is split at its best inner pause
(a comma or the longest gap between words) so break slots and rewatch jumps
stay precise.
"""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from app.services.transcription.base import TranscriptSegment

# A sentence longer than this is split at its best inner pause.
MAX_SEGMENT_SEC = 30.0
MAX_SEGMENT_WORDS = 70
# A split never leaves a piece shorter than this many words.
MIN_SPLIT_WORDS = 4

_SENTENCE_END_RE = re.compile(r"[.!?…]+[\"'”’»)\]]*$")
_CLAUSE_END_RE = re.compile(r"[,;:–—][\"'”’»)\]]*$")
_ORDINAL_RE = re.compile(r"^\d+\.$")
# Abbreviations whose period doesn't end a sentence (German and English
# lectures), compared lower-cased.
_ABBREVIATIONS = frozenset(
    {
        "z.b.",
        "d.h.",
        "u.a.",
        "bzw.",
        "usw.",
        "vgl.",
        "ca.",
        "evtl.",
        "ggf.",
        "inkl.",
        "bspw.",
        "sog.",
        "etc.",
        "e.g.",
        "i.e.",
        "vs.",
        "dr.",
        "prof.",
        "mr.",
        "mrs.",
        "nr.",
        "no.",
        "fig.",
        "abb.",
        "eq.",
        "approx.",
        "resp.",
    }
)


@dataclass(frozen=True, slots=True)
class TimedWord:
    """One word with its punctuation attached, in seconds into the audio."""

    start_sec: float
    end_sec: float
    text: str


def ends_sentence(word: str, next_word: str | None) -> bool:
    """Whether ``word`` ends a sentence (given the word after it)."""
    if not _SENTENCE_END_RE.search(word):
        return False
    lowered = word.casefold().strip("\"'“”‘’»«()[]")
    if lowered in _ABBREVIATIONS:
        return False
    # "am 3. Mai", "das 2. Kapitel": a bare number with a period is a German
    # ordinal unless nothing follows.
    return not (_ORDINAL_RE.match(lowered) and next_word is not None)


def group_sentences(
    words: Iterable[TimedWord],
    *,
    offset_sec: float = 0.0,
    max_segment_sec: float = MAX_SEGMENT_SEC,
    max_segment_words: int = MAX_SEGMENT_WORDS,
) -> list[TranscriptSegment]:
    """Sentence segments from ``words`` (in time order), shifted by
    ``offset_sec``; empty words are skipped."""
    ordered = [
        TimedWord(word.start_sec, max(word.end_sec, word.start_sec), word.text.strip())
        for word in words
        if word.text.strip()
    ]
    ordered.sort(key=lambda word: word.start_sec)
    sentences: list[list[TimedWord]] = []
    current: list[TimedWord] = []
    for index, word in enumerate(ordered):
        current.append(word)
        following = ordered[index + 1].text if index + 1 < len(ordered) else None
        if ends_sentence(word.text, following):
            sentences.append(current)
            current = []
    if current:
        sentences.append(current)

    segments: list[TranscriptSegment] = []
    for sentence in sentences:
        for piece in _split_long(sentence, max_segment_sec, max_segment_words):
            text = " ".join(word.text for word in piece)
            segments.append(
                TranscriptSegment(
                    start_sec=round(piece[0].start_sec + offset_sec, 3),
                    end_sec=round(piece[-1].end_sec + offset_sec, 3),
                    text=text,
                )
            )
    return segments


def _split_long(
    words: Sequence[TimedWord], max_sec: float, max_words: int
) -> list[Sequence[TimedWord]]:
    duration = words[-1].end_sec - words[0].start_sec
    if (duration <= max_sec and len(words) <= max_words) or len(
        words
    ) < 2 * MIN_SPLIT_WORDS:
        return [words]
    cut = _best_cut(words)
    return [
        *_split_long(words[:cut], max_sec, max_words),
        *_split_long(words[cut:], max_sec, max_words),
    ]


def _best_cut(words: Sequence[TimedWord]) -> int:
    """Index of the first word of the second piece: after a clause end (comma,
    semicolon, colon) with the longest pause, else after the longest pause,
    preferring cuts near the middle on ties."""
    middle = len(words) / 2
    best_index = len(words) // 2
    best_key: tuple[int, float, float] | None = None
    for index in range(MIN_SPLIT_WORDS, len(words) - MIN_SPLIT_WORDS + 1):
        before, after = words[index - 1], words[index]
        gap = max(0.0, after.start_sec - before.end_sec)
        key = (
            1 if _CLAUSE_END_RE.search(before.text) else 0,
            round(gap, 2),
            -abs(index - middle),
        )
        if best_key is None or key > best_key:
            best_key, best_index = key, index
    return best_index
