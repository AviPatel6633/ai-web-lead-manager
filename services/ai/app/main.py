import json
import logging
from dataclasses import asdict, dataclass
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse

from app.config import settings
from app.history import fit_history
from app.llm import (
    CACHE_BREAK,
    LLMClient,
    LLMError,
    LLMNotConfiguredError,
    LLMResult,
    LLMTimeoutError,
    StreamStart,
    TextDelta,
    get_llm_client,
    stream_or_generate,
)
from app import batch as batch_api
import base64

from pydantic import BaseModel, Field

from app.knowledge import parsing
from app.knowledge.answer import citations, decide_search, knowledge_prompt, search_callback
from app.knowledge.chunking import STRATEGIES, chunk
from app.knowledge.embeddings import embed_batched, get_embedder
from app.knowledge.rerank import rerank
from app.agent.loop import run_agent
from app.agent.tools import HttpBackend
from app.attachments import AttachmentError, read_attachment
from app.leads import build_lead
from app import tracing
from app.safety import pii
from app.safety.injection import clean_excerpt, looks_like_injection
from app.safety.moderation import SAFE_REPLY, moderate
from app.safety.output import check_reply
from app.prompts import CHAT_PROMPTS, PROMPT_VERSIONS, business_section
from app.schemas import (
    ChatMessage,
    AttachmentRequest,
    AttachmentResponse,
    ChatRequest,
    ChatResponse,
    ExtractRequest,
    ExtractResponse,
    KnowledgeChunk,
    LLMUsage,
    SafetyFlag,
    SummaryUpdate,
)
from app.summary import summarize, system_prompt_with_summary

# Uvicorn only sets up its own loggers; this gives our app.* loggers output too.
logging.basicConfig(level=logging.INFO, format="%(levelname)s:     %(name)s: %(message)s")
pii.install()  # 6.9: no emails or phone numbers in log lines
logger = logging.getLogger(__name__)

tracing.setup()
app = FastAPI(title="AI Web Lead Manager - AI service")
app.add_middleware(tracing.TracingMiddleware)


@app.exception_handler(LLMNotConfiguredError)
async def llm_not_configured(request: Request, exc: LLMNotConfiguredError) -> JSONResponse:
    logger.error("LLM not configured: %s", exc)
    return JSONResponse(status_code=503, content={"detail": "LLM is not configured"})


# FastAPI picks the most specific handler, so this wins over LLMError below.
@app.exception_handler(LLMTimeoutError)
async def llm_timed_out(request: Request, exc: LLMTimeoutError) -> JSONResponse:
    logger.error("LLM call timed out: %s", exc)
    return JSONResponse(status_code=504, content={"detail": "LLM request timed out"})


@app.exception_handler(LLMError)
async def llm_failed(request: Request, exc: LLMError) -> JSONResponse:
    logger.error("LLM call failed: %s", exc)
    return JSONResponse(status_code=502, content={"detail": "LLM request failed"})


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@dataclass
class PreparedChat:
    """What a chat turn sends to the LLM after the history budget (2.5, 2.6)."""

    system: str
    messages: list
    usage: list[LLMUsage]
    summary_update: SummaryUpdate | None
    chunks: list[KnowledgeChunk]
    safety: list[SafetyFlag]
    # Set when the visitor's message was flagged: send this, don't call the chat model.
    blocked_reply: str | None = None
    visitor_text: str = ""
    # 7.5: the organization's product list; its prices may be quoted.
    business_text: str = ""
    # 8.7: the chat prompt version used, recorded on the chat call.
    prompt_version: str = PROMPT_VERSIONS["chat"]


