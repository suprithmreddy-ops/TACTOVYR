"""Entry point for the hosted demo on Vercel.

The hosted demo serves the generated test dataset that scripts/build_demo.py
builds during each Vercel build. It contains no licensed match data.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("TACTOVYR_DB", str(ROOT / "var" / "hosted" / "tactovyr.duckdb"))

from tactovyr.api import create_app  # noqa: E402

app = create_app()
