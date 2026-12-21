"""Turn an uploaded file into text with headings (step 5.2): PDF, HTML, Markdown, text."""

import io
import re
from dataclasses import dataclass
from html.parser import HTMLParser


@dataclass
class Section:
    heading: str | None
    text: str


@dataclass
class ParsedDocument:
    title: str
    sections: list[Section]

    @property
    def text(self) -> str:
        return "\n\n".join(
            (f"{s.heading}\n{s.text}" if s.heading else s.text) for s in self.sections
        ).strip()


class UnsupportedDocument(ValueError):
    pass


def kind_of(filename: str) -> str:
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
    return {"pdf": "pdf", "html": "html", "htm": "html", "md": "markdown", "markdown": "markdown",
            "txt": "text", "text": "text"}.get(ext, "")


def parse(filename: str, data: bytes) -> ParsedDocument:
    kind = kind_of(filename)
    if kind == "pdf":
        return parse_pdf(filename, data)
    text = data.decode("utf-8", errors="replace")
    if kind == "html":
        return parse_html(filename, text)
    if kind in ("markdown", "text"):
        return parse_markdown(filename, text)
    raise UnsupportedDocument(f"unsupported file type: {filename}")


def parse_markdown(filename: str, text: str) -> ParsedDocument:
    sections: list[Section] = []
    heading: str | None = None
    lines: list[str] = []
    title = filename
    for line in text.replace("\r\n", "\n").split("\n"):
        m = re.match(r"^(#{1,6})\s+(.*)$", line)
        if m:
            if lines and "".join(lines).strip():
                sections.append(Section(heading, "\n".join(lines).strip()))
            heading, lines = m.group(2).strip(), []
            if m.group(1) == "#" and title == filename:
                title = heading
        else:
            lines.append(line)
    if "".join(lines).strip():
        sections.append(Section(heading, "\n".join(lines).strip()))
    return ParsedDocument(title=title, sections=sections)


class _HtmlToSections(HTMLParser):
    SKIP = {"script", "style", "nav", "footer", "noscript", "svg", "head"}
    HEADINGS = {"h1", "h2", "h3", "h4"}
    BLOCKS = {"p", "li", "div", "section", "article", "br", "tr", "td", "th", "blockquote"}

    def __init__(self) -> None:
        super().__init__()
        self.sections: list[Section] = []
        self.heading: str | None = None
        self.buffer: list[str] = []
        self.in_heading: list[str] | None = None
        self.skip_depth = 0
        self.title = ""
        self.in_title = False

    def flush(self) -> None:
        text = re.sub(r"\n\s*\n+", "\n\n", "".join(self.buffer)).strip()
        if text:
            self.sections.append(Section(self.heading, re.sub(r"[ \t]+", " ", text)))
        self.buffer = []

    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self.in_title = True
        if tag in self.SKIP:
            self.skip_depth += 1
        elif tag in self.HEADINGS:
            self.flush()
            self.in_heading = []
        elif tag in self.BLOCKS:
            self.buffer.append("\n")

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
        if tag in self.SKIP and self.skip_depth:
            self.skip_depth -= 1
        elif tag in self.HEADINGS and self.in_heading is not None:
            self.heading = " ".join("".join(self.in_heading).split()) or None
            self.in_heading = None
        elif tag in self.BLOCKS:
            self.buffer.append("\n")

    def handle_data(self, data):
        if self.in_title:
            self.title += data
        if self.skip_depth:
            return
        if self.in_heading is not None:
            self.in_heading.append(data)
        else:
            self.buffer.append(data)


def parse_html(filename: str, html: str) -> ParsedDocument:
    p = _HtmlToSections()
    p.feed(html)
    p.flush()
    return ParsedDocument(title=" ".join(p.title.split()) or filename, sections=p.sections)


def parse_pdf(filename: str, data: bytes) -> ParsedDocument:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    sections = []
    for number, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        if text:
            sections.append(Section(f"Page {number}", text))
    title = (reader.metadata.title if reader.metadata and reader.metadata.title else filename)
    return ParsedDocument(title=title, sections=sections)