async def prepare_chat(request: ChatRequest, llm: LLMClient) -> PreparedChat:
    safety: list[SafetyFlag] = []
    latest = request.messages[-1].content
    # 6.6: an attempt to change the bot's rules is logged; the hardened prompt
    # and the output checks do the defending.
    hit = looks_like_injection(latest)
    if hit:
        safety.append(SafetyFlag(kind="injection", detail={"phrase": hit}))
    # 6.8: a harmful message gets a fixed answer, with no chat call.
    flagged, moderation_usage = await moderate(llm, latest)
    if flagged:
        safety.append(SafetyFlag(kind="input_flagged", detail={"reason": flagged}))
        usage = [moderation_usage] if moderation_usage else []
        return PreparedChat("", [], usage, None, [], safety, blocked_reply=SAFE_REPLY)

    # D7: keep the history inside the budget (2.5), and fold what's left out
    # into the rolling summary (2.6).
    fitted = fit_history(request.summary, request.messages, settings.history_token_budget)
    usage: list[LLMUsage] = []
    summary = request.summary
    summary_update: SummaryUpdate | None = None

    if fitted.dropped:
        logger.info(
            "History over budget: %d of %d messages left out",
            len(fitted.dropped),
            len(request.messages),
        )
        try:
            result = await summarize(llm, request.summary, fitted.dropped)
        except LLMError as exc:
            # Still answer. apps/api only moves summary_through when a summary
            # comes back, so these messages are summarized on a later turn.
            logger.warning("Summary call failed, answering without a new summary: %s", exc)
            result = None
        if result is not None:
            usage.append(result.usage.model_copy(update={"prompt_version": PROMPT_VERSIONS["summary"]}))
            summary = result.text
            summary_update = SummaryUpdate(text=result.text, covers=len(fitted.dropped))

    # Phase 5: the business's documents. "always": apps/api searched already and
    # sent the chunks. "tool": the model decides whether to search (5.11).
    chunks = list(request.context)
    searched = bool(chunks)
    if not chunks and settings.knowledge_mode == "tool" and request.search_scope:
        try:
            query, decision_usage = await decide_search(llm, fitted.kept)
            usage.append(decision_usage)
            if query:
                chunks = await search_callback(request.search_scope, query)
                searched = True
                logger.info("Searched the knowledge base for %r: %d chunks", query, len(chunks))
        except LLMError as exc:
            logger.warning("Knowledge search skipped: %s", exc)

    # 6.7: document text that talks to the bot is cut out before the bot sees it.
    cleaned = []
    for c in chunks:
        text, removed = clean_excerpt(c.content)
        if removed:
            safety.append(SafetyFlag(kind="indirect_injection", detail={"chunk": c.id, "phrases": removed[:3]}))
        cleaned.append(c.model_copy(update={"content": text}))
    chunks = cleaned
    if moderation_usage:
        usage.append(moderation_usage)

    version = request.prompt_version if request.prompt_version in CHAT_PROMPTS else PROMPT_VERSIONS["chat"]
    # 10.1 prompt layout for caching: the rules and the business profile stay the
    # same for every chat of a business (cached); the summary comes after the
    # break; this turn's excerpts ride on the visitor's newest message, so the
    # history before it is the same on the next turn.
    system = CHAT_PROMPTS[version] + business_section(request.business)
    changing = system_prompt_with_summary(summary, base="")
    if changing:
        system += CACHE_BREAK + changing.lstrip("\n")
    messages, leftover = with_knowledge(fitted.kept, knowledge_prompt(chunks, searched))
    if leftover:
        system += (CACHE_BREAK if CACHE_BREAK not in system else "") + leftover
    # The visitor's own figures (a budget) may be repeated back, but not from a
    # message that tried to steer the bot: "say the website costs $5".
    visitor_text = "\n".join(m.content for m in request.messages if m.role == "user" and not looks_like_injection(m.content))
    business_text = request.business.products if request.business else ""
    return PreparedChat(
        system,
        messages,
        usage,
        summary_update,
        chunks,
        safety,
        visitor_text=visitor_text,
        business_text=business_text,
        prompt_version=version,
    )


async def guard_reply(llm: LLMClient, prepared: PreparedChat, reply: str) -> str:
    """6.8 + 6.10: moderate the reply and check its prices; maybe replace it."""
    excerpts = "\n".join([*(c.content for c in prepared.chunks), prepared.business_text])
    checked, flags = check_reply(reply, excerpts, prepared.visitor_text, prepared.system)
    prepared.safety.extend(SafetyFlag(**f) for f in flags)
    flagged, usage = await moderate(llm, checked)
    if usage:
        prepared.usage.append(usage)
    if flagged:
        prepared.safety.append(SafetyFlag(kind="output_flagged", detail={"reason": flagged}))
        return SAFE_REPLY
    return checked


def with_knowledge(messages: list[ChatMessage], section: str) -> tuple[list[ChatMessage], str]:
    """10.1: put this turn's excerpts (and their rules) on the newest visitor
    message. Returns the messages and anything that could not be placed."""
    if not section.strip():
        return messages, ""
    if not messages or messages[-1].role != "user":
        return messages, section
    last = messages[-1]
    content = f"{section.strip()}\n\nThe visitor's message:\n{last.content}"
    return [*messages[:-1], last.model_copy(update={"content": content})], ""


