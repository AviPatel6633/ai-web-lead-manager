import logging
from typing import Annotated

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse

from app.llm import LLMClient, LLMError, LLMNotConfiguredError, LLMTimeoutError, get_llm_client
from app.prompts import SYSTEM_PROMPT
from app.schemas import ChatRequest, ChatResponse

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
    request: ChatRequest,
    llm: Annotated[LLMClient, Depends(get_llm_client)],
) -> ChatResponse:
    result = await llm.generate(SYSTEM_PROMPT, request.messages, task="chat")
    return ChatResponse(reply=result.text, usage=[result.usage])
