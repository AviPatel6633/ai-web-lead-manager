"""Build the "AILearing Progress" page from the docs in this repo.

Reads docs/Roadmap.md, docs/Learning-Path.md, docs/Progress-Log.md and
docs/Session-Plan.md as they are in the working tree, so check out the branch
with the newest docs first (the session branch at "finish session", or the
branch a scheduled run just made). Writes one self-contained HTML file.

    python tools/progress-page/build.py                 # writes tools/progress-page/out/index.html
    python tools/progress-page/build.py --out page.html

Only the standard library is used, so no venv is needed. The page is then
published as a new version of the "AILearing Progress" artifact
(Learning-Path.md, "Finish session").
"""
import argparse
import json
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
DOCS = REPO / "docs"

SHORT = ["Setup", "Prototype", "Memory", "Streaming", "Leads & evals", "RAG", "Widget",
         "Tenancy", "Analytics", "Agents", "Cost lab", "Production", "Pilot"]
OLD_TAG = {"me": "You wrote", "cc": "Claude Code", "lead": "You led"}
SKIP = ("Commit", "Open the second PR", "Merge PR", "Merge the PR")
GROUPS = [(1, 11, "Talking to the LLM"), (12, 19, "Reliability and errors"), (20, 25, "Python and FastAPI"),
          (26, 27, "Testing"), (28, 34, "API and web"), (35, 40, "Memory, data and Docker basics"), (41, 43, "CI"),
          (44, 50, "PostgreSQL in Docker"), (51, 57, "Schema design"), (58, 66, "Database layer and saving chats"),
          (67, 69, "Saved chats in the page"), (70, 74, "Token budget and summary"), (75, 78, "SQL reports"),
          (79, 79, "Design docs")]
EARLY_DIARY = [
    {"date": "2026-10-25", "title": "Phase 0: tools set up, private repo and monorepo skeleton", "points": [], "src": "git history"},
    {"date": "2026-10-27", "title": "Steps 1.1–1.6: FastAPI AI service with a Claude chat endpoint, validation, tests with a fake LLM", "points": [], "src": "git history"},
    {"date": "2026-10-29", "title": "Step 1.7 done: warn when a reply is cut off at max_tokens (you wrote it)", "points": [], "src": "git history"},
]


def read(name):
    path = DOCS / name
    return path.read_text(encoding="utf-8") if path.exists() else ""


def current_branch():
    try:
        out = subprocess.run(["git", "-C", str(REPO), "branch", "--show-current"],
                             capture_output=True, text=True, check=True).stdout.strip()
        return out or "detached"
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def parse_phases(roadmap):
    phases, cur = [], None
    for line in roadmap.splitlines():
        m = re.match(r"^## Phase (\d+) — (.+?)(?: — in progress| ✅ done.*)?$", line)
        if m:
            n = int(m.group(1))
            cur = {"n": n, "name": m.group(2).strip(), "short": SHORT[n] if n < len(SHORT) else f"Phase {n}",
                   "goal": "", "learn": "", "steps": []}
            phases.append(cur)
            continue
        if line.startswith("## ") and cur:
            cur = None
            continue
        if not cur:
            continue
        if line.startswith("Goal:"):
            cur["goal"] = line[5:].strip()
        elif line.startswith("Learn first:"):
            cur["learn"] = line[12:].strip()
        else:
            m = re.match(r"^- \[( |x)\] (.*)$", line)
            if not m:
                continue
            done, rest = m.group(1) == "x", m.group(2)
            num, mode, tag = "", "", ""
            mm = re.match(r"^(\d+\.\d+) (.*)$", rest)
            if mm:
                num, rest = mm.group(1), mm.group(2)
            mt = re.match(r"^`\[(me|cc|lead)\]` (?:\*\*T\d\*\* )?(.*)$", rest)
            if mt:
                tag, rest = OLD_TAG[mt.group(1)], mt.group(2)
            mo = re.match(r"^\*\*(I CODE|CLAUDE CODES|REVIEW ONLY)\*\* (.*)$", rest)
            if mo:
                mode, rest = mo.group(1), mo.group(2)
            mo2 = re.match(r"^\*\*(T\d)\*\* (.*)$", rest)
            if mo2:
                rest = mo2.group(2)
            if not num:
                if rest.startswith(SKIP) or "Small fix from the 1.10 review" in rest:
                    continue
                if "walkthrough" in rest.lower():
                    num = "W"
                elif cur["n"] != 0:
                    continue
            rest = rest.replace("**Now:** ", "")
            cur["steps"].append({"num": num, "done": done, "mode": mode, "tag": tag, "text": rest})
    return phases


def parse_current(roadmap, phases):
    m = re.search(r"\*\*Current phase:\*\* Phase (\d+).*?\*\*Next step:\*\* ([\w.]+)", roadmap)
    if m:
        return {"phase": int(m.group(1)), "step": m.group(2)}
    for p in phases:  # fallback: first phase with an open numbered step
        for s in p["steps"]:
            if not s["done"] and s["num"] not in ("", "W"):
                return {"phase": p["n"], "step": s["num"]}
    return {"phase": len(phases) - 1, "step": ""}


def parse_topics(learning):
    topics, ph = {}, None
    sec = learning[learning.index("## Topics"):learning.index("## Concept list")]
    for line in sec.splitlines():
        m = re.match(r"^### Phase (\d+) — (.+)$", line)
        if m:
            ph = int(m.group(1))
            topics[ph] = []
            continue
        m = re.match(r"^- \[( |x)\] (.*)$", line)
        if m and ph is not None:
            text = re.sub(r"\s*\((?:built in|built ).*$", "", m.group(2)).strip()
            topics[ph].append({"done": m.group(1) == "x", "text": text})
    return topics