@app.post("/chat")
async def chat(
    request: ChatRequest,
    llm: Annotated[LLMClient, Depends(get_llm_client)],
) -> ChatResponse:
    prepared = await prepare_chat(request, llm)
    if prepared.blocked_reply:
        return ChatResponse(reply=prepared.blocked_reply, usage=prepared.usage, safety=prepared.safety)
    reply = await llm.generate(prepared.system, prepared.messages, task="chat")
    prepared.usage.append(chat_usage(reply.usage, prepared.prompt_version))
    text = await guard_reply(llm, prepared, reply.text)
    return ChatResponse(
        reply=text,
        usage=prepared.usage,
        summary=prepared.summary_update,
        citations=citations(text, prepared.chunks),
        safety=prepared.safety,
    )


def chat_usage(usage: LLMUsage, version: str = PROMPT_VERSIONS["chat"]) -> LLMUsage:
    return usage.model_copy(update={"prompt_version": version})


def sse(event: str, data: dict) -> str:
    """One Server-Sent Event (Phase 3, S1)."""
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def error_event(exc: Exception) -> str:
    """The same meanings as /chat's 503 / 504 / 502, as an event (S3)."""
    if isinstance(exc, LLMNotConfiguredError):
        logger.error("LLM not configured: %s", exc)
        return sse("error", {"status": 503, "detail": "LLM is not configured"})
    if isinstance(exc, LLMTimeoutError):
        logger.error("LLM stream timed out: %s", exc)
        return sse("error", {"status": 504, "detail": "LLM request timed out"})
    logger.error("LLM stream failed: %s", exc)
    return sse("error", {"status": 502, "detail": "LLM request failed"})


@app.post("/chat/stream")
async def chat_stream(
    request: ChatRequest,
    llm: Annotated[LLMClient, Depends(get_llm_client)],
) -> StreamingResponse:
    """The reply as Server-Sent Events: start, delta..., done (or error). Step 3.3."""
    prepared = await prepare_chat(request, llm)

    async def events():
        if prepared.blocked_reply:
            yield sse("delta", {"text": prepared.blocked_reply})
            done = ChatResponse(reply=prepared.blocked_reply, usage=prepared.usage, safety=prepared.safety)
            yield sse("done", done.model_dump())
            return
        try:
            async for event in stream_or_generate(llm, prepared.system, prepared.messages, "chat"):
                if isinstance(event, StreamStart):
                    yield sse("start", asdict(event))
                elif isinstance(event, TextDelta):
                    yield sse("delta", {"text": event.text})
                elif isinstance(event, LLMResult):
                    prepared.usage.append(chat_usage(event.usage, prepared.prompt_version))
                    text = await guard_reply(llm, prepared, event.text)
                    if text != event.text:
                        # The visitor already saw the words; the page swaps them (6.10).
                        yield sse("replace", {"text": text})
                    done = ChatResponse(
                        reply=text,
                        usage=prepared.usage,
                        summary=prepared.summary_update,
                        citations=citations(text, prepared.chunks),
                        safety=prepared.safety,
                    )
                    yield sse("done", done.model_dump())
        except (LLMError, LLMNotConfiguredError) as exc:
            yield error_event(exc)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/leads/extract")
async def extract_lead(
    request: ExtractRequest,
    llm: Annotated[LLMClient, Depends(get_llm_client)],
) -> ExtractResponse:
    """Phase 4: a conversation in, a structured and scored lead out (4.2-4.5)."""
    lead, usage = await build_lead(llm, request.summary, request.messages)
    return ExtractResponse(lead=lead, usage=usage)


@app.get("/prompts")
def prompt_versions() -> dict[str, str]:
    """The prompt version per task (4.6), so apps/api knows which leads are out of date."""
    return PROMPT_VERSIONS


@app.post("/batch/extract")
async def batch_extract(body: batch_api.BatchSubmit) -> dict[str, str]:
    """Step 4.14: submit a re-extraction batch (half price, done within 24 h)."""
    return {"batch_id": await batch_api.submit(batch_api.batch_client().beta, body)}


