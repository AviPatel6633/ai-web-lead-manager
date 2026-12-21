"""Visitor attachments (step 6.11): an image or PDF of their requirements.

The API saves the file, then asks this service to read it. What comes back is
saved as a visitor message, so the lead extraction (Phase 4) sees it like
anything the visitor typed, and its fields go into the lead.

- A PDF with real text is read with pypdf: free, exact and fast.
- An image, or a scanned PDF (almost no text), goes to the model, which reads
  it (Claude takes images and PDFs as content blocks).
Either way, sentences that talk to the bot are cut out (6.7), because a file
is a classic place to hide instructions.
"""

import base64
import binascii

from app.knowledge.parsing import parse_pdf
from app.llm import LLMClient
from app.prompts import ATTACHMENT_PROMPT, PROMPT_VERSIONS
from app.safety.injection import clean_excerpt
from app.schemas import AttachmentRequest, AttachmentResponse, ChatMessage, FileBlock, SafetyFlag

MAX_BYTES = 5 * 1024 * 1024
# Saved as a visitor message, so keep it to a size the chat history can carry.
MAX_TEXT = 3_000
# A PDF with less text than this is probably scanned: let the model look at it.
MIN_PDF_TEXT = 200


class AttachmentError(ValueError):
    pass


def decode(data: str) -> bytes:
    try:
        raw = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AttachmentError("data is not valid base64") from exc
    if not raw or len(raw) > MAX_BYTES:
        raise AttachmentError("the file must be between 1 byte and 5 MB")
    return raw


def pdf_text(raw: bytes, filename: str) -> str:
    try:
        doc = parse_pdf(filename, raw)
    except Exception:  # a broken or encrypted PDF: let the model try
        return ""
    return "\n\n".join(s.text for s in doc.sections)


def trim(text: str) -> str:
    text = text.strip()
    return text if len(text) <= MAX_TEXT else text[:MAX_TEXT].rsplit(" ", 1)[0] + " [...]"


async def read_attachment(llm: LLMClient, req: AttachmentRequest) -> AttachmentResponse:
    raw = decode(req.data)
    usage = []
    text, method = "", "text"
    if req.media_type == "application/pdf":
        text = pdf_text(raw, req.filename)
    if len(text.strip()) < MIN_PDF_TEXT:
        method = "model"
        message = ChatMessage(
            role="user",
            content=f"The file is called {req.filename!r}. What does the visitor need?",
            files=[FileBlock(media_type=req.media_type, data=req.data)],
        )
        result = await llm.generate(ATTACHMENT_PROMPT, [message], task="attachment", max_tokens=600)
        usage.append(result.usage.model_copy(update={"prompt_version": PROMPT_VERSIONS["attachment"]}))
        text = result.text
    cleaned, removed = clean_excerpt(text)
    safety = [SafetyFlag(kind="indirect_injection", detail={"file": req.filename, "phrases": removed[:3]})] if removed else []
    return AttachmentResponse(text=trim(cleaned), method=method, usage=usage, safety=safety)
