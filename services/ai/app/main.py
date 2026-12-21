import json
import logging
from dataclasses import asdict, dataclass
from typing import Annotated

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse

from app.config import settings
from app.history import fit_history
from app.llm import (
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
from app.leads import build_lead
from app.prompts import PROMPT_VERSIONS
from app.schemas import (
    ChatRequest,
    ChatResponse,
    ExtractRequest,
    ExtractResponse,
    LLMUsage,
    SummaryUpdate,
)
from app.summary import summarize, system_prompt_with_summary

# Uvicorn only sets up its own loggers; this gives our app.* loggers output too.
logging.basicConfig(level=logging.INFO, format="%(levelname)s:     %(name)s: %(message)s")
logger = logging.getLogger(__name__)

app = FastAPI(title="AI Web Lead Manager - AI service")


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


async def prepare_chat(request: ChatRequest, llm: LLMClient) -> PreparedChat:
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

    return PreparedChat(system_prompt_with_summary(summary), fitted.kept, usage, summary_update)


@app.post("/chat")
async def chat(
    request: ChatRequest,
    llm: Annotated[LLMClient, Depends(get_llm_client)],
) -> ChatResponse:
    prepared = await prepare_chat(request, llm)
    reply = await llm.generate(prepared.system, prepared.messages, task="chat")
    prepared.usage.append(chat_usage(reply.usage))
    return ChatResponse(reply=reply.text, usage=prepared.usage, summary=prepared.summary_update)


def chat_usage(usage: LLMUsage) -> LLMUsage:
    return usage.model_copy(update={"prompt_version": PROMPT_VERSIONS["chat"]})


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
        try:
            async for event in stream_or_generate(llm, prepared.system, prepared.messages, "chat"):
                if isinstance(event, StreamStart):
                    yield sse("start", asdict(event))
                elif isinstance(event, TextDelta):
                    yield sse("delta", {"text": event.text})
                elif isinstance(event, LLMResult):
                    prepared.usage.append(chat_usage(event.usage))
                    done = ChatResponse(
                        reply=event.text, usage=prepared.usage, summary=prepared.summary_update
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
