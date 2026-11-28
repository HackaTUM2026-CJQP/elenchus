"""Pause points (team decision, Joel's review of PR #6): pause at topic
changes, never mid-sentence; prefer TUM Live section starts, then transcript
sentence ends, silences only as a fallback. The Bedrock planning prompt asks
for exactly that, and the timeline snapping and the mock planner follow the
same order."""

from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.services import providers, tum_live
from app.services.ai import prompts
from app.services.ai.base import ChunkContext, LectureInfo
from app.services.ai.mock import MockAIProvider
from app.services.timeline import (
    Chunk,
    PauseBoundary,
    ProposedSlot,
    Section,
    Silence,
    fallback_break_slots,
    finalize_break_slots,
    pause_boundaries,
)
from app.services.transcription.base import TranscriptSegment
from tests.helpers import FakeTumLive, SpyAI, wait_until_idle, watch_76593

REF = tum_live.LectureRef("950942542", 76593)


def lecture_segments() -> list[TranscriptSegment]:
    return [
        TranscriptSegment(1000.0, 1010.0, "So that is the L2 loss."),
        TranscriptSegment(1030.0, 1040.0, "Next we look at regularization."),
        TranscriptSegment(1042.0, 1050.0, "It keeps the weights"),
        TranscriptSegment(1051.0, 1060.0, "small and the model smooth."),
    ]


def one_sentence_every_30_seconds(end_sec: int = 1500) -> list[TranscriptSegment]:
    return [
        TranscriptSegment(
            float(start), start + 28.0, f"Concept {start // 30} is explained here."
        )
        for start in range(0, end_sec, 30)
    ]


def chunk_context(**overrides: Any) -> ChunkContext:
    values: dict[str, Any] = {
        "lecture": LectureInfo(1, "Lecture", "Course", "en"),
        "chunk_start_sec": 0.0,
        "chunk_end_sec": 1500.0,
        "is_first_chunk": True,
        "is_last_chunk": False,
        "segments": one_sentence_every_30_seconds(),
        "slides": [],
        "silences": [],
        "uploaded_slides_text": None,
        "min_questions": 6,
        "max_questions": 8,
    }
    return ChunkContext(**(values | overrides))


# Boundaries and snapping


def test_a_section_start_marks_the_sentence_end_right_before_it() -> None:
    boundaries = pause_boundaries(
        lecture_segments(),
        [],
        900,
        1100,
        sections=[Section(1029.0, "Regularization"), Section(1500.0, "Far away")],
    )
    marked = [b for b in boundaries if b.kind == "section"]
    assert marked == [PauseBoundary(1010.5, "section", label="Regularization")]


def test_a_section_never_moves_a_pause_into_a_sentence() -> None:
    segments = lecture_segments()
    # The chapter mark lies inside "It keeps the weights small ...".
    boundaries = pause_boundaries(
        segments, [], 900, 1100, sections=[Section(1046.0, "Mid-sentence mark")]
    )
    (marked,) = [b for b in boundaries if b.kind == "section"]
    assert marked.time_sec == 1040.5  # after the previous sentence
    assert not any(s.start_sec < marked.time_sec < s.end_sec for s in segments)
    # No pause boundary near the mark at all: no section boundary either.
    lone = pause_boundaries(segments, [], 900, 1300, sections=[Section(1200.0, "x")])
    assert all(b.kind != "section" for b in lone)


def test_section_starts_win_over_sentence_ends_and_silences() -> None:
    chunk = Chunk(0, 1500, is_first=True, is_last=False)
    boundaries = [
        PauseBoundary(598.0, "sentence"),
        PauseBoundary(610.0, "silence", 45),
        PauseBoundary(620.0, "section", label="Softmax"),
    ]
    (slot,) = finalize_break_slots(
        [ProposedSlot(600.0, 0.8, None)], boundaries, chunk=chunk, speech_start_sec=0
    )
    assert slot.timestamp_sec == 620.0
    assert slot.reason == 'Before the section "Softmax"'
    # Without the section, the sentence end beats the silence.
    (slot,) = finalize_break_slots(
        [ProposedSlot(605.0, 0.8, None)],
        boundaries[:2],
        chunk=chunk,
        speech_start_sec=0,
    )
    assert slot.timestamp_sec == 598.0


def test_fallback_proposals_include_every_section_start() -> None:
    chunk = Chunk(0, 1500, is_first=True, is_last=False)
    boundaries = pause_boundaries(
        one_sentence_every_30_seconds(),
        [Silence(1300.0, 1340.0)],
        0,
        1500,
        sections=[Section(660.0, "Softmax")],
    )
    proposals = fallback_break_slots(boundaries, chunk=chunk, speech_start_sec=0)
    times = [proposal.timestamp_sec for proposal in proposals]
    assert times == sorted(times)
    (section,) = [p for p in proposals if p.kind == "section"]
    assert section.timestamp_sec == 658.5
    assert section.reason == 'Before the section "Softmax"'
    # The silence is never chosen while sentence ends are near.
    assert all(p.kind in ("section", "sentence") for p in proposals)


# The planners


