#!/usr/bin/env python3
"""BEAM-1M evaluation adapter for the Lumo agent with episodic memory.

Loads BEAM-1M conversations, chunks each chat transcript into Lumo's
L2 EpisodicStore using summarizer calls, retrieves relevant episodes per
probing question, answers through the real Lumo agent (warm_agent /
run_text), judges with a rubric judge, and writes JSON + per-row CSV
checkpoints for rechecking.

Usage:
  PYTHONPATH=. LANGCHAIN_TRACING_V2=false .venv/bin/python -u \
      benchmarks/beam_eval.py --tag smoke --conversation 0 \
      --question-types information_extraction knowledge_update --per-type 1
Results: benchmarks/results/beam_1m_<tag>_<ts>.{json,csv}
"""

import argparse
import ast
import asyncio
import csv
import json
import os
import sys
import time
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from benchmarks.agent_eval_lib import areanchor_workdir, make_workdir, run_task, warm_agent
from src.agent.long_running.episodic import EpisodicStore
from src.models.provider import ChatModel

__all__ = ["BeamAdapter", "main"]


def _text(content) -> str:
    """Flatten one LangChain message content into plain text.

    ..
    """
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        bits = []
        for block in content:
            if isinstance(block, dict):
                bits.append(str(block.get("text", block)))
            else:
                bits.append(str(block))
        return "\n".join(bits)
    return str(content or "")


