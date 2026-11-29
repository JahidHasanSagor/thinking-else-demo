"""Download the sample set: real, public arXiv abstracts -> data/samples/*.md

Usage:  python scripts/fetch_arxiv_samples.py

The mix is deliberate so scores spread out:
  applied  - prototype / platform / real-world evaluation with users
  early    - fundamental theory, no application path
  ambiguous- applied framing but modelling-only or research-stage
`expected` is only my selection note for picking the set. It is NOT a gold label.
"""

from __future__ import annotations

import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

SAMPLES = [
    ("2310.07000", "applied"),    # AI ECG platform, feasibility evaluation in a health system
    ("2509.15957", "applied"),    # LLM clinical retrieval, real-world hospital evaluation
    ("2408.11655", "applied"),    # high-capacity Na-ion battery electrode
    ("1710.00743", "early"),      # symmetry-enriched quantum spin liquids (theory)
    ("2507.13688", "early"),      # Majorana flat bands in a Kitaev model (theory)
    ("2405.20386", "early"),      # string-theory swampland (theory)
    ("2411.15240", "ambiguous"),  # foundation model for wearable data in mental-health research
    ("2510.20135", "ambiguous"),  # solar-thermal direct air capture: design optimisation + impact model
]

OUT = Path(__file__).resolve().parents[1] / "data" / "samples"
NS = {"a": "http://www.w3.org/2005/Atom"}


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:50]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    ids = ",".join(i for i, _ in SAMPLES)
    url = "https://export.arxiv.org/api/query?" + urllib.parse.urlencode({"id_list": ids, "max_results": len(SAMPLES)})
    root = ET.fromstring(urllib.request.urlopen(url, timeout=60).read())
    expected = dict(SAMPLES)
    rows = ["file,title,source_url,expected"]
    for e in root.findall("a:entry", NS):
        arxiv_id = e.find("a:id", NS).text.rsplit("/abs/", 1)[1].split("v")[0]
        title = " ".join(e.find("a:title", NS).text.split())
        abstract = " ".join(e.find("a:summary", NS).text.split())
        authors = [a.find("a:name", NS).text for a in e.findall("a:author", NS)]
        published = e.find("a:published", NS).text[:10]
        src = f"https://arxiv.org/abs/{arxiv_id}"
        name = f"{slug(title)}.md"
        (OUT / name).write_text(
            "---\n"
            f"title: \"{title.replace(chr(34), chr(39))}\"\n"
            f"source_url: {src}\n"
            f"published: {published}\n"
            f"authors: \"{', '.join(authors[:6])}{' et al.' if len(authors) > 6 else ''}\"\n"
            f"expected: {expected.get(arxiv_id, 'unknown')}\n"
            "---\n\n"
            f"# {title}\n\n"
            f"Authors: {', '.join(authors)}\n\n"
            f"{abstract}\n"
        )
        rows.append(f"{name},\"{title.replace(chr(34), chr(39))}\",{src},{expected.get(arxiv_id)}")
        print("wrote", name)
    (OUT / "sources.csv").write_text("\n".join(rows) + "\n")


if __name__ == "__main__":
    main()
