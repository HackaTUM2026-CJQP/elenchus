"""End-to-end check of a running backend against the API contract:
`BACKEND_URL=http://localhost:8000 uv run python -m scripts.e2e_check 54307`.

For every given lecture (default: the demo lecture 54307) it calls
the endpoints the dashboard and the extension use and checks the HTTP status
and the response shape of `.overnight/api-contract.md`:

- `GET /api/lectures`, `GET /api/courses` and `GET .../quiz-data`;
- `POST .../attempts` twice with one `dedup_key` (`recorded` true, then
  false) and `GET .../analytics`;
- `PATCH /api/questions/{id}` toggling `is_verified_by_lecturer` and back;
- `POST .../rephrase` (cached, then `force_new`);
- `POST .../weak-spot-questions`;
- `POST .../explain` without and with a small JPEG frame;
- `POST .../slides-pdf` with a generated one-page PDF;
- `POST /api/lectures/ingest` rejecting a playlist URL on a non-TUM host (422).

The AI endpoints call the backend's configured AI provider (a local model on
Ollama or Bedrock in live mode), so a full run takes a few minutes.

Side effects are kept small: attempts and rephrasings go to a temporary
lecturer question (a copy of a real one) that is deleted at the end together
with them; the verification toggle is reverted. The PDF upload replaces the
lecture's uploaded slide text (`python -m scripts.seed_demo` restores demo
lectures). The script needs no credentials and sends nothing but the requests
above to `BACKEND_URL`.
"""

import argparse
import os
import secrets
import sys
import time
import zlib
from collections.abc import Callable
from typing import Any

import httpx

DEFAULT_STREAMS = (54307,)
LECTURE_STATUSES = {
    "pending",
    "processing_first_chunk",
    "first_chunk_ready",
    "completed",
    "failed",
}
LANGUAGES = {"de", "en"}

# A 32x24 blue JPEG (what a paused player frame looks like to the API).
TINY_JPEG_BASE64 = (
    "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjExLjEwMAD/2wBDAAgQEBMQExYWFhYWFhoYGhsb"
    "GxoaGhobGxsdHR0iIiIdHR0bGx0dICAiIiUmJSMjIiMmJigoKDAwLi44ODpFRVP/xABMAAEBAAAAAAAA"
    "AAAAAAAAAAAABQEBAQAAAAAAAAAAAAAAAAAAAAYQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAA"
    "AAAAAAD/wAARCAAYACADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCGArEyAAAAAA//2Q=="
)

# Field name -> accepted Python types; `None` in a tuple allows null.
Shape = dict[str, tuple[Any, ...]]
NUM = (int, float)
NUM_OR_NULL = (int, float, type(None))
STR_OR_NULL = (str, type(None))
INT_OR_NULL = (int, type(None))

