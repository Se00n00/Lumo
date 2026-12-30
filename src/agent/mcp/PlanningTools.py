"""
Stateful planning tools: task, question, skill.

These are THE PlanningTools tool implementations —
:mod:`src.agent.mcp.mcp` registers them over MCP via ``app.add_tool``.
All tool functions are sync and total (never raise — errors become
strings); state lives in module singletons (one class, one job).

Todo tracking is NOT here: plan state belongs to the agent loop via
``TodoListMiddleware`` (see :mod:`src.agent.long_running.prompts.todo` for its
custom prompts), not to a stateless tool call.

contract, dependencies, who calls it: background task launch/poll,
pending-question queue, SKILL.md lookup; depends on stdlib plus
:mod:`src.agent.shell` (task jobs); used by the MCP registry. State
is per server process (stdio servers persist for the session; a
server restart clears it).
"""
import os as _os
import re as _re
import threading as _threading

__all__ = [
    "task",
    "question",
    "skill",
    "search_skills",
]


class TaskRunner:
    """Background shell tasks (launch/poll/list) for agent sub-work."""

    def __init__(self) -> None:
        self._mgr = None

    def _jobs(self):
        """JobManager backend, created on first use."""
        if self._mgr is None:
            from src.agent.shell import JobManager
            base = (_os.environ.get("VOICE_WORKDIR", "") or "").strip()
            self._mgr = JobManager(
                cwd=base if base and _os.path.isdir(base) else ".")
        return self._mgr

    def launch(self, command: str) -> str:
        """Start a command in the background; returns its id."""
        cmd = str(command or "").strip()
        if not cmd:
            return "error: empty command"
        try:
            jid = self._jobs().start(cmd)
        except Exception as exc:
            return f"error: launch failed ({exc})"[:300]
        return f"started {jid}: {cmd[:200]}"

    def poll(self, tid: str) -> str:
        """New output since the last poll, plus a running flag."""
        tid = str(tid or "").strip()
        if not tid:
            return "error: empty id"
        try:
            out = self._jobs().poll(tid)
        except Exception as exc:
            return f"error: poll failed ({exc})"[:300]
        state = "running" if out.get("running") else "done"
        text = str(out.get("output", "") or "").strip() or "(no output)"
        return f"{tid} [{state} rc={out.get('rc')}]\n{text[:6000]}"


class QuestionQueue:
    """Pending questions for the user (ask/answer/pending)."""

    def __init__(self) -> None:
        self._lock = _threading.Lock()
        self._seq = 0
        self._items: dict[str, dict] = {}

    def ask(self, text: str, options: str) -> str:
        """Queue one question; returns its id plus the formatted prompt."""
        q = str(text or "").strip()
        if not q:
            return "error: empty question"
        opts = str(options or "").strip()
        with self._lock:
            self._seq += 1
            qid = f"q-{self._seq}"
            self._items[qid] = {"question": q[:2000],
                                "options": opts[:2000], "answer": ""}
        tail = f"\noptions: {opts}" if opts else ""
        return f"{qid}: {q}{tail}\n(ask the user in chat, then record with question answer)"

    def answer(self, qid: str, reply: str) -> str:
        """Record the user's answer to a queued question."""
        qid = str(qid or "").strip()
        reply = str(reply or "").strip()
        if not qid or not reply:
            return "error: need id and answer"
        with self._lock:
            item = self._items.get(qid)
            if item is None:
                return f"error: no question {qid!r}"
            item["answer"] = reply[:2000]
            return f"{qid} answered: {reply[:200]}"

    def pending(self) -> str:
        """Unanswered questions, oldest first."""
        with self._lock:
            open_items = [(k, v) for k, v in self._items.items()
                          if not v.get("answer")]
            if not open_items:
                return "(no pending questions)"
            return "\n".join(f"{k}: {v['question']}" for k, v in open_items)


_TASKS = TaskRunner()
_QUESTIONS = QuestionQueue()


def task(action: str = "list", id: str = "", command: str = "") -> str:
    """Background work units: launch a command, poll it, or list."""
    try:
        op = str(action or "list").strip().lower() or "list"
        if op == "launch":
            return _TASKS.launch(command)
        if op in ("poll", "result"):
            return _TASKS.poll(id)
        if op == "list":
            return "(task ids come from launch; poll by id)"
        return f"error: bad action {action!r} (launch/poll/list)"
    except Exception as exc:
        return f"error: task failed ({exc})"[:300]


def question(action: str = "pending", id: str = "", question: str = "",
             options: str = "", answer: str = "") -> str:
    """User clarifications: ask (queue), answer (record), pending."""
    try:
        op = str(action or "pending").strip().lower() or "pending"
        if op == "ask":
            return _QUESTIONS.ask(question, options)
        if op == "answer":
            return _QUESTIONS.answer(id, answer)
        if op == "pending":
            return _QUESTIONS.pending()
        return f"error: bad action {action!r} (ask/answer/pending)"
    except Exception as exc:
        return f"error: question failed ({exc})"[:300]


def _skill_bases() -> list:
    """Candidate skill roots (repo, downloaded collections, workdir, user config)."""
    roots = []
    try:
        here = _os.path.abspath(__file__)
        repo = _os.path.dirname(_os.path.dirname(
            _os.path.dirname(_os.path.dirname(here))))
        roots.append(_os.path.join(repo, "skills"))
    except Exception:
        pass
    try:
        wd = (_os.environ.get("VOICE_WORKDIR", "") or "").strip()
        if wd:
            roots.append(_os.path.join(wd, "skills"))
    except Exception:
        pass
    roots.append(_os.path.expanduser("~/.config/opencode/skills"))
    seen, out = set(), []
    for r in roots:
        if r and r not in seen:
            seen.add(r)
            out.append(r)
    return out


