from __future__ import annotations

import math

import pytest

from tactovyr import jsonio


def test_reads_bytes_and_text() -> None:
    assert jsonio.loads(b' {"a": [1, 2.5, null, true], "b": "\xc3\xa9"} \n') == {"a": [1, 2.5, None, True], "b": "é"}
    assert jsonio.loads("[]") == []


@pytest.mark.parametrize(
    "payload",
    [
        b'{"a": NaN}',
        b'{"a": Infinity}',
        b"[-Infinity]",
        b'{"a": 1} {"b": 2}',
        b'{"a": 1',
        b"",
        b'"\xff"',
        b"[" * 100_000 + b"]" * 100_000,
    ],
)
def test_rejects_what_is_not_json(payload: bytes) -> None:
    with pytest.raises(jsonio.JSONError):
        jsonio.loads(payload)


def test_errors_are_value_errors() -> None:
    assert issubclass(jsonio.JSONError, ValueError)


def test_writes_compact_utf8_and_round_trips() -> None:
    value = {"players": ["é", "b"], "frames": [[0, 1, -2, None]]}
    out = jsonio.dumps(value)
    assert out == '{"players":["é","b"],"frames":[[0,1,-2,null]]}'.encode()
    assert jsonio.loads(out) == value


def test_refuses_to_write_nan() -> None:
    with pytest.raises(ValueError):
        jsonio.dumps([math.nan])
