#!/usr/bin/env python3
"""
Build search-index.json for mrzisidis.github.io and all linked sub-sites.

Crawls local HTML files in this repository as well as same-origin remote
sub-sites (e.g. /ib-cs-mini-websites/ and /gcse-cs-mini-websites/) so that
the shared search widget works across the entire Computer Science Hub.
"""

from __future__ import annotations

import argparse
from collections import deque
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
from typing import Any
from urllib.error import URLError
from urllib.parse import urldefrag, urljoin, urlparse
from urllib.request import Request, urlopen

BASE_URL = "https://mrzisidis.github.io"
REMOTE_SEEDS = [
    f"{BASE_URL}/ib-cs-mini-websites/",
    f"{BASE_URL}/gcse-cs-mini-websites/",
    f"{BASE_URL}/igcse-cs-mini-websites/",
]
IGNORED_TAGS = {"script", "style", "noscript", "svg", "template"}
CHROME_TAGS = {"nav", "footer"}
HEADING_TAGS = {"h1", "h2", "h3", "h4"}
MAX_KEYWORDS_CHARS = 2000


def clean_text(text: str) -> str:
    """Collapse whitespace and strip leading/trailing spaces."""
    return re.sub(r"\s+", " ", text).strip()


def infer_category(url: str) -> str:
    """Infer curriculum category from a page URL."""
    path = urlparse(url).path.lower()
    if "/ib-cs-mini-websites" in path or "/ib-cs/" in path:
        return "IB CS"
    if "/igcse-cs-mini-websites" in path:
        return "iGCSE CS"
    if "/gcse-cs-mini-websites" in path:
        return "GCSE CS"
    return "CS Hub"


def normalize_url(url: str) -> str:
    """Normalize a URL by removing fragments and index.html suffixes."""
    clean, _ = urldefrag(url)
    parsed = urlparse(clean)
    path = parsed.path
    if path.endswith("/index.html"):
        path = path[: -len("index.html")]
    elif path == "/index.html":
        path = "/"
    return f"{parsed.scheme}://{parsed.netloc}{path}"


class PageParser(HTMLParser):
    """Lightweight HTML parser to extract title, metadata, headings, text, and links."""

    def __init__(self, page_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.page_url = page_url
        self.ignore_depth = 0
        self.chrome_depth = 0
        self.in_title = False
        self.current_heading: str | None = None
        self.heading_buf: list[str] = []
        self.in_p = False
        self.p_buf: list[str] = []

        self.title = ""
        self.description = ""
        self.headings: list[str] = []
        self.paragraphs: list[str] = []
        self.body_chunks: list[str] = []
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}

        if tag in IGNORED_TAGS:
            self.ignore_depth += 1
            return

        if tag in CHROME_TAGS:
            self.chrome_depth += 1

        if tag == "meta":
            name = attr_map.get("name", "").lower()
            if name == "description" and attr_map.get("content"):
                self.description = clean_text(attr_map["content"])
            return

        if tag == "a" and attr_map.get("href"):
            href = attr_map["href"].strip()
            if href and not href.startswith(("#", "mailto:", "javascript:", "tel:")):
                resolved = urljoin(self.page_url, href)
                parsed = urlparse(resolved)
                if f"{parsed.scheme}://{parsed.netloc}" == BASE_URL:
                    self.links.append(normalize_url(resolved))

        if self.ignore_depth > 0:
            return

        if tag == "title":
            self.in_title = True
        elif tag in HEADING_TAGS:
            self.current_heading = tag
            self.heading_buf = []
        elif tag == "p" and self.chrome_depth == 0:
            self.in_p = True
            self.p_buf = []

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in IGNORED_TAGS:
            self.ignore_depth = max(0, self.ignore_depth - 1)
            return

        if tag in CHROME_TAGS:
            self.chrome_depth = max(0, self.chrome_depth - 1)

        if tag == "title":
            self.in_title = False
        elif tag == self.current_heading:
            text = clean_text("".join(self.heading_buf))
            if text and text not in self.headings:
                self.headings.append(text)
            self.current_heading = None
            self.heading_buf = []
        elif tag == "p" and self.in_p:
            text = clean_text("".join(self.p_buf))
            if text:
                self.paragraphs.append(text)
            self.in_p = False
            self.p_buf = []

    def handle_data(self, data: str) -> None:
        if self.ignore_depth > 0:
            return
        if self.in_title:
            self.title += data
            return
        if self.current_heading is not None:
            self.heading_buf.append(data)
        if self.in_p:
            self.p_buf.append(data)
        if self.chrome_depth == 0:
            self.body_chunks.append(data)


