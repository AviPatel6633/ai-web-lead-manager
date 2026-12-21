"""Step 10.1: how much does prompt caching save on a real chat?

Plays one scripted 8-turn chat (a business profile, document excerpts on the
turns that ask about the business) and prints, turn by turn, the uncached
input, the cache writes and reads, and the cost, with caching on and off.

Two modes:

    cd services/ai
    python -m experiments.caching             # estimate: no key, no cost
    python -m experiments.caching --live      # real Claude calls (needs LLM_API_KEY), twice 8 calls

The estimate counts tokens as characters / 4 and follows Claude's caching
rules: a breakpoint is cached only when the prompt up to it has at least
--min-tokens tokens (check the current minimum for your model in Claude's
prompt caching docs), a write costs 1.25x input, a read 0.1x.
"""

import argparse
import asyncio
import hashlib

from app.config import settings
from app.llm import ClaudeClient, build_client, estimate_cost, model_for_task
from app.main import prepare_chat
from app.providers.fake import FakeClient
from app.schemas import BusinessProfile, ChatMessage, ChatRequest, KnowledgeChunk

PRODUCTS = "\n".join(
    f"- {name}: Rs {price:,} ({detail})"
    for name, price, detail in [
        ("Starter website", 25_000, "5 pages, mobile friendly, contact form, 2 rounds of changes"),
        ("Business website", 60_000, "up to 15 pages, blog, SEO setup, Google Business profile"),
        ("Online shop", 120_000, "up to 200 products, payments, delivery rules, order emails"),
        ("Shop add-on: extra 500 products", 20_000, "bulk upload from a spreadsheet"),
        ("Booking system", 45_000, "appointments, reminders by SMS and email, staff calendars"),
        ("Yearly care plan", 18_000, "hosting, backups, security updates, 4 hours of changes a year"),
        ("Logo and brand kit", 15_000, "logo, colours, fonts, social media templates"),
        ("Copywriting", 2_500, "per page, written after a 30-minute call"),
        ("Photography", 12_000, "half a day on site, 40 edited photos"),
        ("Rush delivery", 15_000, "launch in 2 weeks instead of 4 to 6"),
    ]
)
BUSINESS = BusinessProfile(
    name="Web and AI Works",
    assistant_name="Mira",
    about=(
        "A small studio in Ahmedabad that builds websites, online shops and booking systems for "
        "small businesses across Gujarat: clinics, bakeries, coaching classes, boutiques and "
        "manufacturers. Every project has one contact person from start to launch. Websites are "
        "built on our own stack, are fast on phones, and come with a training call so the owner "
        "can edit text and photos without help. We also look after websites after launch."
    ),
    tone="Warm and plain. Short sentences. Use the visitor's language (English, Hindi or Gujarati).",
    questions=["Do they already have a domain?", "Who will write the text?", "Do they sell online today?"],
    products=PRODUCTS,
    avoid="Never promise a launch date before the team has seen the content. Never discuss competitors.",
)
DOC = (
    "Payment terms: 40% to start, 40% when the design is approved, 20% at launch. We accept UPI, "
    "bank transfer and cards. Prices exclude 18% GST. Changes beyond the included rounds are billed "
    "at Rs 1,200 an hour. Domains are registered in the client's name. Hosting on the care plan is in "
    "Mumbai. Support hours are 10 am to 7 pm, Monday to Saturday. Refunds: the first payment is "
    "refundable within 7 days if no design work has started. "
)
CHUNKS = [
    KnowledgeChunk(id=str(n), title="Terms", heading=heading, content=DOC * 3)
    for n, heading in enumerate(["Payments", "Hosting", "Support"], start=1)
]
# (visitor message, does apps/api find excerpts for it)
SCRIPT = [
    ("Hi, I run a bakery in Ahmedabad and want a website where people can order cakes.", True),
    ("Mostly birthday cakes, maybe 40 designs. Can people pay online?", True),
    ("Budget is around 1 lakh. Is GST extra?", True),
    ("I want it before Diwali, so in about 5 weeks.", False),
    ("Who writes the text? I'm not good at that.", True),
    ("Okay. Do you host it too?", True),
    ("I'm Priya, priya@cakes.example.", False),
    ("Thanks! What happens next?", False),
]