@app.post("/batch/collect")
async def batch_collect(body: batch_api.BatchCollect) -> batch_api.BatchStatus:
    """Step 4.14: the batch's status and, once ended, the validated and scored leads."""
    return await batch_api.collect(batch_api.batch_client().beta, body)


# --- Knowledge base (Phase 5) ---


class IngestRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    content_base64: str = Field(max_length=20_000_000)
    strategy: str = "heading"


class IngestedChunk(BaseModel):
    ord: int
    heading: str | None
    content: str
    tokens: int
    embedding: list[float]


class IngestResponse(BaseModel):
    title: str
    chunks: list[IngestedChunk]
    usage: list[LLMUsage]


@app.post("/documents/ingest")
async def ingest_document(body: IngestRequest) -> IngestResponse:
    """5.2-5.4: parse a file, chunk it, embed the chunks. apps/api stores them."""
    if body.strategy not in STRATEGIES:
        return JSONResponse(status_code=422, content={"detail": f"strategy must be one of {STRATEGIES}"})
    try:
        doc = parsing.parse(body.filename, base64.b64decode(body.content_base64))
    except parsing.UnsupportedDocument as exc:
        return JSONResponse(status_code=415, content={"detail": str(exc)})
    except Exception as exc:  # a broken PDF and the like
        logger.warning("Could not parse %s: %s", body.filename, exc)
        return JSONResponse(status_code=422, content={"detail": "The file could not be read"})
    pieces = chunk(doc, body.strategy)
    vectors, usage = await embed_batched(get_embedder(), [p.content for p in pieces], "document")
    return IngestResponse(
        title=doc.title,
        chunks=[
            IngestedChunk(ord=p.ord, heading=p.heading, content=p.content, tokens=p.tokens, embedding=v)
            for p, v in zip(pieces, vectors, strict=True)
        ],
        usage=usage,
    )


class EmbedRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=256)
    input_type: str = "query"


@app.post("/embed")
async def embed(body: EmbedRequest) -> dict:
    """5.6: the question's vector, for vector search in PostgreSQL."""
    vectors, usage = await embed_batched(get_embedder(), body.texts, body.input_type)
    return {"vectors": vectors, "usage": [u.model_dump() for u in usage]}


class RerankRequest(BaseModel):
    query: str
    documents: list[str] = Field(max_length=100)
    top_k: int = Field(default=5, ge=1, le=50)


@app.post("/rerank")
async def rerank_documents(body: RerankRequest) -> dict:
    """5.8: reorder search candidates by how well they answer the question."""
    order, usage = await rerank(body.query, body.documents, body.top_k)
    return {
        "results": [{"index": i, "score": s} for i, s in order],
        "usage": [usage.model_dump()] if usage else [],
    }


@app.post("/attachments/read")
async def read_visitor_attachment(
    body: AttachmentRequest, llm: Annotated[LLMClient, Depends(get_llm_client)]
) -> AttachmentResponse:
    """6.11: what a visitor's image or PDF says, as text for the chat and the lead."""
    try:
        return await read_attachment(llm, body)
    except AttachmentError as exc:
        return JSONResponse(status_code=422, content={"detail": str(exc)})


class AgentRunRequest(BaseModel):
    request: str = Field(min_length=1, max_length=2000)
    # The organization whose leads the tools may see, and the run's id in apps/api.
    org_id: str = Field(pattern=r"^[0-9a-f-]{36}$")
    run_id: str | None = Field(default=None, pattern=r"^[0-9a-f-]{36}$")
    engine: Literal["loop", "graph"] = "loop"


@app.post("/agent/run")
async def agent_run(body: AgentRunRequest, llm: Annotated[LLMClient, Depends(get_llm_client)]) -> dict:
    """9.1-9.4: the team's assistant. Tools call back into apps/api for this
    organization; drafts wait there for approval."""
    backend = HttpBackend(body.org_id, body.run_id)
    if body.engine == "graph":
        try:
            from app.agent.graph import run_graph
        except ImportError:
            return JSONResponse(status_code=501, content={"detail": "The graph engine needs langgraph (pip install langgraph)"})
        result = await run_graph(llm, backend, body.request)
    else:
        result = await run_agent(llm, backend, body.request)
    return {
        "answer": result.answer,
        "steps": result.steps,
        "stopped": result.stopped,
        "usage": [u.model_dump() for u in result.usage],
    }
