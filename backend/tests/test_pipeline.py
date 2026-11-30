"""Tests run fully offline: provider=fake, temp database. No API key, no cost."""

import os
import tempfile

os.environ["LLM_PROVIDER"] = "fake"
os.environ["APP_DB_PATH"] = os.path.join(tempfile.mkdtemp(), "test.sqlite")

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from api.main import app
from core import grounding
from core.assess import weighted_overall
from core.config import rubric
from core.schemas import Claim

DOC = (
    "We developed a low-cost sodium-ion battery prototype for grid storage. "
    "The prototype was validated in a field pilot with a regional utility partner over six months. "
    "Results show 92% capacity retention after 2000 cycles, and the cell chemistry avoids cobalt. "
    "A patent application has been filed by the university. The market for stationary storage is growing fast."
)


# --- schema rules -------------------------------------------------------------

def test_claim_requires_evidence_when_stated():
    with pytest.raises(ValidationError):
        Claim(value="a market", evidence=[])


def test_claim_null_must_have_no_evidence():
    with pytest.raises(ValidationError):
        Claim(value=None, evidence=["some quote"])
    assert Claim(value=None, evidence=[]).value is None


# --- scoring math -------------------------------------------------------------

def test_weights_sum_to_one():
    assert abs(sum(d["weight"] for d in rubric()["dimensions"]) - 1) < 1e-9


def test_weighted_overall():
    rub = rubric()
    assert weighted_overall({d["id"]: 5 for d in rub["dimensions"]}, rub) == 5.0
    assert weighted_overall({d["id"]: 1 for d in rub["dimensions"]}, rub) == 1.0
    scores = {d["id"]: 1 for d in rub["dimensions"]} | {"tech_maturity": 5}
    w = next(d["weight"] for d in rub["dimensions"] if d["id"] == "tech_maturity")
    assert weighted_overall(scores, rub) == pytest.approx(1 + 4 * w)


# --- grounding ----------------------------------------------------------------

def test_grounding_exact_fuzzy_and_missing():
    g = grounding.check(
        [
            ("a", "validated in a field pilot with a regional utility partner"),  # exact
            ("b", "Results show 92 % capacity retention after 2000 cycles"),  # small difference
            ("c", "The company has 40 paying customers in Germany"),  # invented
        ],
        DOC,
    )
    status = [c.status for c in g.checks]
    assert status[0] == "exact"
    assert status[1] in ("exact", "fuzzy")
    assert status[2] == "not_found"
    assert g.found == 2


def test_grounding_ignores_whitespace_and_curly_quotes():
    g = grounding.check([("a", "the  cell chemistry\navoids cobalt")], DOC.replace("cell", "cell"))
    assert g.checks[0].status == "exact"


# --- end to end through the API (fake provider) -------------------------------

def test_api_end_to_end():
    c = TestClient(app)
    r = c.post("/api/documents/text", json={"title": "Sodium battery", "text": DOC})
    assert r.status_code == 200
    doc_id = r.json()["added"][0]

    assert c.post(f"/api/documents/{doc_id}/assess").status_code == 409  # must extract first
    ex = c.post(f"/api/documents/{doc_id}/extract").json()["extraction"]
    assert ex["grounding"]["found"] == ex["grounding"]["total"]

    a = c.post(f"/api/documents/{doc_id}/assess").json()["assessment"]
    assert {s["dimension_id"] for s in a["scores"]} == {d["id"] for d in rubric()["dimensions"]}
    assert 1 <= a["overall"] <= 5

    rows = c.get("/api/compare").json()["rows"]
    assert rows[0]["doc_id"] == doc_id and rows[0]["rank"] == 1
    assert c.get("/api/export/portfolio.csv").status_code == 200
    assert c.get("/api/export/portfolio.xlsx").status_code == 200
    assert "Sodium battery" in c.get(f"/api/documents/{doc_id}/report.html").text

    # second call is served from cache
    again = c.post(f"/api/documents/{doc_id}/extract").json()["extraction"]
    assert again["meta"]["cached"] is True


def test_short_text_rejected():
    c = TestClient(app)
    assert c.post("/api/documents/text", json={"title": "x", "text": "too short"}).status_code == 400


def test_outdated_rubric_scores_hidden_then_cleared():
    from core import store

    c = TestClient(app)
    doc_id = c.post("/api/documents/text", json={"title": "Old rubric", "text": DOC + " Scored long ago."}).json()["added"][0]
    c.post(f"/api/documents/{doc_id}/extract")
    a = c.post(f"/api/documents/{doc_id}/assess").json()["assessment"]
    store.save_result(doc_id, "assessment", a | {"rubric_version": "0.0-old"})

    doc = next(d for d in c.get("/api/documents").json() if d["id"] == doc_id)
    assert doc["assessment"] is None and doc["outdated_rubric"] == "0.0-old"
    assert c.get("/api/maintenance").json()["outdated_assessments"] >= 1

    assert c.post("/api/maintenance/outdated").json()["deleted"] >= 1
    doc = next(d for d in c.get("/api/documents").json() if d["id"] == doc_id)
    assert doc["outdated_rubric"] is None and doc["extraction"] is not None  # extraction kept

    assert c.post("/api/maintenance/cache").json()["deleted"] >= 1
    assert c.post("/api/maintenance/reset").json()["deleted"] >= 1
    assert c.get("/api/documents").json() == []


def test_usage_ledger_survives_cache_clear_and_reset():
    from core import store

    c = TestClient(app)
    before = c.get("/api/usage").json()["cost_usd"]
    store.record_usage("claude-opus-5-5", 1000, 500, 0.014, "test")
    c.post("/api/maintenance/cache")
    c.post("/api/maintenance/reset")
    after = c.get("/api/usage").json()
    assert after["cost_usd"] == pytest.approx(before + 0.014)


def test_passcode_gate(monkeypatch):
    from fastapi.testclient import TestClient
    from api.main import app
    monkeypatch.setenv("APP_PASSCODE", "s3cret")
    c = TestClient(app)
    assert c.get("/api/session").json() == {"required": True, "unlocked": False}
    assert c.get("/api/status").status_code == 401
    assert c.post("/api/session/unlock", json={"passcode": "nope"}).status_code == 401
    assert c.post("/api/session/unlock", json={"passcode": "s3cret"}).status_code == 200
    assert c.get("/api/status").status_code == 200  # cookie set by unlock
    monkeypatch.delenv("APP_PASSCODE")
    assert TestClient(app).get("/api/status").status_code == 200  # no passcode configured = open