def skill(name: str = "") -> str:
    """Load a skill (SKILL.md) by name; blank name lists available."""
    try:
        want = str(name or "").strip()
        found: dict[str, str] = {}
        for base in _skill_bases():
            try:
                if not _os.path.isdir(base):
                    continue
                for entry in sorted(_os.listdir(base)):
                    path = _os.path.join(base, entry, "SKILL.md")
                    if _os.path.isfile(path):
                        found.setdefault(entry, path)
            except Exception:
                continue
        if not want:
            if not found:
                return "(no skills installed)"
            return "skills:\n" + "\n".join(f"- {k}" for k in sorted(found))
        for base in _skill_bases():
            for cand in (_os.path.join(base, want, "SKILL.md"),
                         _os.path.join(base, want + ".md")):
                try:
                    if _os.path.isfile(cand):
                        with open(cand, "r", encoding="utf-8",
                                  errors="replace") as f:
                            return f.read(12000) or "(empty skill)"
                except Exception:
                    continue
        if want in found:
            try:
                with open(found[want], "r", encoding="utf-8",
                          errors="replace") as f:
                    return f.read(12000) or "(empty skill)"
            except Exception as exc:
                return f"error: cannot read skill ({exc})"[:300]
        avail = ", ".join(sorted(found)) if found else "none installed"
        return f"error: no skill {want!r} (available: {avail})"[:500]
    except Exception as exc:
        return f"error: skill failed ({exc})"[:300]


class SkillCatalog:
    """Searchable index over every installed SKILL.md.

    Entries come from all roots in :func:`_skill_bases` — the repo's own
    ``skills/``, the downloaded ``claude-skills/`` (anthropics/skills) and
    ``grok-skills/`` (grok-bot.directory app packs), the workdir and the
    user config. The scan is cached per root-listing state, so repeat
    searches within a turn do not re-read hundreds of files.
    ..
    """

    def __init__(self) -> None:
        self._key: tuple = ()
        self._entries: list[dict] = []

    def _scan_key(self) -> tuple:
        """Cache key from root directory mtimes (catches added skills)."""
        key = []
        for base in _skill_bases():
            try:
                key.append((base, _os.stat(base).st_mtime_ns))
            except OSError:
                key.append((base, 0))
        return tuple(key)

    def entries(self) -> list[dict]:
        """All installed skills with collection, name, description, path."""
        key = self._scan_key()
        if key == self._key and self._entries:
            return self._entries
        out: list[dict] = []
        seen: set = set()
        for base in _skill_bases():
            try:
                names = sorted(_os.listdir(base))
            except OSError:
                continue
            collection = _os.path.basename(base.rstrip(_os.sep)) or base
            for entry in names:
                path = _os.path.join(base, entry, "SKILL.md")
                if entry in seen or not _os.path.isfile(path):
                    continue
                seen.add(entry)
                name, desc, body = entry, "", ""
                try:
                    with open(path, encoding="utf-8", errors="replace") as f:
                        body = f.read(6000)
                except OSError:
                    pass
                for line in body.splitlines():
                    low = line.strip().lower()
                    if low.startswith("name:"):
                        name = line.split(":", 1)[1].strip().strip('"').strip() or entry
                    elif low.startswith("description:"):
                        desc = line.split(":", 1)[1].strip().strip('"').strip()
                        break
                out.append({"name": name, "desc": desc[:200], "body": body,
                            "collection": collection, "path": path})
        self._key, self._entries = key, out
        return out

    def search(self, query: str, limit: int = 8) -> list[dict]:
        """Best-matching skills for a task query (name > desc > body)."""
        words = [w for w in _re.findall(r"[a-z0-9][a-z0-9\-]{1,}", str(query or "").lower())]
        scored = []
        for e in self.entries():
            name_low = e["name"].lower()
            desc_low = e["desc"].lower()
            body_low = e["body"].lower()
            score = 0.0
            for w in words:
                if w in name_low:
                    score += 5.0
                if w == name_low:
                    score += 5.0
                score += 2.0 * desc_low.count(w)
                score += min(10, body_low.count(w)) * 0.5
            if score > 0:
                scored.append({**e, "score": score})
        scored.sort(key=lambda e: (-e["score"], e["name"]))
        return scored[:max(1, int(limit or 8))]


_CATALOG = SkillCatalog()


def search_skills(query: str = "") -> str:
    """Search installed skills for a specialized multi-step workflow only; skip simple tasks you can do directly."""
    try:
        hits = _CATALOG.search(str(query or ""))
        if not hits:
            return f"(no skills match {query!r}; call skill with no name to list all)"
        lines = [f"top skills for {query!r}:"]
        for h in hits:
            desc = h["desc"] or "(no description)"
            lines.append(f"- {h['name']} [{h['collection']}]: {desc}")
        lines.append("load the best one with skill(name), then delegate it via "
                     "task(subagent_type=\"skilled\", description=\"SKILL:\\n<instructions>\\nTASK:\\n<step>\")")
        return "\n".join(lines)[:4000]
    except Exception as exc:
        return f"error: search_skills failed ({exc})"[:300]
