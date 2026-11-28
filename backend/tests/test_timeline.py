"""Dead-air trimming, chunk planning and break-slot placement."""

import pytest

from app.services.timeline import (
    Chunk,
    PauseBoundary,
    ProposedSlot,
    Silence,
    SpeechBounds,
    clip_silences,
    fallback_break_slots,
    finalize_break_slots,
    format_timestamp,
    pause_boundaries,
    plan_chunks,
    question_budget,
    snap_to_boundary,
    trim_dead_air,
)
from app.services.transcription.base import TranscriptSegment
from tests.helpers import SILENCES_54307, SYNTHETIC_SILENCES

CHUNKS = {"first_chunk_sec": 1500, "chunk_sec": 1500, "max_chunk_sec": 1800}


def silences(items: list[dict[str, float]]) -> list[Silence]:
    return [Silence(float(item["start"]), float(item["end"])) for item in items]


class TestTrimDeadAir:
    def test_dead_air_before_and_after_the_lecture_is_cut(self) -> None:
        assert trim_dead_air(7799, silences(SYNTHETIC_SILENCES)) == SpeechBounds(
            1535, 5787
        )

    def test_a_recorded_unit_without_dead_air_is_all_speech(self) -> None:
        # "W06U04 Error handling": its pauses are inside the lecture.
        assert trim_dead_air(2628.2, silences(SILENCES_54307)) == SpeechBounds(0, 2628)

    def test_without_silences_everything_is_speech(self) -> None:
        assert trim_dead_air(3600, []) == SpeechBounds(0, 3600)

    def test_leading_silence_must_start_within_30_seconds(self) -> None:
        assert trim_dead_air(3600, [Silence(30, 400)]).start_sec == 400
        assert trim_dead_air(3600, [Silence(31, 400)]).start_sec == 0

    def test_dead_air_must_last_two_minutes(self) -> None:
        assert trim_dead_air(3600, [Silence(0, 120)]).start_sec == 120
        assert trim_dead_air(3600, [Silence(0, 119)]).start_sec == 0
        assert trim_dead_air(3600, [Silence(3400, 3519)]).end_sec == 3600

    def test_trailing_silence_must_end_within_60_seconds_of_the_end(self) -> None:
        assert trim_dead_air(3600, [Silence(3000, 3540)]).end_sec == 3000
        assert trim_dead_air(3600, [Silence(3000, 3539)]).end_sec == 3600

    def test_silences_in_the_middle_are_kept(self) -> None:
        bounds = trim_dead_air(3600, [Silence(1000, 1500)])
        assert bounds == SpeechBounds(0, 3600)

    def test_cut_offsets_narrow_the_range(self) -> None:
        bounds = trim_dead_air(
            7799,
            silences(SYNTHETIC_SILENCES),
            start_offset_sec=1600,
            end_offset_sec=5000,
        )
        assert bounds == SpeechBounds(1600, 5000)

    def test_a_recording_that_is_all_silence_has_no_speech(self) -> None:
        bounds = trim_dead_air(1000, [Silence(0, 1000)])
        assert bounds.duration_sec == 0

    def test_unordered_silences(self) -> None:
        shuffled = list(reversed(silences(SYNTHETIC_SILENCES)))
        assert trim_dead_air(7799, shuffled) == SpeechBounds(1535, 5787)


