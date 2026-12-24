"""Strict JSON reading and compact writing with the standard library.

Reading rejects NaN and Infinity, which are not JSON, and reports every failure,
including nesting deep enough to exhaust the parser, as a ValueError.
"""

from __future__ import annotations

import json
from typing import Any


class JSONError(ValueError):
    """Raised when bytes are not a valid JSON document."""


def _reject_constant(name: str) -> Any:
    raise JSONError(f"{name} is not valid JSON")


_decoder = json.JSONDecoder(parse_constant=_reject_constant)


def loads(data: bytes | str) -> Any:
    try:
        text = bytes(data).decode("utf-8") if isinstance(data, (bytes, bytearray, memoryview)) else data
        value, end = _decoder.raw_decode(text, _skip_space(text, 0))
    except RecursionError as exc:
        raise JSONError("nesting too deep") from exc
    except JSONError:
        raise
    except ValueError as exc:
        raise JSONError(str(exc)) from exc
    if _skip_space(text, end) != len(text):
        raise JSONError("extra data after the JSON document")
    return value


def dumps(value: Any) -> bytes:
    """Compact UTF-8 JSON; values that are not JSON, such as NaN, raise ValueError."""
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def _skip_space(text: str, i: int) -> int:
    n = len(text)
    while i < n and text[i] in " \t\n\r":
        i += 1
    return i
