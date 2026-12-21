"""Step 8.8: pandas analysis of the usage logs and eval results.

Data comes from `npm run export-csv` (apps/api), which writes llm_calls.csv,
leads.csv and conversations.csv to notebooks/data/, and from evals/results/
(each run of the extraction eval). notebooks/analysis.ipynb uses these
functions; they're plain functions so they can be tested.

Needs pandas (requirements-analysis.txt).
"""

import json
from pathlib import Path

import pandas as pd

QUALIFIED_SCORE = 60
HERE = Path(__file__).resolve().parent.parent
DATA = HERE / "notebooks" / "data"
RESULTS = HERE / "evals" / "results"


def load(data_dir: Path = DATA) -> dict[str, pd.DataFrame]:
    """The three exported tables, with timestamps parsed."""
    frames = {}
    for name in ("llm_calls", "leads", "conversations"):
        path = data_dir / f"{name}.csv"
        df = pd.read_csv(path) if path.exists() and path.stat().st_size else pd.DataFrame()
        for col in ("created_at", "ended_at"):
            if col in df:
                df[col] = pd.to_datetime(df[col], utc=True, format="ISO8601")
        frames[name] = df
    return frames


def cost_by(calls: pd.DataFrame, by: str | list[str]) -> pd.DataFrame:
    """Calls, total and average cost, and tokens, grouped (by task, model, day...)."""
    return (
        calls.groupby(by)
        .agg(
            calls=("id", "count"),
            cost_usd=("cost_usd", "sum"),
            avg_cost_usd=("cost_usd", "mean"),
            input_tokens=("input_tokens", "sum"),
            output_tokens=("output_tokens", "sum"),
        )
        .sort_values("cost_usd", ascending=False)
    )


def latency_percentiles(calls: pd.DataFrame, task: str = "chat") -> pd.DataFrame:
    """p50, p90 and p99 of latency and time to first token, per model.
    Averages hide the slow replies visitors actually notice."""
    chat = calls[calls["task"] == task]
    rows = []
    for model, g in chat.groupby("model"):
        row = {"model": model, "calls": len(g)}
        for col, label in (("latency_ms", "latency"), ("time_to_first_token_ms", "ttft")):
            values = g[col].dropna()
            for q in (50, 90, 99):
                row[f"{label}_p{q}_ms"] = float(values.quantile(q / 100)) if len(values) else None
        rows.append(row)
    return pd.DataFrame(rows).set_index("model") if rows else pd.DataFrame()


def cost_per_qualified(calls: pd.DataFrame, leads: pd.DataFrame, by: str = "website_id") -> pd.DataFrame:
    """Every LLM cost of the conversations, divided by the qualified leads they made."""
    cost = calls.dropna(subset=["conversation_id"]).groupby("conversation_id")["cost_usd"].sum()
    per_chat = leads.set_index("conversation_id")[[by, "score"]].join(cost, how="left").fillna({"cost_usd": 0})
    per_chat["qualified"] = per_chat["score"] >= QUALIFIED_SCORE
    out = per_chat.groupby(by, dropna=False).agg(
        leads=("score", "count"), qualified=("qualified", "sum"), cost_usd=("cost_usd", "sum")
    )
    out["cost_per_qualified_usd"] = out["cost_usd"] / out["qualified"].where(out["qualified"] > 0)
    return out


def score_distribution(leads: pd.DataFrame, bins: tuple[int, ...] = (0, 20, 40, 60, 80, 101)) -> pd.Series:
    """How many leads fall in each score band."""
    return pd.cut(leads["score"], bins=list(bins), right=False).value_counts().sort_index()


def eval_history(results_dir: Path = RESULTS) -> pd.DataFrame:
    """One row per eval run: when, which provider, and its totals."""
    rows = []
    for path in sorted(results_dir.glob("*.json")):
        stem = path.stem  # 20261221-101500-anthropic
        parts = stem.split("-", 2)
        if len(parts) != 3:
            continue
        totals = json.loads(path.read_text()).get("totals", {})
        rows.append(
            {
                "run_at": pd.to_datetime(f"{parts[0]}{parts[1]}", format="%Y%m%d%H%M%S"),
                "provider": parts[2],
                **{k: v for k, v in totals.items() if isinstance(v, (int, float))},
            }
        )
    return pd.DataFrame(rows).set_index("run_at") if rows else pd.DataFrame()
