"""Bounded streaming reader for zstd-compressed JSON Lines files.

Every path is resolved inside the configured data directory and must match one
of the known file layouts. Decompression is streamed with a capped window size,
a cap on total decompressed bytes and a cap on line length, so a malformed or
hostile file cannot exhaust memory.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import zstandard

from . import jsonio

SERIES_FILE = re.compile(r"^val/events_(\d{1,12})_grid\.jsonl\.zst$")
SUPPLEMENT_FILE = re.compile(r"^val-ability-supplements/(\d{1,12})\.jsonl\.zst$")

MAX_COMPRESSED_BYTES = 512 * 1024 * 1024
MAX_DECOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024
MAX_LINE_BYTES = 32 * 1024 * 1024
MAX_WINDOW_BYTES = 1 << 27
CHUNK_BYTES = 1 << 20


class DataFileError(ValueError):
    """Raised when a data file is outside the allowed layout or violates a limit."""


def resolve_data_file(data_dir: Path, relative: str, pattern: re.Pattern[str]) -> Path:
    if not pattern.fullmatch(relative):
        raise DataFileError("unexpected data file name")
    root = data_dir.resolve()
    candidate = (root / relative).resolve()
    if not candidate.is_relative_to(root):
        raise DataFileError("data file outside data directory")
    if not candidate.is_file():
        raise DataFileError("data file not found")
    if candidate.stat().st_size > MAX_COMPRESSED_BYTES:
        raise DataFileError("data file too large")
    return candidate


def iter_lines(path: Path, max_line: int = MAX_LINE_BYTES, max_total: int = MAX_DECOMPRESSED_BYTES) -> Iterator[bytes]:
    decompressor = zstandard.ZstdDecompressor(max_window_size=MAX_WINDOW_BYTES)
    total = 0
    pending = bytearray()
    with path.open("rb") as handle, decompressor.stream_reader(handle) as stream:
        while True:
            try:
                chunk = stream.read(CHUNK_BYTES)
            except zstandard.ZstdError as exc:
                raise DataFileError("corrupt zstd stream") from exc
            if not chunk:
                break
            total += len(chunk)
            if total > max_total:
                raise DataFileError("decompressed size limit exceeded")
            pending += chunk
            start = 0
            while True:
                newline = pending.find(b"\n", start)
                if newline < 0:
                    break
                if newline - start > max_line:
                    raise DataFileError("line length limit exceeded")
                if newline > start:
                    yield bytes(pending[start:newline])
                start = newline + 1
            del pending[:start]
            if len(pending) > max_line:
                raise DataFileError("line length limit exceeded")
    if pending.strip():
        yield bytes(pending)


def iter_json(path: Path) -> Iterator[dict[str, Any]]:
    for number, line in enumerate(iter_lines(path), start=1):
        try:
            record = jsonio.loads(line)
        except jsonio.JSONError as exc:
            raise DataFileError(f"invalid JSON on line {number}") from exc
        if not isinstance(record, dict):
            raise DataFileError(f"line {number} is not a JSON object")
        yield record
