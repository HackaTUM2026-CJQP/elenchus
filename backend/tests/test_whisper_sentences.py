"""Grouping timed words into sentence segments (shared by the Whisper and
Amazon Transcribe providers)."""

from app.services.transcription.sentences import (
    TimedWord,
    ends_sentence,
    group_sentences,
)


def _words(text: str, start: float = 0.0, step: float = 0.5) -> list[TimedWord]:
    return [
        TimedWord(start + index * step, start + index * step + 0.4, word)
        for index, word in enumerate(text.split())
    ]


def test_sentences_end_at_terminal_punctuation_and_shift_by_offset():
    segments = group_sentences(
        _words("Hello everyone. Today we talk about checked exceptions! Ready?"),
        offset_sec=1535.0,
    )
    assert [segment.text for segment in segments] == [
        "Hello everyone.",
        "Today we talk about checked exceptions!",
        "Ready?",
    ]
    assert segments[0].start_sec == 1535.0
    assert segments[0].end_sec == 1535.9
    assert segments[1].start_sec == 1536.0
    assert segments[2].end_sec == 1539.4


def test_abbreviations_and_german_ordinals_do_not_end_sentences():
    text = "Wir nehmen z.B. die L2 Norm, am 3. Mai kommt mehr. Dann e.g. this one."
    segments = group_sentences(_words(text))
    assert [segment.text for segment in segments] == [
        "Wir nehmen z.B. die L2 Norm, am 3. Mai kommt mehr.",
        "Dann e.g. this one.",
    ]
    assert ends_sentence("Kapitel 3.", None)
    assert ends_sentence("gut.", "Dann")
    assert not ends_sentence("3.", "Mai")
    assert ends_sentence("3.", None)


def test_long_sentences_split_at_a_clause_end():
    words = _words(
        "this is a very long sentence without any full stop, and it keeps going "
        "on and on for a really long time because the lecturer never pauses",
        step=1.0,
    )
    segments = group_sentences(words, max_segment_sec=15)
    assert len(segments) >= 2
    assert segments[0].text.endswith("full stop,")
    assert " ".join(segment.text for segment in segments) == " ".join(
        word.text for word in words
    )
    assert all(segment.end_sec - segment.start_sec <= 15 for segment in segments)


def test_trailing_words_without_punctuation_form_a_segment():
    segments = group_sentences(_words("First sentence. and then the audio ends"))
    assert [segment.text for segment in segments] == [
        "First sentence.",
        "and then the audio ends",
    ]


def test_empty_words_are_skipped():
    words = [TimedWord(0, 0.5, " "), TimedWord(0.5, 1.0, "Hi.")]
    assert [segment.text for segment in group_sentences(words)] == ["Hi."]
    assert group_sentences([]) == []
