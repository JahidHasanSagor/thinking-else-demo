"""Pydantic models: the backbone of the pipeline.

One definition does three jobs:
  1. its JSON schema is sent to Claude as the structured-output format,
  2. it validates whatever comes back (the API constrains shape; Pydantic also
     enforces our business rules below, e.g. "a stated claim must cite evidence"),
  3. it is the typed object the rest of the code and the API work with.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator


# ---------------------------------------------------------------------------
# Extraction (LLM call 1)
# ---------------------------------------------------------------------------

class Claim(BaseModel):
    """A single extracted fact plus the verbatim source quotes that support it.

    value = None means the document does not state it. We never let the model
    fill a field without evidence: that's what makes the grounding check possible.
    """

    value: str | None = Field(description="The extracted fact, or null if the document does not state it.")
    evidence: list[str] = Field(
        description="Verbatim quotes copied exactly from the source text that support the value. Empty if value is null."
    )

    @model_validator(mode="after")
    def evidence_matches_value(self) -> "Claim":
        if self.value is not None and not self.evidence:
            raise ValueError("a stated value must include at least one verbatim evidence quote")
        if self.value is None and self.evidence:
            raise ValueError("evidence given but value is null; set the value or drop the evidence")
        return self


class TRL(BaseModel):
    level: int | None = Field(ge=1, le=9, description="Technology Readiness Level 1-9, or null if it cannot be inferred.")
    justification: str = Field(description="One or two sentences explaining the level, or 'not stated'.")
    evidence: list[str] = Field(description="Verbatim quotes supporting the level.")


class SDGLink(BaseModel):
    sdg: int = Field(ge=1, le=17, description="UN Sustainable Development Goal number, 1-17.")
    name: str
    evidence: list[str] = Field(description="Verbatim quotes showing the link.")


class ProjectProfile(BaseModel):
    title: str
    research_field: str
    problem: Claim
    solution: Claim
    trl: TRL
    target_markets: Claim = Field(description="Application areas or markets, comma-separated.")
    potential_customers: Claim
    team_signals: Claim = Field(description="Host institution, consortium, partners, expertise.")
    ip_signals: Claim = Field(description="Patents, licences, publications.")
    funding_signals: Claim = Field(description="Grants, investment, budget.")
    societal_impact: Claim
    sdgs: list[SDGLink]
    key_risks: list[str] = Field(description="Main technical, market or execution risks, inferred where reasonable.")
    open_questions: list[str] = Field(description="What a funder would need to ask that the document does not answer.")


# ---------------------------------------------------------------------------
# Assessment (LLM call 2)
# ---------------------------------------------------------------------------

class DimensionScore(BaseModel):
    dimension_id: str
    score: int = Field(ge=1, le=5)
    rationale: str = Field(description="Two to three sentences referring to the rubric anchors.")
    evidence: list[str] = Field(description="Verbatim quotes from the source supporting the score.")
    insufficient_evidence: bool


class LLMAssessment(BaseModel):
    """What the model returns. The overall score is deliberately NOT here: Python computes it."""

    scores: list[DimensionScore]
    summary: str = Field(description="Two-sentence overall view for a funder.")


# ---------------------------------------------------------------------------
# Pipeline records (not sent to the LLM)
# ---------------------------------------------------------------------------

class RunMeta(BaseModel):
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0
    latency_s: float = 0.0
    cached: bool = False
    attempts: int = 1


class QuoteCheck(BaseModel):
    field: str
    quote: str
    status: Literal["exact", "fuzzy", "not_found"]
    similarity: float


class Grounding(BaseModel):
    total: int
    found: int
    checks: list[QuoteCheck]

    @property
    def rate(self) -> float:
        return self.found / self.total if self.total else 1.0


class ExtractionResult(BaseModel):
    profile: ProjectProfile
    meta: RunMeta
    grounding: Grounding


class AssessmentResult(BaseModel):
    rubric_version: str
    scores: list[DimensionScore]
    summary: str
    overall: float
    meta: RunMeta
    grounding: Grounding


class SourceDocument(BaseModel):
    id: str
    title: str
    source: str  # filename, URL or "pasted"
    text: str
    chars: int
    pages: int | None = None
