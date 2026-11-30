"""Offline stand-in for the LLM (provider: fake). Keyword heuristics, NOT a real assessment.

Exists so tests and a no-key UI walkthrough work without spending tokens. Quotes are real
sentences from the document, so the grounding check passes on fake output too.
"""

from __future__ import annotations

import re

KEYWORDS = {
    "tech_maturity": ["prototype", "demonstrat", "pilot", "field", "validated", "deployed", "trial"],
    "market_potential": ["market", "customer", "industr", "commercial", "cost", "user"],
    "scalability": ["scal", "manufactur", "large-scale", "low-cost", "software", "platform"],
    "impact_potential": ["climate", "health", "energy", "emission", "sustainab", "patient", "water"],
    "novelty": ["novel", "first", "new approach", "unlike", "outperform", "state-of-the-art", "state of the art"],
    "team_capability": ["university", "consortium", "partner", "team", "expert", "collaborat"],
    "evidence_quality": ["%", "results", "show", "measured", "achiev", "data"],
}


def _doc(user: str) -> str:
    m = re.search(r"<document[^>]*>\n(.*?)\n</document>", user, re.S)
    return m.group(1) if m else user


def _sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if 30 < len(s.strip()) < 400]


def _find(sents: list[str], words: list[str]) -> str | None:
    return next((s for s in sents if any(w in s.lower() for w in words)), None)


def _claim(sents, words):
    s = _find(sents, words)
    return {"value": s[:160], "evidence": [s]} if s else {"value": None, "evidence": []}


def respond(schema_name: str, user: str) -> dict:
    text = _doc(user)
    sents = _sentences(text) or [text[:200]]
    if schema_name == "ProjectProfile":
        title = re.search(r'<document title="([^"]*)"', user)
        trl_s = _find(sents, KEYWORDS["tech_maturity"])
        return {
            "title": title.group(1) if title else "Untitled",
            "research_field": "(fake) unknown",
            "problem": {"value": sents[0][:160], "evidence": [sents[0]]},
            "solution": _claim(sents, ["we propose", "we develop", "approach", "method", "novel"]),
            "trl": {"level": 5 if trl_s else 2, "justification": "(fake) keyword heuristic", "evidence": [trl_s] if trl_s else []},
            "target_markets": _claim(sents, KEYWORDS["market_potential"]),
            "potential_customers": _claim(sents, ["customer", "user", "operator", "hospital", "farmer"]),
            "team_signals": _claim(sents, ["university", "consortium", "partner", "team"]),
            "ip_signals": _claim(sents, ["patent", "licen", "publication"]),
            "funding_signals": _claim(sents, ["funding", "grant", "investment", "budget"]),
            "societal_impact": _claim(sents, KEYWORDS["impact_potential"]),
            "sdgs": [],
            "key_risks": ["(fake) not analysed offline"],
            "open_questions": ["(fake) not analysed offline"],
        }
    if schema_name == "LLMAssessment":
        dims = re.findall(r"- id: (\w+)", user)
        scores = []
        for d in dims:
            words = KEYWORDS.get(d, [])
            hits = [s for s in sents if any(w in s.lower() for w in words)]
            score = min(5, 1 + len(hits))
            scores.append({
                "dimension_id": d,
                "score": score,
                "rationale": f"(fake) {len(hits)} sentence(s) matched keywords for this dimension.",
                "evidence": hits[:2],
                "insufficient_evidence": not hits,
            })
        return {"scores": scores, "summary": "(fake) Offline heuristic scores. Set provider: anthropic for real assessment."}
    raise ValueError(f"fake provider has no stub for {schema_name}")