class TestPlanChunks:
    def test_a_long_lecture_is_processed_in_three_chunks_first_one_first(self) -> None:
        chunks = plan_chunks(SpeechBounds(1535, 5787), **CHUNKS)
        assert chunks == [
            Chunk(1535, 3035, is_first=True, is_last=False),
            Chunk(3035, 4535, is_first=False, is_last=False),
            Chunk(4535, 5787, is_first=False, is_last=True),
        ]
        assert chunks[0].duration_sec == 1500

    def test_resumes_after_processed_part(self) -> None:
        chunks = plan_chunks(
            SpeechBounds(1535, 5787), processed_until_sec=3035, **CHUNKS
        )
        assert chunks == [
            Chunk(3035, 4535, is_first=False, is_last=False),
            Chunk(4535, 5787, is_first=False, is_last=True),
        ]

    def test_nothing_left_after_the_end(self) -> None:
        assert (
            plan_chunks(SpeechBounds(1535, 5787), processed_until_sec=5787, **CHUNKS)
            == []
        )

    @pytest.mark.parametrize("length", [600, 1500, 1800])
    def test_up_to_30_minutes_of_speech_is_one_chunk(self, length: int) -> None:
        assert plan_chunks(SpeechBounds(100, 100 + length), **CHUNKS) == [
            Chunk(100, 100 + length, is_first=True, is_last=True)
        ]

    def test_a_remainder_up_to_max_chunk_becomes_the_last_chunk(self) -> None:
        # 1500 + 1800: no short tail.
        assert plan_chunks(SpeechBounds(0, 3300), **CHUNKS) == [
            Chunk(0, 1500, is_first=True, is_last=False),
            Chunk(1500, 3300, is_first=False, is_last=True),
        ]

    def test_only_the_tail_after_full_chunks_is_shorter(self) -> None:
        chunks = plan_chunks(SpeechBounds(0, 1801), **CHUNKS)
        assert [(c.start_sec, c.end_sec) for c in chunks] == [(0, 1500), (1500, 1801)]
        long = plan_chunks(SpeechBounds(0, 7000), **CHUNKS)
        assert [c.duration_sec for c in long] == [1500, 1500, 1500, 1500, 1000]
        assert sum(c.is_first for c in long) == 1 and long[-1].is_last

    def test_empty_speech_has_no_chunks(self) -> None:
        assert plan_chunks(SpeechBounds(500, 500), **CHUNKS) == []


@pytest.mark.parametrize(
    ("duration", "expected"),
    [(1500, (6, 8)), (1200, (6, 8)), (900, (4, 5)), (600, (2, 3)), (60, (1, 1))],
)
def test_question_budget(duration: float, expected: tuple[int, int]) -> None:
    assert question_budget(duration) == expected


def test_clip_silences_cuts_to_the_chunk() -> None:
    clipped = clip_silences(silences(SYNTHETIC_SILENCES), 1535, 3035)
    assert clipped == [Silence(2207, 2244)]
    assert clip_silences(silences(SYNTHETIC_SILENCES), 4535, 5787) == [
        Silence(4839, 4869)
    ]


def segments() -> list[TranscriptSegment]:
    return [
        TranscriptSegment(100.0, 104.0, "A checked exception must be handled."),
        TranscriptSegment(104.2, 109.0, "It is either caught right here"),
        TranscriptSegment(108.8, 112.0, "or declared in the method signature."),
        TranscriptSegment(300.0, 306.0, "Now we look at the finally block!"),
        TranscriptSegment(500.0, 505.0, "and then we continue with"),
    ]


