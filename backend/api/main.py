"""FastAPI layer: thin HTTP wrapper around core/. No business logic here.

Endpoints are plain `def` (not async): FastAPI runs them in a thread pool, so the
frontend can fire extraction for 8 documents at once and they run concurrently
without us writing any threading code.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import time

from fastapi import FastAPI, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from core import compare, ingest, report, store
from core.assess import assess
from core.config import ROOT, SAMPLES_DIR, rubric, settings
from core.extract import extract
from core.llm import LLMError
from core.schemas import AssessmentResult, ExtractionResult

app = FastAPI(title="Research Innovation Potential Assessor (demo)")
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"], allow_methods=["*"], allow_headers=["*"])

# Passcode gate: set APP_PASSCODE to require it for every /api call. Unset (local dev, tests) = open.
# The cookie holds a hash of the passcode, so changing the passcode signs everyone out.
_GATE_COOKIE = "app_gate"
_GATE_OPEN = {"/api/session", "/api/session/unlock"}


def _gate_token() -> str | None:
    code = os.environ.get("APP_PASSCODE")
    return hashlib.sha256(f"innovation-assessor:{code}".encode()).hexdigest() if code else None


def _unlocked(request: Request) -> bool:
    token = _gate_token()
    return token is None or hmac.compare_digest(request.cookies.get(_GATE_COOKIE, ""), token)


@app.middleware("http")
async def passcode_gate(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api/") and path not in _GATE_OPEN and not _unlocked(request):
        return JSONResponse({"detail": "Passcode required"}, status_code=401)
    return await call_next(request)


class Unlock(BaseModel):
    passcode: str


@app.get("/api/session")
def session(request: Request):
    return {"required": _gate_token() is not None, "unlocked": _unlocked(request)}


@app.post("/api/session/unlock")
def unlock(body: Unlock, request: Request):
    token = _gate_token()
    if token is None:
        return {"unlocked": True}
    given = hashlib.sha256(f"innovation-assessor:{body.passcode}".encode()).hexdigest()
    if not hmac.compare_digest(given, token):
        time.sleep(1)  # slows down guessing
        raise HTTPException(401, "Wrong passcode")
    r = JSONResponse({"unlocked": True})
    https = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    r.set_cookie(_GATE_COOKIE, token, max_age=30 * 24 * 3600, httponly=True, samesite="lax", secure=https)
    return r


def _extraction(doc_id: str) -> ExtractionResult | None:
    d = store.get_result(doc_id, "extraction")
    return ExtractionResult.model_validate(d) if d else None


def _assessment(doc_id: str) -> AssessmentResult | None:
    d = store.get_result(doc_id, "assessment")
    if not d:
        return None
    a = AssessmentResult.model_validate(d)
    # Results scored under an older rubric are hidden rather than mixed with new ones.
    return a if a.rubric_version == rubric()["version"] else None


def _doc_or_404(doc_id: str):
    doc = store.get_document(doc_id)
    if not doc:
        raise HTTPException(404, "document not found")
    return doc


def _summary(doc) -> dict:
    stored = store.get_result(doc.id, "assessment")
    return {
        **doc.model_dump(exclude={"text"}),
        "extraction": (e.model_dump() if (e := _extraction(doc.id)) else None),
        "assessment": (a.model_dump() if (a := _assessment(doc.id)) else None),
        # Rubric version of a hidden, outdated assessment, so the UI can explain why it needs re-scoring.
        "outdated_rubric": stored["rubric_version"]
        if stored and stored.get("rubric_version") != rubric()["version"] else None,
    }


# --- status / config --------------------------------------------------------

@app.get("/api/status")
def status():
    llm = settings()["llm"]
    _backfill_usage()
    return {
        "provider": llm["provider"],
        "model": llm["model"] if llm["provider"] != "fake" else "fake (offline heuristics)",
        "effort": llm["effort"],
        "has_key": bool(os.environ.get("ANTHROPIC_API_KEY")),
        "rubric_version": rubric()["version"],
        "samples_available": len(list(SAMPLES_DIR.glob("*.md"))),
        # USD per million tokens, for the pre-run cost estimate in the UI (0 in offline mode)
        "pricing": settings()["pricing"].get(llm["model"], {"input": 0, "output": 0})
        if llm["provider"] != "fake" else {"input": 0, "output": 0},
    }


@app.get("/api/rubric")
def get_rubric():
    return rubric()


# --- documents --------------------------------------------------------------

@app.get("/api/documents")
def list_docs():
    return [_summary(d) for d in store.list_documents()]


@app.get("/api/documents/{doc_id}/text")
def doc_text(doc_id: str):
    return {"text": _doc_or_404(doc_id).text}


@app.post("/api/documents/upload")
def upload(files: list[UploadFile]):
    added, errors = [], []
    for f in files:
        try:
            doc = ingest.from_upload(f.filename or "upload", f.file.read())
            store.save_document(doc)
            added.append(doc.id)
        except ingest.IngestError as e:
            errors.append(str(e))
    return {"added": added, "errors": errors}


class PastedText(BaseModel):
    title: str
    text: str


@app.post("/api/documents/text")
def paste(body: PastedText):
    try:
        doc = ingest.from_text(body.title, body.text)
    except ingest.IngestError as e:
        raise HTTPException(400, str(e))
    store.save_document(doc)
    return {"added": [doc.id], "errors": []}


@app.post("/api/documents/samples")
def load_samples():
    docs, errors = ingest.load_samples()
    for d in docs:
        store.save_document(d)
    return {"added": [d.id for d in docs], "errors": errors}


@app.delete("/api/documents/{doc_id}")
def delete(doc_id: str):
    store.delete_document(doc_id)
    return {"ok": True}


# --- pipeline steps ---------------------------------------------------------

@app.post("/api/documents/{doc_id}/extract")
def run_extract(doc_id: str, refresh: bool = False):
    doc = _doc_or_404(doc_id)
    try:
        result = extract(doc, use_cache=not refresh)
    except LLMError as e:
        raise HTTPException(502, str(e))
    store.save_result(doc_id, "extraction", result.model_dump())
    store.delete_results(doc_id, "assessment")  # scores depend on the profile; a new profile invalidates them
    return _summary(doc)


@app.post("/api/documents/{doc_id}/assess")
def run_assess(doc_id: str, refresh: bool = False):
    doc = _doc_or_404(doc_id)
    ex = _extraction(doc_id)
    if not ex:
        raise HTTPException(409, "run extraction first")
    try:
        result = assess(doc, ex.profile, use_cache=not refresh)
    except LLMError as e:
        raise HTTPException(502, str(e))
    store.save_result(doc_id, "assessment", result.model_dump())
    return _summary(doc)


# --- compare & export -------------------------------------------------------

def _records():
    recs = []
    for d in store.list_documents():
        if a := _assessment(d.id):
            recs.append({"doc": d, "extraction": _extraction(d.id), "assessment": a})
    return recs


@app.get("/api/compare")
def compare_view():
    df = compare.portfolio_frame(_records())
    if df.empty:
        return {"rows": [], "stats": []}
    # NaN -> None so the JSON is valid
    return {"rows": df.astype(object).where(df.notna(), None).to_dict(orient="records"), "stats": compare.dimension_stats(df)}


@app.get("/api/export/portfolio.csv")
def export_csv():
    df = compare.portfolio_frame(_records())
    return Response(report.to_csv(df), media_type="text/csv",
                    headers={"Content-Disposition": "attachment; filename=portfolio.csv"})


@app.get("/api/export/portfolio.xlsx")
def export_xlsx():
    df = compare.portfolio_frame(_records())
    return Response(report.to_excel(df),
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": "attachment; filename=portfolio.xlsx"})


@app.get("/api/documents/{doc_id}/report.html", response_class=HTMLResponse)
def profile_report(doc_id: str):
    doc = _doc_or_404(doc_id)
    ex, a = _extraction(doc_id), _assessment(doc_id)
    if not (ex and a):
        raise HTTPException(409, "extract and score this document first")
    return report.profile_html(doc, ex, a)


# --- workspace maintenance (footer) ---------------------------------------------

@app.get("/api/maintenance")
def maintenance_info():
    docs = store.list_documents()
    outdated = sum(1 for d in docs if (r := store.get_result(d.id, "assessment"))
                   and r.get("rubric_version") != rubric()["version"])
    with store.conn() as c:
        cached = c.execute("SELECT COUNT(*) FROM llm_cache").fetchone()[0]
    return {"documents": len(docs), "outdated_assessments": outdated, "cached_calls": cached}


@app.post("/api/maintenance/outdated")
def maintenance_outdated():
    return {"deleted": store.delete_outdated_assessments(rubric()["version"])}


@app.post("/api/maintenance/cache")
def maintenance_cache():
    return {"deleted": store.clear_cache()}


@app.post("/api/maintenance/reset")
def maintenance_reset():
    return {"deleted": store.reset_workspace()}


def _backfill_usage():
    llm = settings()["llm"]
    price = settings()["pricing"].get(llm["model"], {"input": 0, "output": 0})
    store.backfill_usage(price["input"], price["output"], llm["model"])


@app.get("/api/usage")
def usage():
    """Cumulative API spend from the usage ledger (estimate: tokens x list price)."""
    _backfill_usage()
    return store.usage_totals()


# Deployed build: serve the React page from the same origin as the API (mounted last so /api routes win).
_DIST = ROOT / "frontend" / "dist"
if _DIST.is_dir():
    app.mount("/", StaticFiles(directory=_DIST, html=True), name="web")
