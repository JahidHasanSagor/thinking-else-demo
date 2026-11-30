# Research Innovation Potential Assessor

A working demo, built for my Data & AI trainee interview, that assesses the innovation potential of
research projects with AI in a way people can check.

Upload research documents → Claude extracts an evidence-backed profile → scores it against a
configurable rubric → compare the portfolio → export reports. Every claim is backed by a quote from
the source document, and every quote is checked against the source.

> **Independent prototype.** Not affiliated with or endorsed by Else Thinking, and it does not use their
> data, branding or methodology. The rubric in `config/rubric.yaml` is **my illustrative assumption**.

## What it does

| Step | What happens |
|---|---|
| **01 Ingest** | Upload PDF, TXT or Markdown, or paste text. Duplicate documents are detected by content hash. |
| **02 Extract** | LLM call 1: a structured profile (problem, solution, TRL, markets, team, IP, impact, risks), each field backed by a quote or marked "not stated". |
| **03 Assess** | LLM call 2: 7 rubric dimensions scored 1–5 with reasons and evidence. Missing evidence scores 1. The overall score is a weighted sum computed in Python. |
| **04 Compare** | Ranked portfolio, rule-based insight cards and next steps, plus three charts (portfolio map, compare projects, portfolio gaps), each exportable as PNG. |
| **05 Report** | A printable one-page profile per project; the whole portfolio as Excel or CSV. |

Throughout the app: a confidence badge per assessment, a cost and time estimate before each run, a
running total of API spend, and a cache so re-runs are free.

**Stack:** Python 3.13 · FastAPI · Pydantic v2 · Anthropic SDK · pandas · SQLite · React 19 · TypeScript · Vite · recharts

## Try it

```bash
git clone https://github.com/JahidHasanSagor/thinking-else-demo.git
cd thinking-else-demo

# first-time setup (needs Python 3.13, uv and Node 20+)
cd backend && uv venv -p 3.13 .venv && uv pip install --python .venv/bin/python -r requirements.txt
cd ../frontend && npm install && cd ..
```

**Without an API key (free, offline):**
```bash
LLM_PROVIDER=fake ./dev.sh    # keyword heuristics instead of Claude, clearly labelled "offline mode"
```

**With Claude** (about $0.10 per document on Claude Opus 5.5 at low effort):
```bash
cp .env.example .env          # add your ANTHROPIC_API_KEY
./dev.sh                      # backend :8000 + frontend :5173
```

Open http://localhost:5173 → **Load 8 samples** (real arXiv abstracts) → **Extract** in step 02 →
**Score** in step 03.

**Deploying** (for example on Railway): the root `Dockerfile` builds the page and serves it with the API
from one service. Set `APP_PASSCODE` to require a passcode before anything loads; every `/api` call is
checked on the server. Unset (local use) means no passcode.

Tests (offline, no API cost): `cd backend && .venv/bin/python -m pytest -q`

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
| `data/gold_labels.csv` | blank template for hand-scored gold labels (evaluation step, not built yet) |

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

## Limitations
- Abstracts carry little evidence, so scores skew low; full project documents work better.
- Novelty is judged only from the document's own comparison with prior work.
- The rubric is an illustrative assumption, not a validated method; scores need human review.

## Next steps
- **Evaluation:** compare scores with hand-scored gold labels (`data/gold_labels.csv`): mean absolute
  error, rank correlation, and consistency across repeated runs.
- **Novelty against prior work:** search published research (for example OpenAlex) instead of relying
  on the authors' own claims.
- **Learning from past assessments:** retrieve similar, human-reviewed assessments as scoring examples.