def parse_concepts(learning):
    concepts = []
    sec = learning[learning.index("## Concept list"):learning.index("## Review queue")]
    for line in sec.splitlines():
        m = re.match(r"^\| (\d+) \| (.+?) \| (.+?) \| (.+?) \| (.+?) \|$", line)
        if not m:
            continue
        n = int(m.group(1))
        group = next((g for a, b, g in GROUPS if a <= n <= b), "Later concepts")
        concepts.append({"n": n, "name": m.group(2), "first": m.group(3), "where": m.group(4),
                         "status": m.group(5).strip(), "group": group})
    return concepts


def parse_plan(plan, branch):
    if not plan:
        return {"notes": "", "date": "", "steps": [], "status": "none", "goal": "", "concepts": [],
                "branch": branch, "blocks": []}

    def field(name):
        m = re.search(rf"^{name}: (.+)$", plan, re.M)
        return m.group(1).strip() if m else ""

    steps = []
    for s in filter(None, (x.strip() for x in field("Steps").split(","))):
        name, _, mode = s.partition(" (")
        steps.append({"name": name, "mode": mode.rstrip(")")})
    goal = plan.split("## 1. Goal", 1)[1].strip().split("\n", 1)[0] if "## 1. Goal" in plan else ""
    time_sec = plan.split("## 6. Time estimate", 1)[1] if "## 6. Time estimate" in plan else ""
    blocks = re.findall(r"^\| (\d) \| (.+?) \| (.+?) \|$", time_sec, re.M)
    return {"notes": field("Notes"), "date": field("Date"), "steps": steps, "status": field("Status") or "prepared",
            "goal": goal, "concepts": [int(x) for x in re.findall(r"^#### #(\d+) ", plan, re.M)],
            "branch": field("Branch") or branch, "blocks": [{"n": b[0], "what": b[1], "time": b[2]} for b in blocks]}


def parse_diary(progress):
    diary = list(EARLY_DIARY)
    if "## Entries" not in progress:
        return diary
    entry = None
    for line in progress.split("## Entries", 1)[1].splitlines():
        # old format: - **2026-11-02 · Phase 1, step 1.10 done** (note)
        m = re.match(r"^- \*\*(\d{4}-\d{2}-\d{2}) · (.+?)\*\*:?\s*(.*)$", line)
        if m:
            entry = {"date": m.group(1), "title": m.group(2), "note": m.group(3).strip(), "points": [], "src": "Progress-Log"}
            diary.append(entry)
            continue
        # new format (from 2026-12-01): ### 2026-12-02 · session/2026-12-02, then labelled bullets
        m = re.match(r"^### (\d{4}-\d{2}-\d{2}) · (.+)$", line)
        if m:
            entry = {"date": m.group(1), "title": "Session", "note": "", "points": [], "src": "Progress-Log", "new": True}
            diary.append(entry)
            continue
        m = re.match(r"^- \*\*(.+?):\*\*\s*(.*)$", line)
        if m and entry and entry.get("new"):
            label, text = m.group(1), m.group(2).strip()
            if label == "Steps done":
                entry["title"] = text[:1].upper() + text[1:]
            else:
                entry["points"].append(f"**{label}:** {text}")
            continue
        m = re.match(r"^\s+\d\.\s+(.*)$", line)
        if m and entry:
            entry["points"].append(m.group(1))
    return diary


def build(out_path):
    roadmap, learning = read("Roadmap.md"), read("Learning-Path.md")
    branch = current_branch()
    phases = parse_phases(roadmap)
    counted = [s for p in phases for s in p["steps"] if s["num"] != "W"]
    concepts = parse_concepts(learning)
    drill = re.search(r"Current level: \*\*(L\d)\*\* · Passes in a row: (\d+)", learning)
    plan = parse_plan(read("Session-Plan.md"), branch)
    updated = re.search(r"\*\*Last updated:\*\* (\d{4}-\d{2}-\d{2})", roadmap)
    data = {
        "updated": max(filter(None, [plan["date"], updated.group(1) if updated else ""]), default=""),
        "phases": phases, "stepsTotal": len(counted), "stepsDone": sum(s["done"] for s in counted),
        "topics": parse_topics(learning), "concepts": concepts, "today": plan,
        "diary": parse_diary(read("Progress-Log.md")),
        "reviewOpen": len(re.findall(r"\| open \|$", learning, re.M)),
        "drillLevel": drill.group(1) if drill else "L1", "drillPasses": int(drill.group(2)) if drill else 0,
        "current": parse_current(roadmap, phases), "branch": branch,
    }
    blob = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    html = (HERE / "template.html").read_text(encoding="utf-8").replace("__DATA__", blob)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")
    print(f"wrote {out_path} | branch {branch} | steps {data['stepsDone']}/{data['stepsTotal']} | "
          f"current phase {data['current']['phase']} next {data['current']['step']} | "
          f"concepts {sum(c['status'] != 'Not yet' for c in concepts)}/{len(concepts)} | "
          f"diary {len(data['diary'])} | plan {plan['date']} {plan['status']}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--out", type=Path, default=HERE / "out" / "index.html")
    build(ap.parse_args().out)
