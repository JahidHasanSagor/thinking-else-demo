"""Grounding check: does every evidence quote actually appear in the source text?

LLMs can "quote" text that isn't there. This is a cheap, deterministic hallucination
detector. Exact match after normalisation first; a fuzzy fallback tolerates small
differences (PDF line breaks, curly quotes, a dropped word), and anything below the
threshold is flagged as not found.
"""

from __future__ import annotations

import re

from rapidfuzz import fuzz

from .config import settings
from .schemas import Grounding, QuoteCheck

_TRANSLATE = str.maketrans({"‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-"})


def normalise(s: str) -> str:
    s = s.translate(_TRANSLATE).lower()
    s = re.sub(r"\s+", " ", s)
    return s.strip(" .,;:\"'")


def check_quote(quote: str, source_norm: str, threshold: float) -> tuple[str, float]:
    q = normalise(quote.replace("...", " ").replace("…", " "))
    if not q:
        return "not_found", 0.0
    if q in source_norm:
        return "exact", 100.0
    score = fuzz.partial_ratio(q, source_norm)
    return ("fuzzy" if score >= threshold else "not_found"), round(score, 1)


def check(quotes: list[tuple[str, str]], source_text: str) -> Grounding:
    """quotes: list of (field name, quote)."""
    threshold = settings()["grounding"]["fuzzy_threshold"]
    source_norm = normalise(source_text)
    checks = []
    for field, quote in quotes:
        status, sim = check_quote(quote, source_norm, threshold)
        checks.append(QuoteCheck(field=field, quote=quote, status=status, similarity=sim))
    found = sum(c.status != "not_found" for c in checks)
    return Grounding(total=len(checks), found=found, checks=checks)