def test_the_mock_planner_pauses_at_section_starts() -> None:
    plan = MockAIProvider().plan_chunk(
        chunk_context(sections=[Section(660.0, "Softmax"), Section(1081.0, "Losses")])
    )
    slots = {slot.timestamp_sec: slot.reason for slot in plan.break_slots}
    assert slots[658.5] == 'Before the section "Softmax"'
    assert slots[1078.5] == 'Before the section "Losses"'
    finalized = finalize_break_slots(
        plan.break_slots,
        pause_boundaries(
            chunk_context().segments,
            [],
            0,
            1500,
            sections=[Section(660.0, "Softmax"), Section(1081.0, "Losses")],
        ),
        chunk=Chunk(0, 1500, is_first=True, is_last=False),
        speech_start_sec=0,
    )
    kept = [slot.timestamp_sec for slot in finalized]
    assert 658.5 in kept and 1078.5 in kept


def test_the_planning_prompt_states_the_pause_point_rules() -> None:
    prompt = prompts.plan_prompt(
        chunk_context(
            sections=[Section(660.0, "Softmax")], silences=[Silence(1300.0, 1340.0)]
        )
    )
    text = " ".join(prompt.split())
    assert "[660.0] Softmax" in prompt
    assert "Pause at topic changes" in text
    assert "Never pause in the middle of a sentence" in text
    assert "never in the middle of an explanation" in text
    preferences = [
        "a. a section start from <sections>",
        "b. the end of a transcript sentence",
        "c. only where neither exists nearby, the start of a silence",
    ]
    positions = [text.index(item) for item in preferences]
    assert positions == sorted(positions)
    assert "The transcript text is what the lecturer actually said" in text
    assert "1300.0-1340.0" in prompt
    system = prompts.plan_system("en")
    assert "topic changes" in system and "middle of a sentence" in system


def test_the_planning_prompt_without_sections() -> None:
    prompt = prompts.plan_prompt(chunk_context())
    assert "(none: the lecturer set no sections in this part)" in prompt


# TUM Live sections


def test_parse_sections_reads_tum_lives_format() -> None:
    data = {
        "sections": [
            {"description": "Losses", "startHours": "1", "startSeconds": 5},
            {"description": " Intro ", "startMinutes": 2},
            {"description": "Duplicate start", "startMinutes": "2"},
            {"description": "", "startMinutes": 3},
            {"description": "Negative", "startMinutes": -1},
            {"description": "At zero"},
            "not a section",
            {"description": "x" * 300, "startMinutes": 59, "startSeconds": "59"},
        ]
    }
    sections = tum_live.parse_sections(data)
    assert [(s.start_sec, s.title[:10]) for s in sections] == [
        (0.0, "At zero"),
        (120.0, "Intro"),
        (3599.0, "x" * 10),
        (3605.0, "Losses"),
    ]
    assert len(sections[2].title) == tum_live.MAX_SECTION_TITLE_CHARS
    assert tum_live.parse_sections({"sections": "nope"}) == ()
    assert tum_live.parse_sections([]) == ()


@pytest.mark.parametrize(
    ("answer", "expected"),
    [
        (
            httpx.Response(
                200, json={"sections": [{"description": "Intro", "startMinutes": 2}]}
            ),
            (Section(120.0, "Intro"),),
        ),
        (httpx.Response(403, json={"error": "forbidden"}), ()),
        (httpx.Response(200, content=b"<html>"), ()),
        (None, ()),
    ],
)
def test_fetch_sections(
    monkeypatch: pytest.MonkeyPatch,
    answer: httpx.Response | None,
    expected: tuple[Section, ...],
) -> None:
    requests: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if answer is None:
            raise httpx.ConnectError("offline", request=request)
        return answer

    monkeypatch.setattr(
        tum_live,
        "_client",
        lambda: httpx.Client(transport=httpx.MockTransport(handle), timeout=5.0),
    )
    assert tum_live.fetch_sections(REF) == expected
    (request,) = requests
    assert str(request.url) == (
        "https://live.rbg.tum.de/api/v2/streams/950942542/76593/sections"
    )
    assert "cookie" not in request.headers


# The pipeline


def test_ingestion_plans_with_the_sections_of_each_chunk(
    client: TestClient,
    fake_tum_live: FakeTumLive,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fake_tum_live.add_watch("950942542", 76593, watch_76593())
    monkeypatch.setattr(
        tum_live,
        "fetch_sections",
        lambda ref: (Section(2000.0, "Regularization"), Section(5000.0, "Outlook")),
    )
    ai = SpyAI()
    providers.override_providers(ai_provider=ai)
    assert (
        client.post(
            "/api/lectures/ingest",
            json={"course_slug": "950942542", "tum_stream_id": 76593},
        ).status_code
        == 202
    )
    wait_until_idle()

    sections = {ctx.chunk_start_sec: list(ctx.sections) for ctx in ai.plan_contexts}
    assert sections == {
        1535: [Section(2000.0, "Regularization")],
        3035: [],
        4535: [Section(5000.0, "Outlook")],
    }
    data = client.get("/api/lectures/76593/quiz-data").json()
    assert data["status"] == "completed"
    reasons = {slot["reason"]: slot["timestamp_sec"] for slot in data["break_slots"]}
    assert 1970 <= reasons['Before the section "Regularization"'] <= 2005
    assert 4970 <= reasons['Before the section "Outlook"'] <= 5005
