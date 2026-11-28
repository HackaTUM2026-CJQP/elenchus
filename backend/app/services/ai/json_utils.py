"""Getting one JSON object out of a model's text answer.

Models sometimes wrap JSON in markdown fences or a sentence of prose; this
finds the object without accepting anything that isn't valid JSON (fixing
broken JSON is the repair retry's job, which gets the decode error back).
"""

import json
import re
from typing import Any

_FENCE_RE = re.compile(r"```[a-zA-Z0-9_-]*[ \t]*\n?(.*?)```", re.DOTALL)
# Candidate object starts: the first brace, and braces that begin a line.
_LINE_BRACE_RE = re.compile(r"(?m)^[ \t]*\{")
MAX_ATTEMPTS = 20


class JsonExtractionError(ValueError):
    """No JSON object could be read from the text; the message says why, for
    the repair prompt."""


def strip_fences(text: str) -> list[str]:
    """The contents of fenced code blocks, then the whole text."""
    stripped = text.strip()
    return [*(block.strip() for block in _FENCE_RE.findall(stripped)), stripped]


def extract_json_object(text: str) -> dict[str, Any]:
    """The first JSON object in ``text`` (inside a code fence or not)."""
    if not text or not text.strip():
        raise JsonExtractionError("the answer was empty")
    decoder = json.JSONDecoder()
    first_error: str | None = None
    for candidate in strip_fences(text):
        starts = _start_positions(candidate)
        for start in starts[:MAX_ATTEMPTS]:
            try:
                value, _end = decoder.raw_decode(candidate, start)
            except json.JSONDecodeError as error:
                if first_error is None:
                    first_error = f"invalid JSON: {error.msg} at character {error.pos}"
                continue
            if isinstance(value, dict):
                return value
    raise JsonExtractionError(first_error or "the answer contained no JSON object")


def _start_positions(candidate: str) -> list[int]:
    first = candidate.find("{")
    if first < 0:
        return []
    positions = [first]
    positions += [
        match.end() - 1
        for match in _LINE_BRACE_RE.finditer(candidate)
        if match.end() - 1 != first
    ]
    return positions