def extract_record(html: str, url: str) -> tuple[dict[str, Any] | None, list[str]]:
    """Parse HTML into a search index record and return discovered same-origin links."""
    parser = PageParser(url)
    parser.feed(html)
    parser.close()

    body_text = clean_text(" ".join(parser.body_chunks))
    if "this is a placeholder page" in body_text.lower():
        return None, parser.links

    title = clean_text(parser.title) or (parser.headings[0] if parser.headings else url)
    description = parser.description or (parser.paragraphs[0] if parser.paragraphs else body_text[:180])
    if len(description) > 220:
        description = description[:217].rsplit(" ", 1)[0] + "..."

    # Deduplicate words in body_text while preserving order to keep index compact
    seen_words: set[str] = set()
    unique_tokens: list[str] = []
    current_len = 0
    for token in re.findall(r"[A-Za-z0-9_+#.-]{2,}", body_text):
        lower = token.lower()
        if lower not in seen_words:
            seen_words.add(lower)
            unique_tokens.append(token)
            current_len += len(token) + 1
            if current_len >= MAX_KEYWORDS_CHARS:
                break

    record = {
        "title": title,
        "url": url,
        "category": infer_category(url),
        "description": description,
        "headings": parser.headings[:25],
        "keywords": " ".join(unique_tokens),
    }
    return record, parser.links


def collect_local_pages(repo_root: Path) -> tuple[dict[str, dict[str, Any]], list[str]]:
    """Index local HTML files in the repository."""
    records: dict[str, dict[str, Any]] = {}
    discovered_links: list[str] = []

    for html_path in sorted(repo_root.rglob("*.html")):
        rel = html_path.relative_to(repo_root).as_posix()
        if rel.startswith(".") or rel.startswith("assets/"):
            continue
        url = normalize_url(f"{BASE_URL}/{rel}")
        html = html_path.read_text(encoding="utf-8", errors="ignore")
        record, links = extract_record(html, url)
        if record:
            records[url] = record
        discovered_links.extend(links)

    return records, discovered_links


def fetch_html(url: str, timeout: int = 12) -> str | None:
    """Fetch HTML content from a remote URL if it serves text/html."""
    req = Request(
        url,
        headers={
            "User-Agent": "MrZisidis-SearchIndexer/1.0 (+https://mrzisidis.github.io/)"
        },
    )
    try:
        with urlopen(req, timeout=timeout) as resp:
            content_type = resp.headers.get("Content-Type", "")
            if "text/html" not in content_type.lower():
                return None
            return resp.read().decode("utf-8", errors="ignore")
    except (URLError, TimeoutError, ValueError) as exc:
        print(f"[warn] Could not fetch {url}: {exc}", file=sys.stderr)
        return None


def crawl_remote_pages(
    records: dict[str, dict[str, Any]],
    seeds: list[str],
    max_depth: int = 2,
    max_pages: int = 100,
) -> None:
    """Breadth-first crawl of same-origin remote pages not already indexed locally."""
    visited: set[str] = set(records.keys())
    queue: deque[tuple[str, int]] = deque()

    for seed in seeds:
        norm = normalize_url(seed)
        if norm not in visited:
            queue.append((norm, 0))

    fetched_count = 0
    while queue and fetched_count < max_pages:
        url, depth = queue.popleft()
        if url in visited:
            continue
        visited.add(url)

        # Skip non-HTML asset extensions
        path_lower = urlparse(url).path.lower()
        if any(
            path_lower.endswith(ext)
            for ext in (".pdf", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".css", ".js", ".json", ".zip", ".py")
        ):
            continue

        html = fetch_html(url)
        if not html:
            continue
        fetched_count += 1

        record, links = extract_record(html, url)
        if record:
            records[url] = record

        if depth < max_depth:
            for link in links:
                if link not in visited:
                    queue.append((link, depth + 1))


def main() -> int:
    parser = argparse.ArgumentParser(description="Build search-index.json for mrzisidis.github.io")
    parser.add_argument(
        "--local-only",
        action="store_true",
        help="Only index local HTML files without fetching remote sub-sites.",
    )
    parser.add_argument(
        "--output",
        default="search-index.json",
        help="Output JSON file path relative to repo root (default: search-index.json).",
    )
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    records, discovered_links = collect_local_pages(repo_root)

    if not args.local_only:
        seeds = list(dict.fromkeys(REMOTE_SEEDS + discovered_links))
        crawl_remote_pages(records, seeds)

    sorted_items = sorted(
        records.values(),
        key=lambda item: (item["category"], item["title"].lower()),
    )

    output_path = repo_root / args.output
    output_path.write_text(
        json.dumps(sorted_items, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Wrote {len(sorted_items)} entries to {output_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
