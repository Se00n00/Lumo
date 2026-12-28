<img src="docs/misc/Lumo.png">

---

<img src="public/assets/img/app-screenshot.png" alt="Lumo desktop app">

<p align="center">
  <a href="https://x.com/Se00n001">
    <img src="https://img.shields.io/badge/X%2FTwitter-000000?style=flat&logo=x&logoColor=white" alt="Twitter">
  </a>
  <a href="docs/README.md">
    <img src="https://img.shields.io/badge/Documentations-FF6F00?style=flat&logo=readthedocs&logoColor=white" alt="Docs">
  </a>
  <a href="https://github.com/Se00n00/Lumo/releases">
    <img src="https://img.shields.io/badge/Release-8E24AA?style=flat&logo=github&logoColor=white" alt="Release">
  </a>
  <a href="docs/guide.md">
    <img src="https://img.shields.io/badge/Usage%20Guide-00897B?style=flat&logo=bookstack&logoColor=white" alt="Usage">
  </a>
</p>

___

Lumo is a real-time voice agent for one small GPU — mic in, VAD → STT → LLM → TTS out in ≈0.5–1.0 s, local or cloud.
One planner runs the agentic loop, handing steps to tag-narrowed specialists on the same model.
Sessions persist, memory compounds, and the local path fits a 4GB card.
A Tauri desktop client, FastAPI backend, and XDG-managed local state keep the loop on your machine.


## BENCHMARK RESULTS

**GAIA validation (165 tasks)** — Lumo harness (`deepseek-v4.1-flash` via OpenCode Go, 28 tools, auto-approved confirmations, 600 s timeout, normalized token-bounded grader with number-word + numeric-list matching). Raw first-pass score was **114/165 (69.1%)**; **75.2% (124/165)** after fixing 10 format-only grader false negatives. One known ground-truth typo (`Ploybius` vs `Polybius`) remains a fail. Local CSV: `benchmarks/results/harness_gaia_deepseek-v4.1-flash_20261228-144135-rescored.csv`.

| Benchmark | Split | Model | Overall | L1 | L2 | L3 | Mean steps | Median time |
|---|---|---|---:|---:|---:|---:|---:|---:|
| GAIA | validation · 165 tasks | `deepseek-v4.1-flash` (OpenCode Go) | **75.2%** (124/165) | 83.0% (44/53) | 72.1% (62/86) | 69.2% (18/26) | 9.56 | 27.62 s |

