from __future__ import annotations

from pathlib import Path

import pytest
import zstandard

from tactovyr.reader import SERIES_FILE, DataFileError, iter_json, iter_lines, resolve_data_file


def write(path: Path, payload: bytes) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(zstandard.ZstdCompressor().compress(payload))
    return path


def test_resolves_expected_layout(tmp_path: Path) -> None:
    write(tmp_path / "val" / "events_123_grid.jsonl.zst", b'{"a": 1}\n')
    assert resolve_data_file(tmp_path, "val/events_123_grid.jsonl.zst", SERIES_FILE).name == "events_123_grid.jsonl.zst"


@pytest.mark.parametrize("name", [
    "../val/events_123_grid.jsonl.zst",
    "val/../../etc/passwd",
    "val/events_123_grid.jsonl",
    "val/events_abc_grid.jsonl.zst",
    "/etc/passwd",
    "lol/events_123_grid.jsonl.zst",
])
def test_rejects_unexpected_paths(tmp_path: Path, name: str) -> None:
    with pytest.raises(DataFileError):
        resolve_data_file(tmp_path, name, SERIES_FILE)


def test_rejects_symlink_escape(tmp_path: Path) -> None:
    outside = write(tmp_path / "outside" / "x.zst", b"{}\n")
    data = tmp_path / "data"
    (data / "val").mkdir(parents=True)
    (data / "val" / "events_1_grid.jsonl.zst").symlink_to(outside)
    with pytest.raises(DataFileError):
        resolve_data_file(data, "val/events_1_grid.jsonl.zst", SERIES_FILE)


def test_streams_lines_and_skips_blank(tmp_path: Path) -> None:
    path = write(tmp_path / "f.zst", b'{"a": 1}\n\n{"a": 2}')
    assert [r["a"] for r in iter_json(path)] == [1, 2]


def test_line_length_limit(tmp_path: Path) -> None:
    path = write(tmp_path / "f.zst", b"x" * 5000 + b"\n")
    with pytest.raises(DataFileError):
        list(iter_lines(path, max_line=1000))


def test_decompressed_size_limit(tmp_path: Path) -> None:
    path = write(tmp_path / "f.zst", (b'{"a": 1}\n') * 100_000)
    with pytest.raises(DataFileError):
        list(iter_lines(path, max_total=10_000))


def test_corrupt_stream(tmp_path: Path) -> None:
    path = tmp_path / "f.zst"
    path.write_bytes(b"\x28\xb5\x2f\xfd" + b"\x00garbage" * 50)
    with pytest.raises(DataFileError):
        list(iter_lines(path))


@pytest.mark.parametrize("payload", [b"{not json}\n", b"[1, 2]\n", b'"text"\n', b'{"a": NaN}\n'])
def test_invalid_records(tmp_path: Path, payload: bytes) -> None:
    path = write(tmp_path / "f.zst", payload)
    with pytest.raises(DataFileError):
        list(iter_json(path))


def test_deep_nesting_rejected(tmp_path: Path) -> None:
    # Nesting deep enough to exhaust the parser is reported as a data error, not a crash.
    path = write(tmp_path / "f.zst", b'{"a":' + b"[" * 20000 + b"]" * 20000 + b"}\n")
    with pytest.raises(DataFileError):
        list(iter_json(path))
