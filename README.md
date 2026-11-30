# Research Innovation Potential Assessor (demo MVP)

Upload research project documents → an LLM extracts an evidence-backed profile → scores it
against a configurable rubric → compare the portfolio → export.

> The rubric in `config/rubric.yaml` is **my illustrative assumption**, not any company's methodology.

## Run

```bash
cp .env.example .env          # add your ANTHROPIC_API_KEY
./dev.sh                      # backend :8000 + frontend :5173
```
Open http://localhost:5173 → **Load 8 sample projects** → **Extract** → **Score**.

No key / no cost walkthrough: `LLM_PROVIDER=fake ./dev.sh` (keyword heuristics, clearly labelled "fake").

Tests (offline): `cd backend && .venv/bin/python -m pytest -q`

First-time setup if `backend/.venv` or `frontend/node_modules` is missing:
```bash
cd backend && uv venv -p 3.13 .venv && uv pip install --python .venv/bin/python -r requirements.txt
cd ../frontend && npm install
```

## Architecture

```mermaid
flowchart LR
  UI[React page<br/>frontend/src] -->|/api| API[FastAPI<br/>backend/api/main.py]
  API --> I[ingest.py<br/>PDF/text → doc]
  API --> E[extract.py<br/>LLM call 1]
  API --> A[assess.py<br/>LLM call 2 + weighted sum]
  API --> C[compare.py<br/>pandas]
  API --> R[report.py<br/>HTML / CSV / Excel]
  E --> L[llm.py<br/>structured output · retry · cache · cost]
  A --> L
  L --> Claude[(Claude API)]
  L --> DB[(SQLite<br/>data/app.sqlite)]
  E --> G[grounding.py<br/>quotes in source?]
  A --> G
```

| Path | What |
|---|---|
| `config/settings.yaml` | model, effort, prices, thresholds |
| `config/rubric.yaml` | dimensions, weights, 1/3/5 anchors |
| `prompts/*.md` | extraction and scoring prompts |
| `backend/core/schemas.py` | Pydantic models (schema sent to the LLM + validation) |
| `data/samples/` | 8 real arXiv abstracts (`scripts/fetch_arxiv_samples.py`) |
| `data/gold_labels.csv` | **blank: fill with your own scores** for the evaluation step |

## Key design choices
- **Two LLM calls** (extract, then score) so extraction and scoring errors can be measured separately.
- **Structured outputs + Pydantic**: the API constrains JSON shape; Pydantic enforces business rules
  (a stated claim must cite a quote). On failure: one retry with the error fed back, then a visible error.
- **Overall score computed in Python**, not by the LLM: deterministic, testable, re-weightable.
- **Grounding check**: every evidence quote is matched against the source (exact, then fuzzy).
- **Cache key = hash(prompt, document, schema, model, effort, rubric)**: edits invalidate automatically;
  demo re-runs are free and instant.
- **Rubric v0.2** (7 dimensions): added *Novelty* so a safe incremental project does not outrank a
  breakthrough; split *Team & IP* into *Team Capability* (IP is rarely stated in research documents, so it
  stays in the extracted profile but is not scored); market anchors reworded for research documents;
  scalability made domain-neutral. Results scored under an older rubric version are hidden, not mixed.
- **Plain `def` endpoints**: FastAPI's thread pool runs documents in parallel with no threading code.

## Not built yet
Evaluation page (gold-set MAE / Spearman, consistency runs, disagreement view), demo script.
