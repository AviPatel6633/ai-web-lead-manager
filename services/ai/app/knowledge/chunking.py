"""Splitting documents into chunks for retrieval (step 5.3). Three strategies,
compared by the retrieval evals (5.10):

- fixed: every N characters with overlap. Simple; cuts sentences in half.
- recursive: split on paragraphs, then sentences, then words, until pieces fit.
- heading (default): one section per heading, split recursively if too long,
  with the heading kept on every piece, so a chunk says what it is about.
"""

import math
import re
from dataclasses import dataclass

from app.knowledge.parsing import ParsedDocument

STRATEGIES = ("fixed", "recursive", "heading")


@dataclass
class Chunk:
    ord: int
    heading: str | None
    content: str

    @property
    def tokens(self) -> int:
        return math.ceil(len(self.content) / 4)


def fixed(text: str, size: int = 800, overlap: int = 100) -> list[str]:
    text = text.strip()
    if not text:
        return []
    step = max(size - overlap, 1)
    return [text[i:i + size] for i in range(0, max(len(text) - overlap, 1), step)]


SEPARATORS = ["\n\n", "\n", r"(?<=[.!?])\s+", " "]


def recursive(text: str, size: int = 800, level: int = 0) -> list[str]:
    text = text.strip()
    if not text:
        return []
    if len(text) <= size or level >= len(SEPARATORS):
        return [text[i:i + size] for i in range(0, len(text), size)] if len(text) > size else [text]
    parts = [p for p in re.split(SEPARATORS[level], text) if p.strip()]
    pieces: list[str] = []
    current = ""
    joiner = " " if level >= 2 else SEPARATORS[level]
    for part in parts:
        candidate = f"{current}{joiner}{part}" if current else part
        if len(candidate) <= size:
            current = candidate
            continue
        if current:
            pieces.append(current)
        if len(part) > size:
            pieces.extend(recursive(part, size, level + 1))
            current = ""
        else:
            current = part
    if current:
        pieces.append(current)
    return [p.strip() for p in pieces if p.strip()]


def chunk(doc: ParsedDocument, strategy: str = "heading", size: int = 800) -> list[Chunk]:
    if strategy not in STRATEGIES:
        raise ValueError(f"unknown chunking strategy {strategy!r}")
    out: list[Chunk] = []
    if strategy == "fixed":
        for piece in fixed(doc.text, size):
            out.append(Chunk(len(out), None, piece))
    elif strategy == "recursive":
        for piece in recursive(doc.text, size):
            out.append(Chunk(len(out), None, piece))
    else:
        for section in doc.sections:
            room = size - (len(section.heading) + 2 if section.heading else 0)
            for piece in recursive(section.text, max(room, 200)):
                content = f"{section.heading}\n{piece}" if section.heading else piece
                out.append(Chunk(len(out), section.heading, content))
    return out
