"""Uploading a lecturer's slide PDF as extra context."""

import pytest
from fastapi.testclient import TestClient
from psycopg import Connection
from psycopg.rows import DictRow

from app.lectures import router as lecture_router
from app.services import providers
from tests.helpers import SpyAI, insert_lecture, insert_segments, lecture_row

STREAM = 12345


def make_pdf(pages: list[list[str]]) -> bytes:
    """A minimal valid PDF: one page per entry, each line drawn as text with
    Helvetica (an empty list gives a page without text)."""
    objects: list[bytes] = []

    def add(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    catalog = add(b"")  # filled in below, once the page IDs are known
    page_tree = add(b"")
    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    page_ids = []
    for lines in pages:
        operations = [b"BT", b"/F1 18 Tf", b"72 720 Td", b"22 TL"]
        for line in lines:
            escaped = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            operations.append(b"(" + escaped.encode("latin-1") + b") Tj T*")
        operations.append(b"ET")
        stream = b"\n".join(operations) if lines else b""
        contents = add(
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream"
        )
        page_ids.append(
            add(
                b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 612 792] "
                b"/Resources << /Font << /F1 %d 0 R >> >> /Contents %d 0 R >>"
                % (page_tree, font, contents)
            )
        )
    objects[catalog - 1] = b"<< /Type /Catalog /Pages %d 0 R >>" % page_tree
    kids = b" ".join(b"%d 0 R" % page for page in page_ids)
    objects[page_tree - 1] = b"<< /Type /Pages /Kids [%s] /Count %d >>" % (
        kids,
        len(page_ids),
    )

    output = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(output))
        output += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref = len(output)
    output += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    output += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    output += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        catalog,
        xref,
    )
    return bytes(output)


SLIDES = make_pdf(
    [
        ["Error Handling in Java", "Exceptions and the call stack"],
        [],  # a picture-only slide
        ["Checked: declare them with throws", "Unchecked: RuntimeException"],
    ]
)


def upload(
    client: TestClient, data: bytes, stream: int = STREAM, name: str = "slides.pdf"
):
    return client.post(
        f"/api/lectures/{stream}/slides-pdf",
        files={"file": (name, data, "application/pdf")},
    )


@pytest.fixture
def lecture(db: Connection[DictRow]) -> None:
    lecture_id = insert_lecture(db, STREAM, speech=(0, 600))
    insert_segments(
        db, lecture_id, [(100, 110, "A checked exception has to be declared.")]
    )


def test_upload_stores_the_text_per_slide(client: TestClient, lecture: None) -> None:
    response = upload(client, SLIDES)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["tum_stream_id"] == STREAM
    assert body["pages"] == 3
    stored = (lecture_row(STREAM) or {})["uploaded_slides_text"]
    assert body["characters"] == len(stored)
    assert stored.startswith("## Slide 1\nError Handling in Java")
    assert "## Slide 2" not in stored  # no text on that page
    assert (
        "## Slide 3\nChecked: declare them with throws\nUnchecked: RuntimeException"
        in stored
    )


def test_uploaded_text_reaches_the_ai_context(
    client: TestClient, lecture: None
) -> None:
    upload(client, SLIDES)
    spy = SpyAI()
    providers.override_providers(ai_provider=spy)
    assert (
        client.post(
            f"/api/lectures/{STREAM}/explain", json={"current_time_sec": 200}
        ).status_code
        == 200
    )
    uploaded = spy.explain_calls[0][0].uploaded_slides_text
    assert uploaded is not None and "Unchecked: RuntimeException" in uploaded


def test_a_new_upload_replaces_the_old_text(client: TestClient, lecture: None) -> None:
    upload(client, SLIDES)
    upload(client, make_pdf([["Only this slide now"]]))
    assert (lecture_row(STREAM) or {})[
        "uploaded_slides_text"
    ] == "## Slide 1\nOnly this slide now"


@pytest.mark.parametrize(
    ("data", "message"),
    [
        (b"Hello, I am not a PDF", "not a PDF"),
        (b"%PDF-1.4\nthis is not really a pdf", "could not be read"),
        (make_pdf([[], []]), "no extractable text"),
    ],
)
def test_unusable_files_are_400(
    client: TestClient, lecture: None, data: bytes, message: str
) -> None:
    response = upload(client, data)
    assert response.status_code == 400
    assert message in response.json()["detail"]
    assert (lecture_row(STREAM) or {})["uploaded_slides_text"] is None


def test_too_large_is_413(
    client: TestClient, lecture: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(lecture_router, "MAX_PDF_BYTES", len(SLIDES) - 1)
    response = upload(client, SLIDES)
    assert response.status_code == 413
    assert "larger than 25 MB" in response.json()["detail"]


def test_unknown_lecture_and_missing_file(
    client: TestClient, db: Connection[DictRow]
) -> None:
    assert upload(client, SLIDES, stream=999).status_code == 404
    assert client.post(f"/api/lectures/{STREAM}/slides-pdf").status_code == 422
