# When to prompt, use the documents (RAG) or fine-tune

- **Step:** 10.8 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **For:** anyone adding an AI feature to this project, or deciding how to make one better.

## The short rule

1. **Start with a prompt.** Clear instructions, a few examples, structured output (a forced tool) when code reads the answer. It needs no data and changes in minutes.
2. **Add the documents (RAG) when the answer depends on facts** the model doesn't know or that change: prices, policies, hours, a business's own pages. Never fine-tune facts in: they go stale, and the model can't cite them.
3. **Fine-tune (or distill) only when a prompt already works** and one of these is true:
   - the same narrow task runs very often, so a small model's lower cost and latency add up;
   - the output must follow a style or format that a prompt can't hold reliably;
   - the data can't leave your servers, so a small open model must run locally.

A fine-tuned model needs labeled data, an eval set to prove it is as good, and retraining when the task changes. Count that work before choosing it.

## How each feature in this project is built, and why

| Feature | Approach | Why not the others |
|---|---|---|
| Chat replies | prompt (rules + business profile) + RAG excerpts + prompt caching | Every business is different and its facts change weekly: RAG is the only way to keep them current and cited. Fine-tuning a model per business would cost more than it saves |
| Lead extraction | prompt + forced tool + quote check (4.2, 4.3) | The prompt reaches the eval thresholds; the quote check catches invented values. A fine-tune would add work without a quality gap to close |
| Lead brief and summary | prompt | Free-form writing; quality is judged by an LLM judge (4.9) |
| Guardrails | patterns first, an LLM check only when needed (6.x) | Patterns are free and instant; the LLM check catches what they miss |
| Search | embeddings + keywords + rerank (5.6 to 5.8) | Hybrid search finds both meaning and exact words (product codes, names). Embedding models compared in 10.7 |
| Repeated first questions | the FAQ answer cache (10.2) | The cheapest model call is the one you don't make |
| Intent of a first message | prompt today; a distilled small model when volume is high (10.5, 10.6) | See below |
| Team assistant | an agent loop with tools (9.x) | The work needs several look-ups and a draft; a single prompt can't fetch data |

## The intent classifier as a worked example

`python -m evals.run_intent` compares, on 50 test messages:

| Approach | What it needs | Cost per message | Speed | Accuracy on this set |
|---|---|---|---|---|
| LLM prompt | a prompt, no data | an LLM call | hundreds of ms | run with a key to fill in (expected high) |
| Naive Bayes on 75 labeled messages | labeled data | nothing | under 1 ms | 48% (too little data for a bag-of-words model) |
| Naive Bayes on LLM labels (distilled, 10.6) | unlabeled real messages + the LLM once | nothing after training | under 1 ms | grows with the number of real messages labeled |
| LoRA fine-tuned small transformer (Colab notebook) | labeled data, a GPU for minutes | nothing per call on your server, but a server to host it | tens of ms on CPU | run the notebook to fill in |

What this shows:

- **The prompt is the right first step:** no data, and good enough to use at once.
- **A tiny model on 75 examples is not enough.** Pretrained transformers (LoRA) or many more examples are needed. Distillation gets the examples cheaply: the LLM labels thousands of real first messages once, and the small model learns from them.
- **Switch when the numbers say so:** when the distilled or LoRA model's macro F1 is within a couple of points of the prompt's on the test set, and the LLM calls for this task cost more per month than hosting the small model.

## Serving open models

`LLM_PROVIDERS` can include `ollama` (3.8), so an open model on your own machine can answer any task, or be the fallback when the hosted provider fails. Use it when data must stay local, for development without a key, or for small tasks such as intent. Keep the hosted model for the chat reply until the evals show an open model meets the thresholds (`python -m evals.run_extraction`, `run_retrieval --faithfulness`, `run_injection`).

## Checklist before fine-tuning anything here

- [ ] The prompt version is measured on the eval set, with its cost and p95.
- [ ] There are at least a few hundred labeled examples (human or distilled) that are not in the test set.
- [ ] The fine-tuned model beats or matches the prompt on the same test set.
- [ ] Someone owns retraining when the intents, products or language mix change.
- [ ] The hosting cost and latency of the small model are known.
