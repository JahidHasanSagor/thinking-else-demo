"""Turn uploads (PDF, text, markdown samples) into SourceDocuments."""

from __future__ import annotations

import hashlib
import io
import re
from pathlib import Path

import pdfplumber
import yaml

from .config import SAMPLES_DIR, settings
from .schemas import SourceDocument


class IngestError(Exception):
    pass


def _clean(text: str) -> str:
    text = text.replace("\r\n", "\n").replace(" ", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def make_document(title: str, text: str, source: str, pages: int | None = None) -> SourceDocument:
    text = _clean(text)
    if len(text) < 200:
        raise IngestError(f"'{title}': only {len(text)} characters of text found (scanned PDF? needs OCR).")
    max_chars = settings()["ingest"]["max_chars"]
    if len(text) > max_chars:
        # Explicit rejection rather than silent truncation: a cut document produces a confidently wrong profile.
        raise IngestError(f"'{title}': {len(text):,} characters exceeds the {max_chars:,} limit for this MVP.")
    doc_id = hashlib.sha256(text.encode()).hexdigest()[:12]  # content hash => same doc never stored twice
    return SourceDocument(id=doc_id, title=title, source=source, text=text, chars=len(text), pages=pages)


def from_pdf(filename: str, data: bytes) -> SourceDocument:
    try:
        with pdfplumber.open(io.BytesIO(data)) as pdf:
            pages = [p.extract_text() or "" for p in pdf.pages]
    except Exception as e:  # pdfplumber raises several exception types for bad files
        raise IngestError(f"'{filename}': could not read PDF ({e}).") from e
    return make_document(Path(filename).stem, "\n\n".join(pages), filename, pages=len(pages))


def from_text(title: str, text: str, source: str = "pasted") -> SourceDocument:
    return make_document(title or "Untitled", text, source)


def from_upload(filename: str, data: bytes) -> SourceDocument:
    if filename.lower().endswith(".pdf"):
        return from_pdf(filename, data)
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as e:
        raise IngestError(f"'{filename}': not a PDF or UTF-8 text file.") from e
    if filename.lower().endswith(".md"):
        return from_markdown(text, filename)
    return from_text(Path(filename).stem, text, filename)


def from_markdown(text: str, filename: str) -> SourceDocument:
    """Sample files carry YAML front matter (title, source_url) above the project text."""
    meta: dict = {}
    if text.startswith("---"):
        _, fm, text = text.split("---", 2)
        meta = yaml.safe_load(fm) or {}
    return make_document(
        meta.get("title", Path(filename).stem), text, meta.get("source_url", filename)
    )


def load_samples() -> tuple[list[SourceDocument], list[str]]:
    docs, errors = [], []
    for path in sorted(SAMPLES_DIR.glob("*.md")):
        try:
            docs.append(from_markdown(path.read_text(), path.name))
        except IngestError as e:
            errors.append(str(e))
    return docs, errors
