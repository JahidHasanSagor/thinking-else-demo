"""SQLite storage: documents, latest results per document, and the LLM response cache.

Plain sqlite3 on purpose: one file, zero setup, easy to inspect with any SQLite viewer.
A new connection per call keeps it safe under FastAPI's thread pool.
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager

from .config import DB_PATH
from .schemas import SourceDocument

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY, title TEXT, source TEXT, text TEXT, chars INTEGER, pages INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS results (
    doc_id TEXT, kind TEXT, data TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (doc_id, kind)
);
CREATE TABLE IF NOT EXISTS llm_cache (
    key TEXT PRIMARY KEY, response TEXT, input_tokens INTEGER, output_tokens INTEGER,
    latency_s REAL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- Append-only record of every paid API call (including failed attempts). Never cleared by the UI,
-- so the spend shown is cumulative, unlike the cost of results currently on screen.
CREATE TABLE IF NOT EXISTS usage_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, model TEXT, input_tokens INTEGER, output_tokens INTEGER,
    cost_usd REAL, note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
"""


@contextmanager
def conn():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB_PATH)
    c.row_factory = sqlite3.Row
    try:
        c.executescript(SCHEMA)
        yield c
        c.commit()
    finally:
        c.close()


# --- documents -------------------------------------------------------------

def save_document(doc: SourceDocument) -> None:
    with conn() as c:
        c.execute(
            "INSERT OR REPLACE INTO documents (id, title, source, text, chars, pages) VALUES (?,?,?,?,?,?)",
            (doc.id, doc.title, doc.source, doc.text, doc.chars, doc.pages),
        )


def get_document(doc_id: str) -> SourceDocument | None:
    with conn() as c:
        row = c.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
    return SourceDocument(**{k: row[k] for k in SourceDocument.model_fields}) if row else None


def list_documents() -> list[SourceDocument]:
    with conn() as c:
        rows = c.execute("SELECT * FROM documents ORDER BY created_at, title").fetchall()
    return [SourceDocument(**{k: r[k] for k in SourceDocument.model_fields}) for r in rows]


def delete_document(doc_id: str) -> None:
    with conn() as c:
        c.execute("DELETE FROM documents WHERE id=?", (doc_id,))
        c.execute("DELETE FROM results WHERE doc_id=?", (doc_id,))


# --- results (latest extraction / assessment per document) -----------------

def save_result(doc_id: str, kind: str, data: dict) -> None:
    with conn() as c:
        c.execute(
            "INSERT OR REPLACE INTO results (doc_id, kind, data) VALUES (?,?,?)",
            (doc_id, kind, json.dumps(data)),
        )


def get_result(doc_id: str, kind: str) -> dict | None:
    with conn() as c:
        row = c.execute("SELECT data FROM results WHERE doc_id=? AND kind=?", (doc_id, kind)).fetchone()
    return json.loads(row["data"]) if row else None


def delete_results(doc_id: str, kind: str) -> None:
    with conn() as c:
        c.execute("DELETE FROM results WHERE doc_id=? AND kind=?", (doc_id, kind))


# --- LLM cache --------------------------------------------------------------

def cache_get(key: str) -> dict | None:
    with conn() as c:
        row = c.execute("SELECT * FROM llm_cache WHERE key=?", (key,)).fetchone()
    return dict(row) if row else None


def cache_put(key: str, response: str, input_tokens: int, output_tokens: int, latency_s: float) -> None:
    with conn() as c:
        c.execute(
            "INSERT OR REPLACE INTO llm_cache (key, response, input_tokens, output_tokens, latency_s) VALUES (?,?,?,?,?)",
            (key, response, input_tokens, output_tokens, latency_s),
        )


# --- workspace maintenance ----------------------------------------------------

def delete_outdated_assessments(current_version: str) -> int:
    """Delete assessments scored under a rubric version other than the current one."""
    with conn() as c:
        rows = c.execute("SELECT doc_id, data FROM results WHERE kind='assessment'").fetchall()
        old = [r["doc_id"] for r in rows if json.loads(r["data"]).get("rubric_version") != current_version]
        c.executemany("DELETE FROM results WHERE doc_id=? AND kind='assessment'", [(d,) for d in old])
    return len(old)


def clear_cache() -> int:
    with conn() as c:
        return c.execute("DELETE FROM llm_cache").rowcount


def reset_workspace() -> int:
    """Delete every document and result. The LLM cache is kept so re-adding samples is free."""
    with conn() as c:
        n = c.execute("SELECT COUNT(*) FROM documents").fetchone()[0]
        c.execute("DELETE FROM results")
        c.execute("DELETE FROM documents")
    return n


# --- usage ledger ---------------------------------------------------------------

def record_usage(model: str, input_tokens: int, output_tokens: int, cost_usd: float, note: str = "") -> None:
    with conn() as c:
        c.execute("INSERT INTO usage_log (model, input_tokens, output_tokens, cost_usd, note) VALUES (?,?,?,?,?)",
                  (model, input_tokens, output_tokens, cost_usd, note))


def backfill_usage(price_in: float, price_out: float, model: str) -> int:
    """One-off: before the ledger existed, paid calls only live in llm_cache. Copy them in once, priced at the
    current model's rates. Near-instant rows (offline fake provider) are skipped. A lower bound: responses
    overwritten by a re-run or failed attempts from that time are not recoverable."""
    with conn() as c:
        if c.execute("SELECT COUNT(*) FROM usage_log").fetchone()[0]:
            return 0
        rows = c.execute("SELECT input_tokens, output_tokens, created_at FROM llm_cache WHERE latency_s > 0.5").fetchall()
        c.executemany(
            "INSERT INTO usage_log (model, input_tokens, output_tokens, cost_usd, note, created_at) VALUES (?,?,?,?,?,?)",
            [(model, r["input_tokens"], r["output_tokens"],
              (r["input_tokens"] * price_in + r["output_tokens"] * price_out) / 1e6, "backfilled from cache", r["created_at"])
             for r in rows])
    return len(rows)


def usage_totals() -> dict:
    with conn() as c:
        r = c.execute("SELECT COUNT(*) n, COALESCE(SUM(cost_usd),0) cost, COALESCE(SUM(input_tokens),0) i, "
                      "COALESCE(SUM(output_tokens),0) o, MIN(created_at) since FROM usage_log").fetchone()
    return {"calls": r["n"], "cost_usd": round(r["cost"], 4), "input_tokens": r["i"], "output_tokens": r["o"], "since": r["since"]}