COURSE: Shape = {
    "id": (int,),
    "tum_course_id": INT_OR_NULL,
    "slug": (str,),
    "name": (str,),
    "year": INT_OR_NULL,
    "term": STR_OR_NULL,
    "allowed_for_processing": (bool,),
}
COURSE_OVERVIEW: Shape = COURSE | {"lecture_count": (int,)}
LECTURE_SUMMARY: Shape = {
    "lecture_id": (str,),
    "tum_stream_id": (int,),
    "title": (str,),
    "lecture_url": (str,),
    "course": (dict,),
    "status": (str,),
    "error_message": STR_OR_NULL,
    "processed_until_sec": (int,),
    "duration_sec": INT_OR_NULL,
    "speech_start_sec": (int,),
    "speech_end_sec": INT_OR_NULL,
    "detected_language": (str,),
    "question_count": (int,),
    "active_question_count": (int,),
    "total_attempts": (int,),
    "avg_accuracy": NUM_OR_NULL,
    "created_at": (str,),
    "updated_at": (str,),
}
BREAK_SLOT: Shape = {
    "id": (int,),
    "timestamp_sec": NUM,
    "quality_score": NUM,
    "reason": STR_OR_NULL,
}
QUESTION: Shape = {
    "id": (str,),
    "lecture_id": (str,),
    "tum_stream_id": (int,),
    "covered_start_sec": NUM,
    "covered_end_sec": NUM,
    "answer_timestamp_sec": NUM,
    "topic_tag": (str,),
    "question_text": (str,),
    "options": (list,),
    "correct_option_index": (int,),
    "explanation": (str,),
    "importance_score": NUM,
    "source": (str,),
    "is_verified_by_lecturer": (bool,),
    "is_pinned_mandatory": (bool,),
    "is_active": (bool,),
    "created_at": (str,),
    "updated_at": (str,),
}
QUIZ_DATA: Shape = {
    "lecture_id": (str,),
    "tum_stream_id": (int,),
    "title": (str,),
    "status": (str,),
    "error_message": STR_OR_NULL,
    "processed_until_sec": (int,),
    "speech_start_sec": (int,),
    "speech_end_sec": INT_OR_NULL,
    "duration_sec": INT_OR_NULL,
    "detected_language": (str,),
    "break_slots": (list,),
    "questions": (list,),
}
ANALYTICS: Shape = {
    "tum_stream_id": (int,),
    "total_attempts": (int,),
    "answered_attempts": (int,),
    "overall_accuracy": NUM_OR_NULL,
    "rewatch_before_answer_rate": NUM_OR_NULL,
    "skip_rate": NUM_OR_NULL,
    "needs_attention": (list,),
    "questions": (list,),
}
NEEDS_ATTENTION: Shape = {
    "question_id": (str,),
    "topic_tag": (str,),
    "question_text": (str,),
    "answer_timestamp_sec": NUM,
    "accuracy": NUM,
    "attempts": (int,),
}
QUESTION_ANALYTICS: Shape = {
    "question_id": (str,),
    "question_text": (str,),
    "topic_tag": (str,),
    "answer_timestamp_sec": NUM,
    "is_active": (bool,),
    "attempts": (int,),
    "correct": (int,),
    "accuracy": NUM_OR_NULL,
    "skipped": (int,),
    "rewatched_before_answer": (int,),
    "choice_counts": (list,),
    "choice_distribution": (list,),
}
REPHRASE: Shape = {
    "id": (str,),
    "question_id": (str,),
    "question_text": (str,),
    "options": (list,),
    "correct_option_index": (int,),
    "explanation": (str,),
    "created_at": (str,),
}
GENERATED_QUESTION: Shape = {
    "id": (str,),
    "question_text": (str,),
    "options": (list,),
    "correct_option_index": (int,),
    "explanation": (str,),
    "answer_timestamp_sec": NUM,
    "covered_start_sec": NUM,
    "covered_end_sec": NUM,
    "topic_tag": (str,),
}
EXPLAIN: Shape = {
    "reply": (str,),
    "window_start_sec": NUM,
    "window_end_sec": NUM,
    "language": (str,),
}


class CheckFailed(AssertionError):
    """One contract expectation did not hold."""


def expect(condition: bool, message: str) -> None:
    if not condition:
        raise CheckFailed(message)


def expect_shape(value: Any, shape: Shape, where: str) -> dict[str, Any]:
    """`value` is an object with exactly the contract's fields and types."""
    expect(isinstance(value, dict), f"{where}: expected an object")
    missing = shape.keys() - value.keys()
    extra = value.keys() - shape.keys()
    expect(not missing, f"{where}: missing fields {sorted(missing)}")
    expect(not extra, f"{where}: unexpected fields {sorted(extra)}")
    for field, types in shape.items():
        item = value[field]
        ok = isinstance(item, types) and not (
            isinstance(item, bool) and bool not in types
        )
        expect(ok, f"{where}.{field}: unexpected type {type(item).__name__}")
    return value


