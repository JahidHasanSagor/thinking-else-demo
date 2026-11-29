"""Loads settings, rubric and prompt files. Everything tunable lives in files, not code."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

import yaml
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
CONFIG_DIR = ROOT / "config"
PROMPTS_DIR = ROOT / "prompts"
DATA_DIR = ROOT / "data"
SAMPLES_DIR = DATA_DIR / "samples"
DB_PATH = Path(os.environ.get("APP_DB_PATH", DATA_DIR / "app.sqlite"))

load_dotenv(ROOT / ".env")


@lru_cache
def settings() -> dict:
    s = yaml.safe_load((CONFIG_DIR / "settings.yaml").read_text())
    # Env overrides let tests or a quick experiment switch model/provider without editing the file.
    if p := os.environ.get("LLM_PROVIDER"):
        s["llm"]["provider"] = p
    if m := os.environ.get("LLM_MODEL"):
        s["llm"]["model"] = m
    return s


@lru_cache
def rubric() -> dict:
    r = yaml.safe_load((CONFIG_DIR / "rubric.yaml").read_text())
    total = sum(d["weight"] for d in r["dimensions"])
    if abs(total - 1.0) > 1e-6:
        raise ValueError(f"rubric weights must sum to 1.0, got {total}")
    return r


def prompt(name: str) -> str:
    """Prompts are markdown files so they can be read, diffed and explained on their own."""
    return (PROMPTS_DIR / f"{name}.md").read_text()
