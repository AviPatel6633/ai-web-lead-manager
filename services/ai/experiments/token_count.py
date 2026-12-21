"""Step 3.2: real token counts vs the chars / 4 estimate (G4). Needs a real LLM_API_KEY.

Uses Claude's free count_tokens endpoint, so it costs nothing.

    cd services/ai
    python -m experiments.token_count
"""

import asyncio

import anthropic

from app.config import settings
from app.history import estimate_tokens

SAMPLES = {
    "English": "Hi, I sell handmade candles and need an online shop with card and UPI payments.",
    "Hindi": "नमस्ते, मुझे अपनी बेकरी के लिए एक वेबसाइट चाहिए। बजट लगभग दो लाख रुपये है।",
    "Gujarati": "નમસ્તે, મને મારી દુકાન માટે વેબસાઇટ જોઈએ છે.",
    "Numbers": "Call me on 98765 43210 or 91234 56789; budget 250000, deadline 2027-03-31.",
    "Code": "def fit_history(summary: str, messages: list[ChatMessage], budget: int) -> FittedHistory:",
}


async def count(client: anthropic.AsyncAnthropic, model: str, text: str) -> int:
    empty = await client.messages.count_tokens(model=model, messages=[{"role": "user", "content": "."}])
    full = await client.messages.count_tokens(model=model, messages=[{"role": "user", "content": text}])
    return full.input_tokens - empty.input_tokens + 1


async def main() -> None:
    if not settings.llm_api_key:
        raise SystemExit("Set LLM_API_KEY in services/ai/.env first.")
    client = anthropic.AsyncAnthropic(api_key=settings.llm_api_key)
    print("| sample | chars | real tokens | chars/4 estimate | estimate off by |\n|---|---|---|---|---|")
    for name, text in SAMPLES.items():
        real = await count(client, settings.llm_model, text)
        est = estimate_tokens(text)
        print(f"| {name} | {len(text)} | {real} | {est} | {round((est - real) / real * 100)}% |")


if __name__ == "__main__":
    asyncio.run(main())