def expect_options(value: dict[str, Any], where: str) -> None:
    options = value["options"]
    expect(
        len(options) == 4 and all(isinstance(o, str) and o.strip() for o in options),
        f"{where}.options: expected 4 non-empty strings",
    )
    expect(
        0 <= value["correct_option_index"] <= 3,
        f"{where}.correct_option_index out of range",
    )


def expect_question(value: Any, where: str, *, stream: int) -> dict[str, Any]:
    question = expect_shape(value, QUESTION, where)
    expect_options(question, where)
    expect(question["tum_stream_id"] == stream, f"{where}: wrong tum_stream_id")
    expect(question["source"] in {"ai", "lecturer"}, f"{where}.source invalid")
    expect(1 <= question["importance_score"] <= 10, f"{where}.importance_score")
    expect(
        question["covered_start_sec"] <= question["covered_end_sec"],
        f"{where}: covered window is reversed",
    )
    return question


class Checker:
    def __init__(self, base_url: str, *, verbose: bool) -> None:
        self.client = httpx.Client(
            base_url=base_url.rstrip("/"),
            timeout=httpx.Timeout(240, connect=10),
            follow_redirects=False,
        )
        self.verbose = verbose
        self.passed = 0
        self.failed: list[str] = []

    def close(self) -> None:
        self.client.close()

    def call(
        self, method: str, path: str, *, status: int | set[int], **kwargs: Any
    ) -> Any:
        """One request; checks the status code and returns the JSON body."""
        response = self.client.request(method, path, **kwargs)
        accepted = {status} if isinstance(status, int) else status
        if response.status_code not in accepted:
            detail = response.text[:300].replace("\n", " ")
            raise CheckFailed(
                f"{method} {path}: HTTP {response.status_code}, expected "
                f"{sorted(accepted)}: {detail}"
            )
        if response.status_code == 204 or not response.content:
            return None
        return response.json()

    def check(self, name: str, step: Callable[[], str | None]) -> bool:
        started = time.monotonic()
        try:
            note = step()
        except (CheckFailed, httpx.HTTPError, ValueError) as error:
            self.failed.append(f"{name}: {error}")
            print(f"FAIL  {name}: {error}")
            return False
        elapsed = time.monotonic() - started
        self.passed += 1
        suffix = f" ({note})" if note and self.verbose else ""
        print(f"ok    {name} [{elapsed:.1f} s]{suffix}")
        return True


def tiny_pdf(text: str) -> bytes:
    """A valid one-page PDF with `text` in Helvetica (pypdf can read it)."""
    escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    content = zlib.compress(f"BT /F1 18 Tf 72 720 Td ({escaped}) Tj ET".encode())
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>"
        ),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(content)
        + content
        + b"\nendstream",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\n" % (len(objects) + 1)
    out += b"startxref\n%d\n%%%%EOF\n" % xref
    return bytes(out)