class BeamAdapter:
    """One BEAM-1M conversation ingested into Lumo episodic memory."""

    def __init__(self, args) -> None:
        """Store CLI settings and open the L2 episode store.

        ..
        """
        self.args = args
        self.store = EpisodicStore(args.memory_db)
        self.summarizer = ChatModel.get(args.backend, args.model)
        self.judge = ChatModel.get(args.judge_backend, args.judge_model)

    @staticmethod
    def flatten_chat(chat) -> list[dict]:
        """Recursively flatten BEAM nested chat arrays into role messages.

        ..
        """
        out: list[dict] = []

        def walk(node) -> None:
            if isinstance(node, dict):
                if node.get("role") in ("user", "assistant") and "content" in node:
                    out.append({
                        "role": str(node.get("role")),
                        "content": _text(node.get("content")),
                        "time_anchor": str(node.get("time_anchor") or ""),
                    })
                return
            if hasattr(node, "tolist") and not isinstance(node, (str, bytes)):
                node = node.tolist()
            if isinstance(node, (list, tuple)):
                for item in node:
                    walk(item)

        walk(chat)
        return out

    @staticmethod
    def chunk_messages(messages: list[dict], chunk_chars: int) -> list[str]:
        """Pack role messages into transcript chunks under a char budget.

        ..
        """
        chunks: list[str] = []
        current: list[str] = []
        size = 0
        for msg in messages:
            stamp = f"[{msg['time_anchor']}] " if msg.get("time_anchor") else ""
            line = f"{stamp}{msg['role'].upper()}: {msg['content']}\n"
            if current and size + len(line) > chunk_chars:
                chunks.append("".join(current))
                current = []
                size = 0
            current.append(line)
            size += len(line)
        if current:
            chunks.append("".join(current))
        return chunks

    async def summarize_chunk(self, conv_id: str, index: int, text: str) -> dict:
        """Summarize one transcript chunk and store it as an L2 episode.

        ..
        """
        prompt = (
            "You are indexing a long personal-assistant conversation for "
            "later memory recall. Summarize this transcript segment in at "
            "most 1700 characters. Preserve ALL concrete facts: names, "
            "dates, deadlines, versions, tools, numbers, preferences, "
            "decisions, updates/contradictions, and cause-effect details. "
            "When a fact or deadline changes later, keep both old and new "
            "values and call out the update explicitly. "
            "Do not omit specifics. Write dense factual notes only.\n\n"
            f"Transcript segment:\n{text}"
        )
        started = time.perf_counter()
        summary = ""
        error = ""
        try:
            resp = await asyncio.wait_for(
                self.summarizer.ainvoke(prompt), timeout=self.args.ingest_timeout)
            summary = ChatModel.chat_text(resp.content).strip()[:1900]
        except Exception as exc:
            error = f"{type(exc).__name__}: {exc}"[:200]
            summary = text[:1900]
        if summary:
            self.store.store(summary, session=conv_id)
        return {
            "index": index,
            "chars": len(text),
            "summary_chars": len(summary),
            "seconds": round(time.perf_counter() - started, 2),
            "error": error,
        }

    async def ingest(self, conv_id: str, chat) -> dict:
        """Chunk, summarize, and store one conversation in L2 memory.

        ..
        """
        messages = self.flatten_chat(chat)
        chunks = self.chunk_messages(messages, self.args.chunk_chars)
        started = time.perf_counter()
        sem = asyncio.Semaphore(max(1, self.args.ingest_workers))
        done = 0
        stored = 0
        errors = 0

        async def one(index: int, text: str) -> None:
            nonlocal done, stored, errors
            async with sem:
                res = await self.summarize_chunk(conv_id, index, text)
                done += 1
                if res["summary_chars"]:
                    stored += 1
                if res["error"]:
                    errors += 1
                if done % 10 == 0 or done == len(chunks):
                    print(f"  ingest {done}/{len(chunks)} chunks "
                          f"({round(time.perf_counter() - started, 1)}s)",
                          flush=True)

        await asyncio.gather(*(one(i, text) for i, text in enumerate(chunks)))
        return {
            "messages": len(messages),
            "chunks": len(chunks),
            "stored": stored,
            "errors": errors,
            "seconds": round(time.perf_counter() - started, 2),
        }

    async def judge_answer(self, qtype: str, q: dict, reply: str) -> tuple[bool, str]:
        """Judge one reply against the BEAM probing-question rubric.

        ..
        """
        rubric = q.get("rubric") or []
        ideal = (q.get("ideal_answer") or q.get("answer")
                 or q.get("ideal_response") or q.get("ideal_summary") or "")
        lines = [
            "You are a grader for a memory benchmark. Decide whether the "
            "model's response satisfies the rubric criteria; treat equivalent "
            "wording and paraphrases as satisfying a criterion, and answer "
            "YES if the response covers all substantive rubric facts, "
            "otherwise NO. Answer YES or NO only.",
            f"Question type: {qtype}",
            f"Question: {q.get('question', '')}",
            f"Reference answer: {ideal}",
            "Rubric criteria:",
        ]
        lines.extend(f"- {item}" for item in rubric)
        lines.append(f"Model response: {reply}")
        try:
            resp = await asyncio.wait_for(
                self.judge.ainvoke("\n".join(lines)), timeout=self.args.judge_timeout)
            raw = ChatModel.chat_text(resp.content).strip()
            return ("yes" in raw.lower()), raw[:200]
        except Exception as exc:
            return False, f"judge error: {type(exc).__name__}: {exc}"[:200]

    def select_questions(self, probing) -> list[tuple[str, dict]]:
        """Select probing questions by requested types and count.

        ..
        """
        if isinstance(probing, str):
            probing = ast.literal_eval(probing)
        types = list(self.args.question_types or probing.keys())
        out: list[tuple[str, dict]] = []
        for qtype in types:
            items = probing.get(qtype) or []
            limit = self.args.per_type if self.args.per_type > 0 else len(items)
            for q in items[:limit]:
                out.append((qtype, q))
        if self.args.limit_questions > 0:
            out = out[:self.args.limit_questions]
        return out

    async def run_question(self, agent, conv_id: str, qtype: str, q: dict,
                           ingest_meta: dict) -> dict:
        """Retrieve episodes, answer through Lumo, judge, and return row.

        ..
        """
        question = str(q.get("question", ""))
        hits = self.store.recall(question, k=self.args.top_k, session=conv_id)
        memories = "\n".join(
            f"- Memory {i + 1} (score {h['score']}): {h['summary']}"
            for i, h in enumerate(hits)
        )
        prompt = (
            "You are Lumo, a personal assistant answering a question about "
            "a long conversation stored in your long-term memory. Use the "
            "retrieved memory excerpts below. If the excerpts do not contain "
            "the answer, say you don't know. Answer directly from memory; no "
            "tools are needed. Keep the answer concise and include concrete "
            "names, dates, versions, and numbers when relevant.\n\n"
            f"Retrieved memories:\n{memories}\n\n"
            f"Question: {question}"
        )
        workdir = make_workdir()
        await areanchor_workdir(agent, workdir)
        res = await run_task(
            agent, prompt, workdir, timeout_s=self.args.answer_timeout,
            session_id=f"beam-{conv_id}-{qtype}-{abs(hash(question)) % 100000}")
        reply = str(res.get("reply") or "")
        passed, judge_raw = await self.judge_answer(qtype, q, reply)
        ideal = (q.get("ideal_answer") or q.get("answer")
                 or q.get("ideal_response") or q.get("ideal_summary") or "")
        print(f"[{'OK ' if passed else 'FAIL'}] {qtype:26s} "
              f"steps={res.get('steps', 0)} {res.get('seconds', 0):6.1f}s "
              f"reply={reply[:90]!r}", flush=True)
        return {
            "conversation_id": conv_id,
            "question_type": qtype,
            "question": question,
            "ideal_answer": str(ideal),
            "rubric": json.dumps(q.get("rubric") or [], ensure_ascii=False),
            "reply": reply,
            "passed": passed,
            "judge_raw": judge_raw,
            "seconds": res.get("seconds", 0),
            "steps": res.get("steps", 0),
            "timed_out": res.get("timed_out", False),
            "actions": ";".join(str(a) for a in res.get("actions") or []),
            "retrievals": json.dumps(
                [{"id": h["id"], "score": h["score"]} for h in hits]),
            "memory_hits": len(hits),
            "ingest_messages": ingest_meta.get("messages", 0),
            "ingest_chunks": ingest_meta.get("chunks", 0),
            "ingest_stored": ingest_meta.get("stored", 0),
            "ingest_errors": ingest_meta.get("errors", 0),
            "ingest_seconds": ingest_meta.get("seconds", 0),
        }


