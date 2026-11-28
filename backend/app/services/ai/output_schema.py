"""JSON schemas for structured answers, built from the Pydantic output models.

Claude gets the schema as native structured output (`outputConfig`), Nova as
the `inputSchema` of a tool it is forced to call (see `bedrock.py`). The
Pydantic model is converted into the JSON Schema subset that both accept:

- `$ref`s are inlined: Nova allows only `type`, `properties` and `required`
  at the top level, so no `$defs` there.
- `title` and `default` are dropped, and every property is required, so the
  model fills every field (the Pydantic defaults still cover one that
  doesn't).
- `X | None` becomes `X`.
- Length and range limits (`minimum`, `maxLength`, `maxItems`, ...) move
  into the description as words: Claude's structured output rejects them,
  and the Pydantic models check them anyway.
- `strict=True` (Claude's structured output, enforced while decoding) adds
  `additionalProperties: false` to every object, which it requires.
"""

from typing import Any

from pydantic import BaseModel

_DROPPED = frozenset({"$defs", "title", "default", "required"})
_LIMITS = frozenset(
    {
        "minimum",
        "maximum",
        "exclusiveMinimum",
        "exclusiveMaximum",
        "minLength",
        "maxLength",
        "minItems",
        "maxItems",
    }
)


def output_schema(model: type[BaseModel], *, strict: bool) -> dict[str, Any]:
    """The JSON schema of `model` in the subset both providers accept."""
    raw = model.model_json_schema()
    root = _convert(raw, raw.get("$defs", {}), strict)
    schema: dict[str, Any] = {
        "type": "object",
        "properties": root["properties"],
        "required": root["required"],
    }
    if strict:
        schema["additionalProperties"] = False
    return schema


def _convert(
    node: dict[str, Any], defs: dict[str, Any], strict: bool
) -> dict[str, Any]:
    if "$ref" in node:
        siblings = {key: value for key, value in node.items() if key != "$ref"}
        target = defs[node["$ref"].rsplit("/", 1)[-1]]
        return _convert({**target, **siblings}, defs, strict)
    if "anyOf" in node:
        variants = [v for v in node["anyOf"] if v.get("type") != "null"]
        if len(variants) == 1:
            outer = {key: value for key, value in node.items() if key != "anyOf"}
            return _convert({**variants[0], **outer}, defs, strict)

    converted: dict[str, Any] = {}
    for key, value in node.items():
        if key in _DROPPED or key in _LIMITS:
            continue
        if key == "properties":
            converted[key] = {
                name: _convert(child, defs, strict) for name, child in value.items()
            }
        elif key == "items":
            converted[key] = _convert(value, defs, strict)
        elif key in ("anyOf", "allOf", "oneOf"):
            converted[key] = [_convert(child, defs, strict) for child in value]
        else:
            converted[key] = value

    hint = _limit_hint(node)
    if hint:
        description = converted.get("description")
        converted["description"] = f"{description} ({hint})" if description else hint
    if converted.get("type") == "object" and "properties" in converted:
        converted["required"] = list(converted["properties"])
        if strict:
            converted["additionalProperties"] = False
    return converted


def _limit_hint(node: dict[str, Any]) -> str | None:
    """The node's length or range limits in words, e.g. "exactly 4 items"."""
    unit = {"string": "characters", "array": "items"}.get(node.get("type", ""))
    if unit is not None:
        low = node.get("minLength", node.get("minItems"))
        high = node.get("maxLength", node.get("maxItems"))
        if low is not None and low == high:
            return f"exactly {low} {unit}"
        if low and high is not None:
            return f"{low} to {high} {unit}"
        if high is not None:
            return f"at most {high} {unit}"
        if low:
            return f"at least {low} {unit}"
        return None
    if "minimum" in node and "maximum" in node:
        return f"{node['minimum']:g} to {node['maximum']:g}"
    parts = []
    if "minimum" in node:
        parts.append(f"at least {node['minimum']:g}")
    if "exclusiveMinimum" in node:
        parts.append(f"greater than {node['exclusiveMinimum']:g}")
    if "maximum" in node:
        parts.append(f"at most {node['maximum']:g}")
    if "exclusiveMaximum" in node:
        parts.append(f"less than {node['exclusiveMaximum']:g}")
    return ", ".join(parts) or None