def check_lecture(checker: Checker, stream: int, lectures: list[dict]) -> None:
    """All per-lecture checks for one `tum_stream_id`."""
    print(f"-- lecture {stream}")
    state: dict[str, Any] = {}
    summary = next((x for x in lectures if x["tum_stream_id"] == stream), None)
    if summary is None:
        checker.failed.append(f"lecture {stream}: not in GET /api/lectures")
        print(f"FAIL  lecture {stream} is not in GET /api/lectures")
        return

    def quiz_data() -> str:
        data = expect_shape(
            checker.call("GET", f"/api/lectures/{stream}/quiz-data", status=200),
            QUIZ_DATA,
            "quiz-data",
        )
        expect(data["status"] in LECTURE_STATUSES, "quiz-data.status invalid")
        expect(data["detected_language"] in LANGUAGES, "quiz-data language invalid")
        slots = [expect_shape(s, BREAK_SLOT, "break_slot") for s in data["break_slots"]]
        times = [s["timestamp_sec"] for s in slots]
        expect(times == sorted(times), "break_slots are not sorted")
        questions = [
            expect_question(q, f"quiz-data.questions[{i}]", stream=stream)
            for i, q in enumerate(data["questions"])
        ]
        expect(all(q["is_active"] for q in questions), "inactive question in quiz")
        answer_times = [q["answer_timestamp_sec"] for q in questions]
        expect(answer_times == sorted(answer_times), "questions are not sorted")
        expect(questions, "quiz-data has no questions")
        state["quiz"] = data
        state["question"] = questions[0]
        return f"{len(slots)} break slots, {len(questions)} questions"

    if not checker.check(f"{stream} GET quiz-data", quiz_data):
        return
    question = state["question"]
    quiz = state["quiz"]

    def create_temp() -> str:
        body = {
            key: question[key]
            for key in (
                "question_text",
                "options",
                "correct_option_index",
                "explanation",
                "answer_timestamp_sec",
                "covered_start_sec",
                "covered_end_sec",
                "topic_tag",
            )
        }
        created = expect_question(
            checker.call(
                "POST", f"/api/lectures/{stream}/questions", status=201, json=body
            ),
            "created question",
            stream=stream,
        )
        expect(created["source"] == "lecturer", "created question is not 'lecturer'")
        state["temp"] = created
        return f"temporary question {created['id']}"

    temp_ok = checker.check(f"{stream} POST questions (temporary copy)", create_temp)

    def attempts() -> str:
        temp = state["temp"]
        dedup_key = secrets.token_hex(32)
        attempt = {
            "dedup_key": dedup_key,
            "selected_option_index": temp["correct_option_index"],
            "is_correct": True,
            "rewatched_before_answer": True,
            "skipped": False,
        }
        path = f"/api/questions/{temp['id']}/attempts"
        first = checker.call("POST", path, status=201, json=attempt)
        expect(first == {"recorded": True}, f"first attempt: {first}")
        again = checker.call("POST", path, status={200, 201}, json=attempt)
        expect(again == {"recorded": False}, f"duplicate attempt: {again}")
        skipped = {
            "dedup_key": secrets.token_hex(32),
            "selected_option_index": None,
            "is_correct": False,
            "skipped": True,
        }
        expect(
            checker.call("POST", path, status=201, json=skipped) == {"recorded": True},
            "skipped attempt not recorded",
        )
        return "recorded, deduplicated, skipped"

    if temp_ok:
        checker.check(f"{stream} POST attempts (+dedup)", attempts)

    def analytics() -> str:
        data = expect_shape(
            checker.call("GET", f"/api/lectures/{stream}/analytics", status=200),
            ANALYTICS,
            "analytics",
        )
        for item in data["needs_attention"]:
            expect_shape(item, NEEDS_ATTENTION, "needs_attention")
            expect(item["accuracy"] < 0.45, "needs_attention accuracy >= 0.45")
        rows = [
            expect_shape(q, QUESTION_ANALYTICS, "analytics.questions")
            for q in data["questions"]
        ]
        for row in rows:
            expect(len(row["choice_counts"]) == 4, "choice_counts needs 4 entries")
            expect(len(row["choice_distribution"]) == 4, "choice_distribution")
        expect(
            data["answered_attempts"] <= data["total_attempts"],
            "answered_attempts > total_attempts",
        )
        if temp_ok:
            temp_row = next(
                (r for r in rows if r["question_id"] == state["temp"]["id"]), None
            )
            expect(temp_row is not None, "temporary question missing in analytics")
            expect(
                temp_row["attempts"] == 2
                and temp_row["correct"] == 1
                and temp_row["skipped"] == 1
                and temp_row["rewatched_before_answer"] == 1,
                f"temporary question stats: {temp_row}",
            )
        accuracy = data["overall_accuracy"]
        shown = "n/a" if accuracy is None else f"{accuracy:.0%}"
        return (
            f"{data['total_attempts']} attempts, accuracy {shown}, "
            f"{len(data['needs_attention'])} need attention"
        )

    checker.check(f"{stream} GET analytics", analytics)

    def patch_toggle() -> str:
        path = f"/api/questions/{question['id']}"
        original = question["is_verified_by_lecturer"]
        flipped = expect_question(
            checker.call(
                "PATCH",
                path,
                status=200,
                json={"is_verified_by_lecturer": not original},
            ),
            "patched question",
            stream=stream,
        )
        expect(flipped["is_verified_by_lecturer"] is (not original), "toggle ignored")
        expect(
            flipped["question_text"] == question["question_text"],
            "toggle changed the question text",
        )
        reverted = checker.call(
            "PATCH", path, status=200, json={"is_verified_by_lecturer": original}
        )
        expect(reverted["is_verified_by_lecturer"] is original, "revert ignored")
        return f"verified {original} -> {not original} -> {original}"

    checker.check(f"{stream} PATCH question (toggle + revert)", patch_toggle)

    def rephrase() -> str:
        target = state["temp"]
        path = f"/api/questions/{target['id']}/rephrase"
        first = expect_shape(
            checker.call("POST", path, status={200, 201}, json={}), REPHRASE, "rephrase"
        )
        expect_options(first, "rephrase")
        expect(first["question_id"] == target["id"], "rephrase for another question")
        cached = checker.call("POST", path, status={200, 201}, json={})
        expect(cached["id"] == first["id"], "second call did not return the cache")
        fresh = expect_shape(
            checker.call("POST", path, status={200, 201}, json={"force_new": True}),
            REPHRASE,
            "rephrase force_new",
        )
        expect(fresh["id"] != first["id"], "force_new returned the cached rephrase")
        return f"cached + force_new: {fresh['question_text'][:70]!r}"

    if temp_ok:
        checker.check(f"{stream} POST rephrase (+force_new)", rephrase)

    def weak_spots() -> str:
        body = {"question_ids": [question["id"]], "count": 2}
        data = checker.call(
            "POST", f"/api/lectures/{stream}/weak-spot-questions", status=200, json=body
        )
        expect(
            isinstance(data, dict) and data.keys() == {"questions"},
            "weak-spot body must be {questions}",
        )
        generated = [
            expect_shape(q, GENERATED_QUESTION, "weak-spot question")
            for q in data["questions"]
        ]
        for item in generated:
            expect_options(item, "weak-spot question")
        expect(1 <= len(generated) <= 2, f"asked for 2, got {len(generated)}")
        return f"{len(generated)}: {generated[0]['question_text'][:70]!r}"

    checker.check(f"{stream} POST weak-spot-questions", weak_spots)

    at = question["answer_timestamp_sec"]

    def explain(frame: bool) -> Callable[[], str]:
        def step() -> str:
            body: dict[str, Any] = {"current_time_sec": at, "messages": []}
            if frame:
                body["frame_image_base64"] = (
                    "data:image/jpeg;base64," + TINY_JPEG_BASE64
                )
            data = expect_shape(
                checker.call(
                    "POST", f"/api/lectures/{stream}/explain", status=200, json=body
                ),
                EXPLAIN,
                "explain",
            )
            expect(data["reply"].strip() != "", "explain reply is empty")
            expect(data["language"] in LANGUAGES, "explain language invalid")
            expect(
                data["window_start_sec"] <= data["window_end_sec"] <= at + 1,
                "explain window does not end at current_time_sec",
            )
            expect(data["language"] == quiz["detected_language"], "wrong language")
            return f"{data['language']}, {len(data['reply'])} chars"

        return step

    checker.check(f"{stream} POST explain", explain(frame=False))
    checker.check(f"{stream} POST explain (with JPEG frame)", explain(frame=True))

    def slides_pdf() -> str:
        pdf = tiny_pdf(f"E2E check slide for lecture {stream}")
        data = checker.call(
            "POST",
            f"/api/lectures/{stream}/slides-pdf",
            status=200,
            files={"file": ("e2e-check.pdf", pdf, "application/pdf")},
        )
        expect(
            isinstance(data, dict)
            and data.keys() == {"tum_stream_id", "pages", "characters"},
            f"slides-pdf body: {data}",
        )
        expect(data["tum_stream_id"] == stream, "slides-pdf: wrong tum_stream_id")
        expect(data["pages"] == 1 and data["characters"] > 0, f"slides-pdf: {data}")
        return f"{data['pages']} page, {data['characters']} characters"

    checker.check(f"{stream} POST slides-pdf", slides_pdf)

    def delete_temp() -> str:
        temp = state["temp"]
        checker.call("DELETE", f"/api/questions/{temp['id']}", status=204)
        checker.call("PATCH", f"/api/questions/{temp['id']}", status=404, json={})
        return "deleted with its attempts and rephrasings"

    if temp_ok:
        checker.check(f"{stream} DELETE temporary question", delete_temp)