def write_csv(rows: list[dict], path: str) -> None:
    """Write BEAM result rows to CSV for rechecking.

    ..
    """
    if not rows:
        return
    fields: list[str] = []
    for row in rows:
        for key in row:
            if key not in fields:
                fields.append(key)
    with open(path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


async def run(args) -> int:
    """Run one or all BEAM-1M conversations through Lumo and save checkpoints.

    ..
    """
    df = pd.read_parquet(args.data)
    indices = list(range(len(df))) if args.all_conversations else [args.conversation]
    ts = time.strftime("%Y%m%d-%H%M%S")
    rows: list[dict] = []
    if args.start_index > 0:
        indices = [i for i in indices if i >= args.start_index]
        if args.resume_from:
            keep_ids = {str(df.iloc[i]["conversation_id"])
                        for i in range(min(args.start_index, len(df)))}
            old_rows = json.load(open(args.resume_from, encoding="utf-8")).get("rows", [])
            rows = [r for r in old_rows if str(r.get("conversation_id")) in keep_ids]
            print(f"resume: kept {len(rows)} rows from conversations "
                  f"{sorted(keep_ids, key=int)[:3]}...{sorted(keep_ids, key=int)[-1]}",
                  flush=True)
    out_base = Path("benchmarks/results") / f"beam_1m_{args.tag}_{ts}"
    out_base.parent.mkdir(parents=True, exist_ok=True)
    csv_path = str(out_base) + ".csv"
    json_path = str(out_base) + ".json"
    print(f"results: {csv_path} | {json_path}", flush=True)
    base_memory_db = args.memory_db
    agent = None
    for idx in indices:
        row = df.iloc[idx]
        conv_id = str(row["conversation_id"])
        args.memory_db = f"{base_memory_db}.{args.tag}.{conv_id}.db"
        if os.path.exists(args.memory_db):
            os.remove(args.memory_db)
        adapter = BeamAdapter(args)
        print(f"BEAM-1M conversation {conv_id} ({idx + 1}/{len(indices)}): "
              "ingesting chat history...", flush=True)
        ingest_meta = await adapter.ingest(conv_id, row["chat"])
        print("ingest:", json.dumps(ingest_meta), flush=True)
        if agent is None:
            agent = await warm_agent(model=args.model, backend=args.backend)
        questions = adapter.select_questions(row["probing_questions"])
        print(f"conversation {conv_id}: {len(questions)} probing question(s) "
              "via Lumo agent...", flush=True)
        for qtype, q in questions:
            result = await adapter.run_question(
                agent, conv_id, qtype, q, ingest_meta)
            rows.append(result)
            write_csv(rows, csv_path)
            meta = {
                "benchmark": "BEAM-1M",
                "model": args.model,
                "backend": args.backend,
                "judge_model": args.judge_model,
                "judge_backend": args.judge_backend,
                "judge_note": "generic rubric yes/no judge, not official BEAM metrics",
                "conversations": len(indices),
                "chunk_chars": args.chunk_chars,
                "top_k": args.top_k,
            }
            with open(json_path, "w", encoding="utf-8") as f:
                json.dump({"meta": meta, "rows": rows}, f, indent=2)
    if agent is not None:
        try:
            await agent.aclose()
        except Exception:
            pass
    by_type: dict[str, dict] = {}
    for r in rows:
        bucket = by_type.setdefault(r["question_type"], {"n": 0, "passed": 0})
        bucket["n"] += 1
        bucket["passed"] += 1 if r["passed"] else 0
    for bucket in by_type.values():
        bucket["pass_rate"] = round(bucket["passed"] / bucket["n"], 4) if bucket["n"] else 0.0
    summary = {
        "n": len(rows),
        "passed": sum(1 for r in rows if r["passed"]),
        "pass_rate": round(
            sum(1 for r in rows if r["passed"]) / len(rows), 4) if rows else 0.0,
        "by_type": by_type,
        "mean_seconds": round(
            sum(float(r["seconds"]) for r in rows) / len(rows), 2) if rows else 0.0,
        "ingest_seconds": round(
            sum(float(r.get("ingest_seconds", 0)) for r in rows) / max(1, len(indices)), 2),
    }
    meta = {
        "benchmark": "BEAM-1M",
        "model": args.model,
        "backend": args.backend,
        "judge_model": args.judge_model,
        "judge_backend": args.judge_backend,
        "judge_note": "generic rubric yes/no judge, not official BEAM metrics",
        "conversations": len(indices),
        "chunk_chars": args.chunk_chars,
        "top_k": args.top_k,
    }
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "summary": summary, "rows": rows}, f, indent=2)
    write_csv(rows, csv_path)
    print("---")
    print(json.dumps(summary, indent=2))
    print("wrote", csv_path)
    print("wrote", json_path)
    return 0


