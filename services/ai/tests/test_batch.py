"""Nightly re-scoring through the Batches API (4.14), against a fake SDK."""

import asyncio
from types import SimpleNamespace

import pytest

from app import batch
from app.batch import BatchCollect, BatchItem, BatchSubmit

ITEM = BatchItem(
    custom_id="conv-1",
    messages=[{"role": "user", "content": "I'm Asha, email asha@candle.co, budget 2 lakh, need a shop."}],
)
GOOD = {
    "name": "Asha", "company": None, "email": "asha@candle.co", "phone": None, "need": "a shop",
    "budget": "2 lakh", "timeline": None, "intent": "high", "confidence": 0.8,
    "quotes": {"name": "I'm Asha", "email": "asha@candle.co", "need": "need a shop", "budget": "budget 2 lakh"},
}


class FakeBatches:
    def __init__(self, status="ended", entries=()):
        self.status = status
        self.entries = entries
        self.created = None

    async def create(self, requests):
        self.created = requests
        return SimpleNamespace(id="batch_123")

    async def retrieve(self, batch_id):
        return SimpleNamespace(processing_status=self.status)

    async def results(self, batch_id):
        async def gen():
            for e in self.entries:
                yield e
        return gen()


def client(fake):
    return SimpleNamespace(messages=SimpleNamespace(batches=fake))


def succeeded(custom_id, tool_input):
    message = SimpleNamespace(
        model="claude-haiku-5-5",
        usage=SimpleNamespace(input_tokens=1000, output_tokens=100),
        content=[SimpleNamespace(type="tool_use", input=tool_input)],
    )
    return SimpleNamespace(custom_id=custom_id, result=SimpleNamespace(type="succeeded", message=message))


def test_submit_sends_one_forced_extraction_per_item():
    fake = FakeBatches()
    assert asyncio.run(batch.submit(client(fake), BatchSubmit(items=[ITEM]))) == "batch_123"
    params = fake.created[0]["params"]
    assert fake.created[0]["custom_id"] == "conv-1"
    assert params["tool_choice"] == {"type": "tool", "name": "save_lead"}


def test_collect_waits_while_the_batch_runs():
    status = asyncio.run(batch.collect(client(FakeBatches(status="in_progress")), BatchCollect(batch_id="b", items=[ITEM])))
    assert status.status == "in_progress" and status.leads == []


def test_collect_validates_scores_and_halves_the_cost():
    fake = FakeBatches(entries=[succeeded("conv-1", GOOD), SimpleNamespace(custom_id="conv-1x", result=SimpleNamespace(type="errored"))])
    items = [ITEM, BatchItem(custom_id="conv-1x", messages=ITEM.messages)]
    status = asyncio.run(batch.collect(client(fake), BatchCollect(batch_id="b", items=items)))
    good, bad = status.leads
    assert good.lead.score == 30 + 10 + 20 + 15 + 15
    assert good.usage.cost_usd == pytest.approx((1000 * 0.1 + 100 * 0.5) / 1e6 * 0.5)
    assert bad.error == "errored" and bad.lead is None


def test_an_invented_field_is_dropped_in_batches_too():
    fake = FakeBatches(entries=[succeeded("conv-1", {**GOOD, "phone": "99999 88888", "quotes": {**GOOD["quotes"], "phone": "99999 88888"}})])
    status = asyncio.run(batch.collect(client(fake), BatchCollect(batch_id="b", items=[ITEM])))
    assert status.leads[0].lead.phone is None