def run(base_url: str, streams: list[int], *, verbose: bool) -> int:
    checker = Checker(base_url, verbose=verbose)
    lectures: list[dict] = []
    try:

        def list_lectures() -> str:
            data = checker.call("GET", "/api/lectures", status=200)
            expect(isinstance(data, list), "GET /api/lectures must return a list")
            for item in data:
                expect_shape(item, LECTURE_SUMMARY, "lecture")
                expect_shape(item["course"], COURSE, "lecture.course")
                expect(item["status"] in LECTURE_STATUSES, "lecture.status invalid")
                expect(item["detected_language"] in LANGUAGES, "lecture language")
            created = [item["created_at"] for item in data]
            expect(created == sorted(created, reverse=True), "not newest first")
            lectures.extend(data)
            return f"{len(data)} lectures"

        checker.check("GET /api/lectures", list_lectures)

        def list_courses() -> str:
            data = checker.call("GET", "/api/courses", status=200)
            expect(isinstance(data, list), "GET /api/courses must return a list")
            for item in data:
                expect_shape(item, COURSE_OVERVIEW, "course")
            enabled = [item["allowed_for_processing"] for item in data]
            expect(enabled == sorted(enabled, reverse=True), "enabled courses first")
            for stream in streams:
                course = next(
                    (
                        lecture["course"]
                        for lecture in lectures
                        if lecture["tum_stream_id"] == stream
                    ),
                    None,
                )
                expect(
                    course is None or course["allowed_for_processing"],
                    f"lecture {stream}: its course has quizzes turned off",
                )
            return f"{len(data)} courses, {sum(enabled)} enabled"

        checker.check("GET /api/courses", list_courses)

        def ingest_rejects_foreign_host() -> str:
            body = {
                "course_slug": "WiSe24ItP",
                "tum_stream_id": 54307,
                "playlist_urls": {
                    "combined": "https://example.com/vod/playlist.m3u8?jwt=e2e"
                },
            }
            data = checker.call("POST", "/api/lectures/ingest", status=422, json=body)
            expect(isinstance(data, dict) and "detail" in data, "422 without detail")
            return "422"

        checker.check(
            "POST ingest rejects a non-TUM playlist host", ingest_rejects_foreign_host
        )
        for stream in streams:
            check_lecture(checker, stream, lectures)
    finally:
        checker.close()
    total = checker.passed + len(checker.failed)
    print(f"\n{checker.passed}/{total} checks passed against {base_url}")
    for failure in checker.failed:
        print(f"  - {failure}")
    return 0 if not checker.failed else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m scripts.e2e_check",
        description="Check a running backend end to end against the API contract.",
    )
    parser.add_argument(
        "streams",
        nargs="*",
        type=int,
        default=list(DEFAULT_STREAMS),
        help="TUM Live stream IDs to check (default: 54307)",
    )
    parser.add_argument("-v", "--verbose", action="store_true", help="show details")
    args = parser.parse_args(argv)
    base_url = os.environ.get("BACKEND_URL", "http://localhost:8000")
    try:
        return run(base_url, args.streams, verbose=args.verbose)
    except httpx.HTTPError as error:
        print(f"error: backend at {base_url} unreachable: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
