import logging
from typing import Annotated

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse

from app.config import settings
from app.history import fit_history
from app.llm import LLMClient, LLMError, LLMNotConfiguredError, LLMTimeoutError, get_llm_client
from app.leads import extract_lead
from app.prompts import build_system_prompt
from app.schemas import ChatRequestWithClient, ChatResponse, ExtractRequest, ExtractResponse, LLMUsage, SummaryUpdate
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


@app.post("/chat")
async def chat(
    request: ChatRequestWithClient,
    llm: Annotated[LLMClient, Depends(get_llm_client)],
) -> ChatResponse:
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
            usage.append(result.usage)
            summary = result.text
            summary_update = SummaryUpdate(text=result.text, covers=len(fitted.dropped))

    system = system_prompt_with_summary(summary, build_system_prompt(request.client))
    reply = await llm.generate(system, fitted.kept, task="chat")
    usage.append(reply.usage)
    return ChatResponse(reply=reply.text, usage=usage, summary=summary_update)


@app.post("/extract")
async def extract(
    request: ExtractRequest,
    llm: Annotated[LLMClient, Depends(get_llm_client)],
) -> ExtractResponse:
    """Turn a conversation into a structured, scored lead (Phase 4 core)."""
    lead, usage = await extract_lead(llm, request.client, request.summary, request.messages)
    return ExtractResponse(lead=lead, usage=usage)