class TestBreakSlots:
    def test_boundaries_follow_sentence_ends_and_silences(self) -> None:
        boundaries = pause_boundaries(segments(), [Silence(400, 450)], 0, 600)
        kinds = [(round(b.time_sec, 2), b.kind) for b in boundaries]
        assert kinds == [
            (104.1, "sentence"),  # half the 0.2 s gap: never cuts the next segment
            (112.5, "sentence"),
            (306.5, "sentence"),
            (401.0, "silence"),
            (505.5, "segment"),
        ]
        # A segment that overlaps the next one is no clean cut.
        assert all(not 108 < b.time_sec < 110 for b in boundaries)

    def test_a_sentence_cut_by_the_chunk_end_is_no_boundary(self) -> None:
        # A chunk's audio can stop mid-sentence: here at "... we just catch
        # it." while the next chunk goes on with "and log the message".
        cut = [
            TranscriptSegment(3015.9, 3025.7, "Let us look at the catch block."),
            TranscriptSegment(3026.3, 3034.8, "We just catch it."),
        ]
        open_end = pause_boundaries(cut, [], 1535, 3035, continues_after_end=True)
        assert [round(b.time_sec, 1) for b in open_end] == [3026.0]
        # At the end of the lecture (or with room before the cut) it counts.
        closed = pause_boundaries(cut, [], 1535, 3035)
        assert [round(b.time_sec, 1) for b in closed] == [3026.0, 3035.3]
        early = pause_boundaries(cut, [], 1535, 3040, continues_after_end=True)
        assert len(early) == 2

    def test_snapping_prefers_section_starts_then_sentence_ends_then_silences(
        self,
    ) -> None:
        boundaries = [
            PauseBoundary(100.0, "segment"),
            PauseBoundary(110.0, "sentence"),
            PauseBoundary(120.0, "silence", 40),
        ]
        assert snap_to_boundary(120, boundaries).kind == "sentence"
        # A silence is the fallback where no sentence ends nearby.
        assert snap_to_boundary(150, [boundaries[0], boundaries[2]]).kind == "silence"
        # A section start beats a nearer sentence end.
        section = PauseBoundary(130.0, "section", label="Finally block")
        assert snap_to_boundary(111, [*boundaries, section]) == section
        assert snap_to_boundary(105, boundaries[:2]).kind == "sentence"
        assert snap_to_boundary(500, boundaries) is None

    def test_slots_never_interrupt_a_sentence(self) -> None:
        chunk = Chunk(0, 600, is_first=True, is_last=False)
        boundaries = pause_boundaries(segments(), [], 0, 600)
        slots = finalize_break_slots(
            [
                ProposedSlot(110.0, 0.9, "mid-sentence proposal"),
                ProposedSlot(303, 0.8, None),
            ],
            boundaries,
            chunk=chunk,
            speech_start_sec=0,
        )
        assert [s.timestamp_sec for s in slots] == [112.5, 306.5]
        assert slots[0].reason == "mid-sentence proposal"
        assert slots[1].reason == "A sentence and its explanation have just ended"

    def test_no_slot_in_the_first_90_seconds_of_speech(self) -> None:
        chunk = Chunk(50, 600, is_first=True, is_last=False)
        boundaries = pause_boundaries(segments(), [], 50, 600)
        slots = finalize_break_slots(
            [ProposedSlot(104, 0.9, None)], boundaries, chunk=chunk, speech_start_sec=50
        )
        assert slots == []

    def test_slots_closer_than_150_seconds_keep_the_better_one(self) -> None:
        chunk = Chunk(0, 600, is_first=True, is_last=False)
        boundaries = [
            PauseBoundary(200.0, "sentence"),
            PauseBoundary(300.0, "silence", 60),
        ]
        slots = finalize_break_slots(
            [ProposedSlot(200, 0.5, None), ProposedSlot(300, 0.5, None)],
            boundaries,
            chunk=chunk,
            speech_start_sec=0,
        )
        # A sentence end beats a silence.
        assert [s.timestamp_sec for s in slots] == [200.0]

    def test_the_last_chunk_ends_with_a_slot_after_the_final_sentence(self) -> None:
        chunk = Chunk(0, 320, is_first=True, is_last=True)
        boundaries = pause_boundaries(segments(), [], 0, 320)
        slots = finalize_break_slots([], boundaries, chunk=chunk, speech_start_sec=0)
        assert [(s.timestamp_sec, s.reason) for s in slots] == [
            (306.5, "End of the lecture")
        ]

    def test_fallback_grid_proposes_a_slot_about_every_five_minutes(self) -> None:
        chunk = Chunk(0, 1500, is_first=True, is_last=False)
        boundaries = [PauseBoundary(float(t), "sentence") for t in range(30, 1500, 45)]
        proposals = fallback_break_slots(boundaries, chunk=chunk, speech_start_sec=0)
        times = [p.timestamp_sec for p in proposals]
        assert len(times) == 5
        assert all(
            abs(t - target) <= 30 for t, target in zip(times, range(240, 1500, 300))
        )


@pytest.mark.parametrize(
    ("seconds", "text"),
    [(0, "0:00"), (59.9, "0:59"), (3035, "50:35"), (5787, "1:36:27")],
)
def test_format_timestamp(seconds: float, text: str) -> None:
    assert format_timestamp(seconds) == text
