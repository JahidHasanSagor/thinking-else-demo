"""Step 2: source document -> structured ProjectProfile (LLM call 1)."""

from __future__ import annotations

from . import grounding, llm
from .config import prompt
from .schemas import ExtractionResult, ProjectProfile, SourceDocument


def profile_quotes(p: ProjectProfile) -> list[tuple[str, str]]:
    """Every (field, quote) pair in a profile, for the grounding check."""
    out: list[tuple[str, str]] = []
    for name in ProjectProfile.model_fields:
        v = getattr(p, name)
        if hasattr(v, "evidence"):
            out += [(name, q) for q in v.evidence]
    for s in p.sdgs:
        out += [(f"sdg_{s.sdg}", q) for q in s.evidence]
    return out


def extract(doc: SourceDocument, use_cache: bool = True) -> ExtractionResult:
    # The document goes in the user turn inside tags, so instructions (system) and data (user) stay separate.
    user = (
        f"<document title=\"{doc.title}\">\n{doc.text}\n</document>\n\n"
        "Extract the project profile from the document above."
    )
    profile, meta = llm.call_structured(
        system=prompt("extract"), user=user, schema=ProjectProfile, use_cache=use_cache
    )
    return ExtractionResult(profile=profile, meta=meta, grounding=grounding.check(profile_quotes(profile), doc.text))
