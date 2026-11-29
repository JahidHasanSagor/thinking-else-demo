"""Step 3: profile + rubric -> per-dimension scores (LLM call 2) + weighted overall (Python)."""

from __future__ import annotations

import yaml

from . import grounding, llm
from .config import prompt, rubric
from .schemas import AssessmentResult, LLMAssessment, ProjectProfile, SourceDocument


def weighted_overall(scores: dict[str, int], rub: dict) -> float:
    """Overall = sum(weight * score). Done in Python, not by the LLM: deterministic,
    testable, and changing a weight in rubric.yaml re-ranks without a new API call."""
    return round(sum(d["weight"] * scores[d["id"]] for d in rub["dimensions"]), 2)


def _check_dimensions(rub: dict):
    expected = {d["id"] for d in rub["dimensions"]}

    def check(a: LLMAssessment) -> None:
        got = [s.dimension_id for s in a.scores]
        if sorted(got) != sorted(expected):
            raise ValueError(f"scores must cover exactly these dimension ids once each: {sorted(expected)}; got {got}")
        for s in a.scores:
            if not s.insufficient_evidence and not s.evidence:
                raise ValueError(f"{s.dimension_id}: a score without insufficient_evidence must cite evidence quotes")

    return check


def assess(doc: SourceDocument, profile: ProjectProfile, use_cache: bool = True, run: int = 0) -> AssessmentResult:
    rub = rubric()
    rubric_text = yaml.safe_dump({"dimensions": rub["dimensions"]}, sort_keys=False, allow_unicode=True)
    system = prompt("assess").replace("{missing_evidence_rule}", rub["missing_evidence_rule"].strip())
    user = (
        f"<rubric version=\"{rub['version']}\">\n{rubric_text}</rubric>\n\n"
        f"<profile>\n{profile.model_dump_json(indent=1)}\n</profile>\n\n"
        f"<document title=\"{doc.title}\">\n{doc.text}\n</document>\n\n"
        "Score the project on every rubric dimension."
    )
    result, meta = llm.call_structured(
        system=system,
        user=user,
        schema=LLMAssessment,
        check=_check_dimensions(rub),
        # `run` lets the consistency check request independent repeats instead of cache hits.
        cache_extra=f"run={run}",
        use_cache=use_cache,
    )
    order = {d["id"]: i for i, d in enumerate(rub["dimensions"])}
    scores = sorted(result.scores, key=lambda s: order[s.dimension_id])
    quotes = [(s.dimension_id, q) for s in scores for q in s.evidence]
    return AssessmentResult(
        rubric_version=rub["version"],
        scores=scores,
        summary=result.summary,
        overall=weighted_overall({s.dimension_id: s.score for s in scores}, rub),
        meta=meta,
        grounding=grounding.check(quotes, doc.text),
    )
