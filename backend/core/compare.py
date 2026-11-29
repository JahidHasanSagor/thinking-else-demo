"""Step 4: all assessed projects -> one pandas DataFrame (comparison, ranking, export)."""

from __future__ import annotations

import pandas as pd

from .config import rubric


def portfolio_frame(records: list[dict]) -> pd.DataFrame:
    """records: [{"doc": SourceDocument, "extraction": ExtractionResult|None, "assessment": AssessmentResult}]

    One row per project, one column per rubric dimension. Wide format because that's what
    a funder reads and what Excel export wants; long format is a .melt() away.
    """
    dims = rubric()["dimensions"]
    rows = []
    for r in records:
        doc, ex, a = r["doc"], r.get("extraction"), r["assessment"]
        row = {
            "doc_id": doc.id,
            "title": ex.profile.title if ex else doc.title,
            "field": ex.profile.research_field if ex else None,
            "trl": ex.profile.trl.level if ex else None,
            "overall": a.overall,
        }
        row.update({d["id"]: next(s.score for s in a.scores if s.dimension_id == d["id"]) for d in dims})
        row["insufficient_evidence_dims"] = sum(s.insufficient_evidence for s in a.scores)
        total_q = a.grounding.total + (ex.grounding.total if ex else 0)
        found_q = a.grounding.found + (ex.grounding.found if ex else 0)
        row["grounding_rate"] = round(found_q / total_q, 3) if total_q else None
        row["cost_usd"] = round(a.meta.cost_usd + (ex.meta.cost_usd if ex else 0), 4)
        row["latency_s"] = round(a.meta.latency_s + (ex.meta.latency_s if ex else 0), 2)
        row["source"] = doc.source
        rows.append(row)

    df = pd.DataFrame(rows)
    if df.empty:
        return df
    # Rank on overall score (ties share a rank); within a tie, better-evidenced projects are listed first.
    df = df.sort_values(["overall", "evidence_quality"], ascending=False).reset_index(drop=True)
    df.insert(0, "rank", df["overall"].rank(method="min", ascending=False).astype(int))
    return df


def dimension_stats(df: pd.DataFrame) -> list[dict]:
    """Per-dimension mean / spread across the portfolio: shows where the portfolio is weak."""
    out = []
    for d in rubric()["dimensions"]:
        col = df[d["id"]]
        out.append({"id": d["id"], "name": d["name"], "mean": round(col.mean(), 2), "min": int(col.min()), "max": int(col.max())})
    return out