Not an official GAIA test-leaderboard submission — validation split + local grader/harness. Planned benchmarks: [Benchmark TODO](#benchmark-todo).

## DOCS INDEX

#### Whole

| # | Part | |
|---|---|---|
| 00 | [Architecture](docs/architecture/README.md) | diagrams, legs, engine, kernels |
| 01 | [ARCHITECTURE](docs/ARCHITECTURE.md) | system design, contracts, dependency rules |
| 02 | [Changelog](docs/CHANGELOG.md) | current release, version bump order |

#### Agent harness

| # | Part | |
|---|---|---|
| 03 | [Agent](docs/architecture/01-agent.md) | warm order, turn loop, budgets |
| 04 | [Tools](docs/architecture/02-tools.md) | every tool, params, parser, router, policy |
| 05 | [Memory](docs/architecture/03-memory.md) | L1 window, L2 episodes, L3 facts |
| 06 | [Sessions](docs/architecture/04-sessions.md) | identity, persistence, resume |

#### Software

| # | Part | |
|---|---|---|
| 07 | [Models](docs/architecture/05-models.md) | four legs, pure-Rust offline engine, cloud providers, streaming |
| 08 | [Processes](docs/architecture/06-processes.md) | backend endpoints, startup-warm trap |
| 09 | [Inference](docs/architecture/07-inference.md) | retired custom runtime |
| 10 | [Packaging](docs/packaging.md) | bundled backend, installers, release CI |

## ARCHITECTURE

```
─── 01 ~  / HIGH LEVEL ARCHITECTURE ─────────────────────────────────────────────────────────────────

        ┌──────────────┐   ┌─────────────────────┐   ┌───────────────┐   ┌──────────────┐
  wav |>  |    VAD     | |> |       STT)         | |> |   TINY LLM   | |> |     TTS     | |> wav
        └──────────────┘   └─────────────────────┘   └───────────────┘   └──────────────┘
                                                       -| ROUTER |-
                                              ┌───────────────────────────┐
                                               |  BONSAI AGENT HARNESS   |
                                              └───────────────────────────┘




─── 02 ~ 1 HARNESS / CONTEXT BUDGET ──────────────────────────────────────────────────────────────────

  BUDGET 16K - pack_prompt cuts obs → hist, never system/facts
  ┌────────────┬───────────┬──────────────────────┬───────────────┬────────────┐
  │ system +   │ tool      │ history              │ observations  │ reserve    │
  │ preamble   │ specs     │ elastic - newest-    │ 1500 → 500    │ 256 / 512  │
  │ ~2.5K      │ ~1K       │ first fill           │ → drop        │ floor      │
  │ FIXED      │ FIXED     │ ELASTIC              │ ELASTIC       │ FIXED      │
  └────────────┴───────────┴──────────────────────┴───────────────┴────────────┘
  count: /tokenize exact, else chars/3.5 - per-backend rows in budget.py:BUDGETS

─── 02 ~ 2 HARNESS / TOOLS ───────────────────────────────────────────────────────────────────────────

  28 MCP tools (src/agent/mcp/specs.py) + write_todos + done
  shell/files: bash python_exec read write edit list glob grep move delete
  web: webfetch websearch open_url browser_click browser_type browser_scroll download_file
  gui: screenshot click type_text press_key scroll get_active_window list_windows open_app
  meta: task question skill
  planner: Main group (12) + deepagents write_todos/task/filesystem built-ins

  model text ──▶ 5 parsers, tried in order ──▶ action ──▶ 2 gates ──▶ run
                gemma → functiongemma         ┌──────────────┐
                → toolcall-dict → terminal    │ DENY  fork   │
                → xml                         │ bomb rm -rf /│
                                              ├──────────────┤
                 edit = ANCHORED replace      │ CONFIRM sudo │
                 fails if anchor missing      │ rm docker ssh│
                                              └──────────────┘
  router: bge-small-en-v1.5 embeds the request, top-k=5 ops + deps, ContextVar → prompt
  MCP: the same 28 tools over stdio, merged into one tag-filtered tool pool

─── 02 ~ 3 HARNESS / MEMORY ──────────────────────────────────────────────────────────────────────────

  L1 evict -> L2 store - L2/L3 recall -> prompt (every turn)
  ┌────────────────────┐
  │ L1 WORKING         │
  │ sessions/*.json    │
  │ window+tok-TTL-LRU │
  └─────────┬──────────┘
             │ evict → summarize_turns → store()
             ▼
  ┌────────────────────┐                 ┌──────────────────────┐
  │ L2 EPISODIC bge    │ ──────────────▶ │ ASSEMBLED PROMPT     │
  └────────────────────┘ [Past episodes] │ facts → episodes →   │
  ┌────────────────────┐                 │ hist newest-first    │
  │ L3 FACTS s-P-o     │ ──────────────▶ │ + CWD trailer        │
  └────────────────────┘ [User facts]    └──────────────────────┘
  L2 = ~/.local/share/lumo/memory/episodic.db - L3 = .../memory/facts.md (newer wins)

  TURNS - middleware in order, then pack
  ┌──────────┐    ┌────────────┐    ┌────────────┐    ┌─────────────┐
  │ write_   │───▶│ TrimObs    │───▶│ InjectTool │───▶│ Summarizer  │──▶ pack_prompt
  │ todos    │    │ head 1500  │    │ sem top-k  │    │ trg .9xctx  │
  │ (plan)   │    │ + omitted  │    │ ~1K specs  │    │ keep 6      │
  └──────────┘    └────────────┘    └────────────┘    └─────────────┘

  COMPACTION - cross-turn
  ┌───────────────┐                     ┌────────────────┐
  │ model-switch  │ ──────────────────▶ │ compacted sess │
  │ model-switch  │  <=150w + last 2    │ summary + 2    │
  └───────────────┘  per-target skip    └────────────────┘

  SIM-AGENT - depth 1, never nested, max 6
  ┌──────────────┐    ┌────────────────┐    ┌──────────────────┐    ┌───────────┐
  │ plan         │───▶│ stash frame    │───▶│ lean subtask x N │───▶│ envelope  │
  │ 1 cheap call │    │ sim_<sid>.json │    │ sliver+preamble  │    │ > parent  │
  │ numbered     │    │                │    │ scratch session  │    │ + restore │
  └──────────────┘    └────────────────┘    └──────────────────┘    └───────────┘

─── 03 ~ / MODELS ─────────────────────────────────────────────────────────────────────────────────────

  leg  backend     notes
  ───  ──────────  ─────────────────────────────────────────────────────────────
  VAD  —           Silero ONNX on CPU (unchanged)
  STT  —           Whisper-base, pure-Rust CPU/RAM
  LLM  qwen        Qwen3-0.6B, pure-Rust CPU/RAM, max_tokens 48
  LLM  bonsai      Ternary-Bonsai-2-27B PTQ1_0 GGUF, pure-Rust CPU/RAM ← the worker
  TTS  —           Kokoro-82M, pure-Rust CPU/RAM

  All offline legs share one persistent `lumo-infer serve` sidecar
  (`src/models/inference/`, JSON-lines RPC); cloud profiles need no weights.
  The local engine runs process-at-a-time over its resident model slots.

  ┌── TTS voices (Kokoro catalogue: 54 voices · 9 languages) ───────────────────┐
  │  list_voices(lang, gender)     describe_voices()   * = current voice        │
  │  set_voice(name)               set_lang(code|alias)   next_voice()          │
  │  speak(text, voice=…)          per-call override, restored after            │
  │  voice_info() suggests typos (af_hear → af_heart); strict lang guard        │
  ├─────────────────────────────────────────────────────────────────────────────├
  │  a/b AmE/British English · e es · f fr · h hi · i it · j ja · p pt · z zh   │
  │  prefix = lang+gender: af_=AmE-female … zf_=zh-female (17 prefixes)         │
  │  gender swaps free (am_michael ← af_heart); lang must match set_lang()      │
  └─────────────────────────────────────────────────────────────────────────────└

```


## Feedback

- **In the app:** open **Settings → Feedback** to report a bug or request a feature.
- **From GitHub:** [Open a bug report](https://github.com/Se00n00/Lumo/issues/new?template=bug_report.yml) or [request a feature](https://github.com/Se00n00/Lumo/issues/new?template=feature_request.yml).
- **Need help?** Read the [docs](docs/README.md) or [ask on X](https://x.com/Se00n001).

## Changelog

**v0.0.1 — First Light — Dec 3, 2026**

- **Voice** — four-leg Silero VAD → Whisper-base STT → LLM → Kokoro-82M TTS loop with clause-streamed audio, 54 voices across 9 languages, full-duplex WebRTC calls, barge-in, and a fast single-shot lane measured at 551 ms TTFA on a 4 GB laptop GPU.
- **Agent harness** — one planner with tag-narrowed specialists, 10 middleware layers, 28 MCP tools behind deny/confirm gates, Docker turn sandboxing, and three-tier L1/L2/L3 memory with SQLite sessions.
- **Models** — pure-Rust offline engine (`lumo-infer`) for Whisper-base, Kokoro-82M, Qwen3-0.6B and Bonsai 2 27B PTQ1_0, cloud provider auto-discovery + in-app GitHub OAuth device login + BYOK for nine providers, live hot-swap, and OS-keychain API keys.
- **Desktop & packaging** — Tauri 2 app on `:8004` with dictation, metrics, sessions, and a WebRTC overlay; relocatable CPython 3.12 runtime and native Linux AppImage / `.deb` / `.rpm`, macOS (Apple silicon) `.dmg`, and Windows `.exe` installers, plus an unsigned iOS `.ipa` and Android source build.
- **License** — source-available under the Business Source License 1.1, converting to Apache 2.0 on 2030-12-31.

Full feature list, install steps, fixes, and known gaps: [docs/CHANGELOG.md](docs/CHANGELOG.md).

## Benchmark TODO

Planned benchmarks for a personal, tool-using agent. Estimates assume a cloud API with 4–8 parallel workers for container/GUI tasks; **requests** means LLM API calls (planner + specialist calls); actual counts vary with step budget, timeouts, and effort. Track pass rate, latency, and cost per successful task.

| Benchmark | Size (no. of tasks) | Est. time | Total requests | Avg requests/task | Key metrics |
|---|---:|---|---:|---:|---|
| [ ] **GAIA validation** (must) | 165 (L1 53 / L2 86 / L3 26) | ~4–6 h sequential cloud | ~1k–3k | 6–18 | Pass@1 overall + per level, timeout rate, steps, cost/success · [Leaderboard](https://huggingface.co/spaces/gaia-benchmark/leaderboard) |
| [ ] **LongMemEval** (must) | 500 questions, 5 memory abilities | ~1–3 h | ~500–1.5k | 1–3 | Accuracy overall + per ability, abstention accuracy, recall@k, latency, memory size · [Repo](https://github.com/xiaowu0162/LongMemEval) |
| [ ] **Terminal-Bench 2.1** | 89 (4 easy / 55 medium / 30 hard) | ~2–4 h parallel (6–15 h serial) | ~1.2k–3.5k | 13–39 | Verifier pass@1, wall time, tool calls, timeouts, cost/success; tasks vendored in `benchmarks/harness/tb21.jsonl` · [Leaderboard](https://www.tbench.ai/leaderboard) |
| [ ] **BFCL v4** | 3,829 cases / 11 suites | ~1–2 h parallel (2–6 h serial) | ~4k–10k | 1–3 | AST + executable accuracy, irrelevance detection, multi-turn state accuracy, tool F1, arg validity · [Leaderboard](https://gorilla.cs.berkeley.edu/leaderboard.html) |
| [ ] **τ²-bench** | 269 core tasks (airline 50 / retail 114–115 / telecom 114) | ~1–3 h parallel (4–10 h serial) | ~2k–6k | 7–22 | pass^k (k=1..4), policy compliance, tool-call accuracy, turns/time/cost per success · [Repo](https://github.com/sierra-research/tau2-bench) |
| [ ] **WebArena-Lite** | 165 | ~1–3 h parallel | ~1.5k–3k | 9–18 | End-state success rate, partial score, steps, failure modes · [Subset](https://github.com/THUDM/VisualAgentBench/tree/main/VAB-WebArena-Lite) |
| [ ] **Mind2Web 2** | 130 long-horizon web tasks | ~1–3 h + judge calls | ~1k–3k | 8–23 | Task success / rubric score, source attribution, judge cost; live web adds variance · [Project](https://osu-nlp-group.github.io/Mind2Web-2) |
| [ ] **AssistantBench** (validation) | 33 public (214 total; 181 hidden test) | ~15–40 min | ~200–600 | 6–18 | Answer accuracy/EM, browse success, citation accuracy, cost/task · [Project](https://assistantbench.github.io/) |
| [ ] **MyPCBench** | 184 (17 apps, 100-step cap) | ~4–12 h parallel VMs | ~4k–8k | 22–43 | Personal-assistant Linux desktop rubric pass rate, apps touched, steps/time, cost/task · [Project](https://mypcbench.com) |
| [ ] **OSWorld 2.0** | 108 long-horizon desktop tasks | ~8–24 h parallel VMs | ~5k–30k | 50–300 | Rubric success, steps, wall time, cost/task; heavy long-horizon workflows · [Repo](https://github.com/xlang-ai/OSWorld-V2) |
| [ ] **LoCoMo** (optional memory) | 10 conversations / ~1,540–1,986 QA | ~2–5 h | ~2k–6k | 1–3 | Accuracy by category, recall@k, tokens/query, latency · [Project](https://snap-research.github.io/locomo/) |
| [ ] **AgentDojo** | 97 tasks + 629 security cases | ~2–8 h parallel | ~4k–14k | 5–15 | Clean utility, attack success rate (ASR), utility under attack, deny/refusal rate · [Repo](https://github.com/ethz-spylab/agentdojo) |

Fast optional smoke checks: **MiniWoB++** (100+ synthetic web tasks, ~15–45 min, ~500–1.5k requests) and **ScreenSpot-v2** (~1,272 GUI grounding targets, ~15–45 min, ~1.3k requests) for deterministic browser/click regressions.

Suggested order: **GAIA + LongMemEval (must)** → Terminal-Bench 2.1 → BFCL v4 / τ²-bench → WebArena-Lite → AssistantBench validation → MyPCBench → Mind2Web 2 → AgentDojo → OSWorld 2.0 (heavy).