def tok(text: str) -> int:
    return max(1, len(text) // 4)


def flatten(request: dict) -> list[tuple[str, bool]]:
    """The request as (text, is_breakpoint) blocks, in the order Claude reads them."""
    blocks: list[tuple[str, bool]] = []
    system = request["system"]
    for b in [{"text": system}] if isinstance(system, str) else system:
        blocks.append((b["text"], "cache_control" in b))
    for m in request["messages"]:
        content = m["content"]
        for b in [{"text": content}] if isinstance(content, str) else content:
            blocks.append((m["role"] + ":" + b.get("text", ""), "cache_control" in b))
    return blocks


def simulate(request: dict, cache: set[str], min_tokens: int) -> dict[str, int]:
    """Input tokens split into uncached / cache write / cache read for one call."""
    blocks = flatten(request)
    digest = hashlib.sha256()
    prefixes, total = [], 0
    for text, _ in blocks:
        digest.update(text.encode())
        total += tok(text)
        prefixes.append((digest.hexdigest(), total))
    read = max((n for h, n in prefixes if h in cache), default=0)
    breakpoints = [prefixes[i] for i, (_, bp) in enumerate(blocks) if bp]
    cached_upto = read
    for h, n in breakpoints:
        if n >= min_tokens:
            cache.add(h)
            cached_upto = max(cached_upto, n)
    write = cached_upto - read
    return {"input_tokens": total - read - write, "cache_write_tokens": write, "cache_read_tokens": read}


def chat_request(history: list[ChatMessage], with_docs: bool) -> ChatRequest:
    return ChatRequest(business=BUSINESS, context=CHUNKS if with_docs else [], messages=history)


async def estimate(min_tokens: int) -> None:
    model = model_for_task("chat", "anthropic")
    claude = ClaudeClient(api_key="unused", max_tokens=300, timeout=5, max_attempts=1)
    fake = FakeClient()
    rows = {True: [], False: []}
    for cache_on in (True, False):
        settings.prompt_cache = cache_on
        cache: set[str] = set()
        history: list[ChatMessage] = []
        for visitor, with_docs in SCRIPT:
            history.append(ChatMessage(role="user", content=visitor))
            prepared = await prepare_chat(chat_request(history, with_docs), fake)
            request = claude._request(prepared.system, prepared.messages, model, None, task="chat")
            usage = simulate(request, cache, min_tokens)
            reply = "Thanks! " + "That works well for a bakery. " * 4 + "What is your budget range?"
            usage["cost"] = estimate_cost(model, usage["input_tokens"], tok(reply), usage["cache_write_tokens"], usage["cache_read_tokens"]) or 0.0
            rows[cache_on].append(usage)
            history.append(ChatMessage(role="assistant", content=reply))
    settings.prompt_cache = True
    report(rows, f"Estimate for {model}, minimum cacheable prompt {min_tokens} tokens")


async def live() -> None:
    llm = build_client("anthropic")
    rows = {True: [], False: []}
    for cache_on in (True, False):
        settings.prompt_cache = cache_on
        history: list[ChatMessage] = []
        for visitor, with_docs in SCRIPT:
            history.append(ChatMessage(role="user", content=visitor))
            prepared = await prepare_chat(chat_request(history, with_docs), llm)
            result = await llm.generate(prepared.system, prepared.messages, task="chat")
            u = result.usage
            rows[cache_on].append(
                {"input_tokens": u.input_tokens, "cache_write_tokens": u.cache_write_tokens,
                 "cache_read_tokens": u.cache_read_tokens, "cost": u.cost_usd}
            )
            history.append(ChatMessage(role="assistant", content=result.text))
    settings.prompt_cache = True
    report(rows, f"Live run on {model_for_task('chat', 'anthropic')}")


def report(rows: dict[bool, list[dict]], title: str) -> None:
    print(f"## {title}\n")
    print("| Turn | Uncached input | Cache write | Cache read | Cost (cache on) | Cost (cache off) |")
    print("|---:|---:|---:|---:|---:|---:|")
    for n, (on, off) in enumerate(zip(rows[True], rows[False]), start=1):
        print(
            f"| {n} | {on['input_tokens']:,} | {on['cache_write_tokens']:,} | {on['cache_read_tokens']:,} "
            f"| ${on['cost']:.6f} | ${off['cost']:.6f} |"
        )
    total_on = sum(r["cost"] for r in rows[True])
    total_off = sum(r["cost"] for r in rows[False])
    drop = (1 - total_on / total_off) * 100 if total_off else 0.0
    print(f"\nWhole chat: ${total_on:.6f} with caching, ${total_off:.6f} without: {drop:.0f}% less.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--live", action="store_true", help="real Claude calls (costs a few cents)")
    parser.add_argument("--min-tokens", type=int, default=2048, help="the model's minimum cacheable prompt length")
    args = parser.parse_args()
    asyncio.run(live() if args.live else estimate(args.min_tokens))


if __name__ == "__main__":
    main()