def main(argv: list[str] | None = None) -> int:
    """Parse BEAM-1M adapter options and run one smoke/full slice.

    ..
    """
    ap = argparse.ArgumentParser(description="BEAM-1M Lumo adapter")
    ap.add_argument("--data", default="/tmp/beam/1M.parquet")
    ap.add_argument("--model", default="beam-contributor")
    ap.add_argument("--backend", default="opencode")
    ap.add_argument("--judge-backend", default="gemini")
    ap.add_argument("--judge-model", default="gemini-3.5-flash")
    ap.add_argument("--tag", default="smoke")
    ap.add_argument("--conversation", type=int, default=0)
    ap.add_argument("--all-conversations", action="store_true")
    ap.add_argument("--start-index", type=int, default=0)
    ap.add_argument("--resume-from", default="")
    ap.add_argument("--question-types", nargs="*", default=[])
    ap.add_argument("--per-type", type=int, default=1)
    ap.add_argument("--limit-questions", type=int, default=0)
    ap.add_argument("--chunk-chars", type=int, default=40000)
    ap.add_argument("--top-k", type=int, default=8)
    ap.add_argument("--ingest-workers", type=int, default=6)
    ap.add_argument("--ingest-timeout", type=int, default=180)
    ap.add_argument("--answer-timeout", type=int, default=300)
    ap.add_argument("--judge-timeout", type=int, default=90)
    ap.add_argument("--memory-db", default="/tmp/beam/lumo_episodic.db")
    args = ap.parse_args(argv)
    return asyncio.run(run(args))


if __name__ == "__main__":
    raise SystemExit(main())
