#!/usr/bin/env bash
# Starts backend (FastAPI :8000) and frontend (Vite :5173). Ctrl+C stops both.
# Offline mode without an API key:  LLM_PROVIDER=fake ./dev.sh
set -e
cd "$(dirname "$0")"
[ -f .env ] || echo "warning: no .env file; copy .env.example to .env and add your key (or run LLM_PROVIDER=fake ./dev.sh)"
(cd backend && .venv/bin/uvicorn api.main:app --port 8000 --reload --reload-dir core --reload-dir api) &
BACK=$!
trap 'kill $BACK 2>/dev/null' EXIT
cd frontend && npm run dev
