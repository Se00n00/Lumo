/**
 * Chain-of-thought card styled as a live multi-agent run (Solid port of the
 * affectUI "Multi-Agent Run" component: leads, subagents, status, clock).
 *
 * Contract: `CotRun` is plain JSON so a finished run can be stored in history
 * `role: "cot"`; `ChainOfThoughtThread` also adapts legacy flat `steps`.
 * Data-driven only — no storage, no backend calls. Used by Hero.tsx and
 * app.tsx through a live `LiveRun` tracker.
 */
import { For, Index, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";

export type CotStatus = "complete" | "active" | "pending";

/** Legacy flat step shape kept so older `role: "cot"` history still renders. */
export type CotStepData =
  | { kind: "search"; label: string; status: CotStatus; results: string[] }
  | { kind: "image"; label: string; status: CotStatus; src: string; alt: string; caption: string }
  | { kind: "text"; label: string; status: CotStatus };

export type CotTone = "blue" | "violet" | "amber" | "emerald" | "rose" | "cyan" | "slate";
export type RunAgentState = "queued" | "working" | "done";
export type RunState = "running" | "done" | "stopped";

export type RunAgent = {
  id: string;
  name: string;
  task?: string;
  state?: RunAgentState;
  tone?: CotTone;
  kind?: "thought" | "tool" | "handoff" | "other";
  startedAt?: number;
  endedAt?: number;
  /** Thought text (thought steps only), capped by the live tracker. */
  detail?: string;
};

export type RunLead = {
  id: string;
  name: string;
  tone?: CotTone;
};

export type AgentRun = {
  id: string;
  title: string;
  lead: RunLead;
  agents: RunAgent[];
  result?: string;
};

export type RunStat = {
  label: string;
  value: string;
  icon?: "time" | "finished" | "tokens";
};

export type CotRun = {
  title: string;
  runs: AgentRun[];
  state?: RunState;
  startedAt?: number;
  endedAt?: number;
  stats?: RunStat[];
  height?: number;
};

let cotCardSeq = 0;

/** True for rows that represent reasoning rather than a tool call. */
function agentKind(agent: RunAgent, run: AgentRun): "thought" | "tool" | "handoff" | "other" {
  if (agent.kind) return agent.kind;
  const name = String(agent.name || "").toLowerCase();
  if (name === "thinking" || name === "reasoning" || name === "thought" || name === "think") return "thought";
  if (name === "policy") return "other";
  const lead = String(run.lead?.name || "").toLowerCase();
  if (lead && name === lead) return "handoff";
  return "tool";
}

/** Count label with singular/plural noun (3 tools, 1 tool). */
function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const TONES: CotTone[] = ["blue", "violet", "amber", "emerald", "rose", "cyan"];
const TONE_BY_KEY: [string, CotTone][] = [
  ["browser", "blue"],
  ["search", "blue"],
  ["open", "blue"],
  ["web", "blue"],
  ["plan", "violet"],
  ["think", "violet"],
  ["todo", "violet"],
  ["shell", "emerald"],
  ["command", "emerald"],
  ["grep", "emerald"],
  ["python", "emerald"],
  ["computer", "amber"],
  ["screen", "amber"],
  ["click", "amber"],
  ["write", "cyan"],
  ["read", "cyan"],
  ["file", "cyan"],
];

/** Stable visual tone for an agent or lead, derived from its name. */
export function toneFor(name: string, given?: CotTone): CotTone {
  if (given) return given;
  const key = String(name || "").toLowerCase();
  for (const [needle, tone] of TONE_BY_KEY) {
    if (key.includes(needle)) return tone;
  }
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return TONES[hash % TONES.length]!;
}

/** First glyph shown inside an agent's avatar circle. */
function glyphFor(name: string): string {
  const match = String(name || "").trim().match(/[\p{L}\p{N}]/u);
  return match ? match[0].toUpperCase() : "A";
}

/** Format a duration the way the run footer shows it (4.0s, 1m 05s). */
export function formatRunTime(ms: number): string {
  const safe = Math.max(0, ms);
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)}s`;
  const mins = Math.floor(safe / 60_000);
  const secs = Math.floor((safe % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

/** Adapter: render an old flat chain-of-thought step list as one run. */
export function runFromSteps(steps: CotStepData[], title = "Chain of thought"): CotRun {
  const agents: RunAgent[] = steps.map((step, index) => ({
    id: `legacy-${index}`,
    name: step.kind === "search" ? "search" : step.kind === "image" ? "vision" : "reasoning",
    task: step.label,
    state: step.status === "complete" ? "done" : step.status === "active" ? "working" : "queued",
    kind: step.kind === "text" ? "thought" : "tool",
  }));
  return {
    title,
    state: agents.some((agent) => agent.state === "working") ? "running" : "done",
    runs: [
      {
        id: "legacy",
        title: "Reasoning",
        lead: { id: "agent", name: "agent", tone: "violet" },
        agents,
      },
    ],
  };
}

/** Parse one stored `role: "cot"` message into a run, or null when invalid. */
export function parseCotJson(text: string): CotRun | null {
  try {
    const parsed = JSON.parse(text) as CotRun | CotStepData[];
    if (Array.isArray(parsed)) return parsed.length > 0 ? runFromSteps(parsed) : null;
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.runs)) {
      return parsed.runs.length > 0 || parsed.title ? parsed : null;
    }
  } catch {
    /* not a run payload — caller falls back to a system line */
  }
  return null;
}

function ChevronIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function CheckIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

function ClockIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="5.6" />
      <path d="M8 4.8V8l2.2 1.4" />
    </svg>
  );
}

function FinishedIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="5.6" />
      <path d="M5.4 8.2l1.8 1.8 3.4-3.9" />
    </svg>
  );
}

function TokensIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <ellipse cx="8" cy="4.2" rx="4.6" ry="2" />
      <path d="M3.4 4.2v3.6c0 1.1 2.1 2 4.6 2s4.6-.9 4.6-2V4.2" />
      <path d="M3.4 7.8v3.6c0 1.1 2.1 2 4.6 2s4.6-.9 4.6-2V7.8" />
    </svg>
  );
}

const TONE_HEX: Record<CotTone, string> = {
  blue: "#60a5fa", violet: "#a78bfa", amber: "#fbbf24", emerald: "#34d399",
  rose: "#fb7185", cyan: "#22d3ee", slate: "#94a3b8",
};

/** Per-action glyph (lucide-style paths) for thought/tool steps in both CoTs. */
export function ActionIcon(props: { name: string; kind?: RunAgent["kind"]; tone?: CotTone; class?: string }): JSX.Element {
  const n = String(props.name || "").toLowerCase();
  const glyph = (): JSX.Element => {
    if (props.kind === "thought" || ["thinking", "reasoning", "thought", "think"].includes(n)) {
      return (<><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" /><path d="M9 18h6" /><path d="M10 22h4" /></>);
    }
    if (n === "write_todos" || n.includes("todo")) {
      return (<><path d="m3 17 2 2 4-4" /><path d="m3 7 2 2 4-4" /><path d="M13 6h8" /><path d="M13 12h8" /><path d="M13 18h8" /></>);
    }
    if (n === "bash" || n === "python_exec" || n === "exec" || n === "execute") {
      return (<><path d="M4 17l6-6-6-6" /><path d="M12 19h8" /></>);
    }
    if (n === "write" || n === "edit" || n === "write_file" || n === "edit_file") {
      return <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />;
    }
    if (n === "move" || n === "move_file") {
      return (<><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>);
    }
    if (n === "delete" || n === "delete_file") {
      return (<><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /></>);
    }
    if (n === "grep" || n === "websearch" || n === "web_search" || n === "search_web" || n === "searxng") {
      return (<><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></>);
    }
    if (n === "read" || n === "read_file" || n === "list" || n === "ls" || n === "glob" || n === "search_files") {
      return (<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M9 13h6" /><path d="M9 17h6" /></>);
    }
    if (n === "webfetch" || n === "fetch" || n === "open_url" || n === "extract_page") {
      return (<><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>);
    }
    if (n === "download_file") {
      return (<><path d="M12 3v11" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></>);
    }
    if (n === "browser_click" || n === "click") {
      return <path d="M4 3l7.5 17 2.6-7.4L21.5 10z" fill="currentColor" stroke="none" />;
    }
    if (n === "browser_type" || n === "type_text") {
      return (<><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></>);
    }
    if (n === "press_key") {
      return <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3" />;
    }
    if (n === "scroll" || n === "browser_scroll") {
      return (<><path d="m8 9 4-4 4 4" /><path d="m8 15 4 4 4-4" /></>);
    }
    if (n === "screenshot") {
      return (<><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></>);
    }
    if (n === "get_active_window" || n === "list_windows" || n === "open_app") {
      return (<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M2 8h20" /><circle cx="6" cy="6" r="0.6" fill="currentColor" /><circle cx="9.5" cy="6" r="0.6" fill="currentColor" /></>);
    }
    if (n === "skill" || n === "search_skills") {
      return (<><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" /></>);
    }
    if (n === "question") {
      return <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z" />;
    }
    if (n === "task" || props.kind === "handoff" || n.includes("subagent")) {
      return (<><path d="M12 8V4" /><circle cx="12" cy="3" r="1.3" fill="currentColor" stroke="none" /><rect x="4" y="8" width="16" height="12" rx="3" /><circle cx="9.5" cy="14" r="1.1" fill="currentColor" stroke="none" /><circle cx="14.5" cy="14" r="1.1" fill="currentColor" stroke="none" /></>);
    }
    if (n === "policy") {
      return <path d="M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10z" />;
    }
    if (n.includes("search")) return (<><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></>);
    if (n.includes("browser") || n.includes("web")) {
      return (<><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>);
    }
    if (n.includes("window") || n.includes("app")) {
      return (<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M2 8h20" /></>);
    }
    if (n.includes("todo")) {
      return (<><path d="m3 17 2 2 4-4" /><path d="m3 7 2 2 4-4" /><path d="M13 6h8" /><path d="M13 12h8" /><path d="M13 18h8" /></>);
    }
    if (n.includes("skill")) {
      return <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />;
    }
    if (n.includes("click")) return <path d="M4 3l7.5 17 2.6-7.4L21.5 10z" fill="currentColor" stroke="none" />;
    if (n.includes("download")) return (<><path d="M12 3v11" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></>);
    if (n.includes("scroll")) return (<><path d="m8 9 4-4 4 4" /><path d="m8 15 4 4 4-4" /></>);
    if (n.includes("shot") || n.includes("screen")) {
      return (<><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></>);
    }
    return <path d="M14.7 6.3a4.5 4.5 0 0 0-6 6L3 18l3 3 5.7-5.7a4.5 4.5 0 0 0 6-6L14 13l-3-3 3.7-3.7z" />;
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      class={props.class ?? "h-4 w-4"}
      style={{ color: TONE_HEX[toneFor(props.name, props.tone)] }}
      aria-hidden="true"
    >
      {glyph()}
    </svg>
  );
}

function StatIcon(props: { kind: "time" | "finished" | "tokens" }): JSX.Element {
  return (
    <Show when={props.kind === "time"} fallback={<Show when={props.kind === "finished"} fallback={<TokensIcon />}><FinishedIcon /></Show>}>
      <ClockIcon />
    </Show>
  );
}

/** Small avatar circle: tinted initials stand in for model/agent logos. */
function AgentAvatar(props: { name: string; tone?: CotTone; size: "lead" | "agent" }): JSX.Element {
  const tone = () => toneFor(props.name, props.tone);
  return (
    <span class="cot-avatar" data-tone={tone()} data-size={props.size} aria-hidden="true">
      {glyphFor(props.name)}
    </span>
  );
}

/** Right-hand status mark: spinner, check, stop mark or hollow queue dot. */
function StatusMark(props: { state: RunAgentState; stopped: boolean }): JSX.Element {
  const done = () => props.state === "done";
  const working = () => props.state === "working" && !props.stopped;
  return (
    <span class="cot-status" aria-hidden="true">
      <Show when={done()}>
        <span class="cot-check">
          <CheckIcon />
        </span>
      </Show>
      <Show when={working()}>
        <span class="cot-spinner" />
      </Show>
      <Show when={props.stopped && props.state === "working"}>
        <span class="cot-stopmark">
          <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
            <rect x="2.5" y="2.5" width="7" height="7" rx="1.4" />
          </svg>
        </span>
      </Show>
      <Show when={props.state === "queued"}>
        <span class="cot-queue" />
      </Show>
    </span>
  );
}

function statusWord(state: RunAgentState, stopped: boolean): string {
  if (state === "done") return "done";
  if (state === "working") return stopped ? "stopped" : "at work";
  return "queued";
}

/** One lead block: foldable header + its subagent rows on the tree rail. */
function LeadBlock(props: { run: AgentRun; index: number; state: RunState; open: boolean; onToggle: () => void }): JSX.Element {
  const run = () => props.run;
  const visibleAgents = () => run().agents.filter((agent) => agentKind(agent, run()) !== "thought");
  const leadDone = () => run().agents.length > 0 && run().agents.every((agent) => (agent.state ?? "queued") === "done");
  const working = () => run().agents.filter((agent) => (agent.state ?? "queued") === "working").length;
  const showPill = () => props.state === "running" && working() > 0;
  const subtitle = () =>
    run().result && leadDone()
      ? run().result
      : `${run().lead.name} leads ${plural(visibleAgents().length, "subagent", "subagents")}`;
  const kidsId = () => `cot-kids-${run().id}`;
  return (
    <div class="cot-lead-block" style={`--lead-index:${props.index};margin-left:${props.index > 0 ? "28px" : "0"}`}>
      <button
        type="button"
        class="cot-lead-btn"
        aria-expanded={props.open}
        aria-controls={kidsId()}
        onClick={props.onToggle}
      >
        <AgentAvatar name={run().lead.name} tone={run().lead.tone} size="lead" />
        <span class="cot-lead-text">
          <span class="cot-lead-title" title={run().title}>
            {run().title}
          </span>
          <span class="cot-lead-sub">
            <span class="cot-lead-sub-text" title={subtitle()}>
              {subtitle()}
            </span>
            <Show when={showPill()}>
              <span class="cot-lead-pill">{working()} at work</span>
            </Show>
          </span>
        </span>
        <span class={`cot-chev ${props.open ? "is-open" : ""}`}>
          <ChevronIcon />
        </span>
      </button>
      <Show when={props.open}>
        <ul class="cot-kids" id={kidsId()} role="list">
          <Index each={run().agents}>
            {(agent, i) => {
              const a = () => agent();
              const st = () => a().state ?? "queued";
              const stopped = () => props.state === "stopped";
              const isThought = () => agentKind(a(), run()) === "thought";
              const shownTask = () => (isThought() ? (a().detail ?? a().task) : a().task);
              return (
                <li
                  class="cot-agent"
                  style={`--i:${i}`}
                  data-state={st() === "working" && stopped() ? "stopped" : st()}
                  role="listitem"
                  aria-label={`${isThought() ? "Thinking" : a().name}, ${statusWord(st(), stopped())}: ${a().task ?? "task"}`}
                >
                  <span class="cot-agent-main">
                    <span class="cot-avatar" data-tone={toneFor(a().name, a().tone)} data-size="agent" aria-hidden="true">
                      <ActionIcon name={a().name} kind={a().kind} class="h-3.5 w-3.5" />
                    </span>
                    <span class="cot-agent-name" title={isThought() ? "Thinking" : a().name}>
                      {isThought() ? "Thinking" : a().name}
                    </span>
                    <Show when={shownTask()}>
                      <span class="cot-task line-clamp-2" title={shownTask()}>
                        {shownTask()}
                      </span>
                    </Show>
                  </span>
                  <StatusMark state={st()} stopped={stopped()} />
                </li>
              );
            }}
          </Index>
        </ul>
      </Show>
    </div>
  );
}

/** The multi-agent run card: header, foldable lead list, stats and controls. */
export function MultiAgentRun(props: { data: CotRun; onStop?: () => void; onRestart?: () => void; collapseSignal?: number }): JSX.Element {
  const mountAt = Date.now();
  const [localState, setLocalState] = createSignal<RunState | null>(null);
  const [startedAt, setStartedAt] = createSignal<number | undefined>(props.data.startedAt);
  const [endedAt, setEndedAt] = createSignal<number | undefined>(props.data.endedAt);
  const [clock, setClock] = createSignal(Date.now());
  const [folded, setFolded] = createSignal<Record<string, boolean>>({});
  const [collapsed, setCollapsed] = createSignal(props.data.state === "done");
  const [follow, setFollow] = createSignal(true);
  const [overflowing, setOverflowing] = createSignal(false);
  const [atBottom, setAtBottom] = createSignal(true);
  const cardId = ++cotCardSeq;
  let listEl: HTMLDivElement | undefined;
  let followUntil = 0;
  let mounted = false;

  const data = () => props.data;
  const state = (): RunState => localState() ?? data().state ?? "running";
  const runs = () => data().runs;
  const allAgents = () => runs().flatMap((run) => run.agents);
  const totalAgents = () => allAgents().length;
  const workingAgents = () => allAgents().filter((agent) => (agent.state ?? "queued") === "working").length;
  const doneAgents = () => allAgents().filter((agent) => (agent.state ?? "queued") === "done").length;
  const kindCount = (kind: "thought" | "tool") => runs().reduce((sum, run) => sum + run.agents.filter((agent) => agentKind(agent, run) === kind).length, 0);
  const thoughtCount = () => kindCount("thought");
  const toolCount = () => kindCount("tool");
  const runStart = () => startedAt() ?? mountAt;
  const elapsedMs = () => {
    const end = state() === "running" ? Math.max(clock(), runStart()) : endedAt() ?? clock();
    return Math.max(0, end - runStart());
  };
  const subtitle = () =>
    `${plural(runs().length, "agent", "agents")} with ${plural(totalAgents(), "subagent", "subagents")} · ${plural(thoughtCount(), "thought", "thoughts")} · ${plural(toolCount(), "tool", "tools")}`;
  const pillLabel = () => {
    if (state() === "done") return "Done";
    if (state() === "stopped") return "Stopped";
    return workingAgents() > 0 ? `${workingAgents()} at work` : "Running";
  };
  const stats = () => {
    const rows: { key: string; label: string; value: string; kind: "time" | "finished" | "tokens" }[] = [
      { key: "time", label: "Time", value: formatRunTime(elapsedMs()), kind: "time" },
      { key: "finished", label: "Finished", value: `${doneAgents()}/${totalAgents()}`, kind: "finished" },
    ];
    for (const stat of data().stats ?? []) {
      const kind = stat.icon ?? (/token/i.test(stat.label) ? "tokens" : /time/i.test(stat.label) ? "time" : /finish|done/i.test(stat.label) ? "finished" : "tokens");
      rows.push({ key: `custom-${stat.label}`, label: stat.label, value: stat.value, kind });
    }
    return rows;
  };
  const listHeight = () => Math.max(120, data().height ?? 336);

  createEffect(() => {
    const next = props.data;
    if (localState() !== null) return;
    setStartedAt(next.startedAt);
    setEndedAt(next.endedAt);
  });

  createEffect(() => {
    if (state() !== "running") return;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 100);
    onCleanup(() => window.clearInterval(timer));
  });

  const nearBottom = () => {
    if (!listEl) return true;
    return listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight <= 16;
  };

  const measureOverflow = () => {
    if (!listEl) return;
    setOverflowing(listEl.scrollHeight > listEl.clientHeight + 2);
    setAtBottom(nearBottom());
  };

  const glideToEnd = () => {
    if (!listEl) return;
    followUntil = performance.now() + 500;
    setAtBottom(true);
    listEl.scrollTo({ top: listEl.scrollHeight, behavior: "smooth" });
  };

  createEffect(() => {
    // Track the newest work so the list keeps following while content grows.
    totalAgents();
    workingAgents();
    runs().length;
    state();
    collapsed();
    if (!mounted) return;
    requestAnimationFrame(() => {
      measureOverflow();
      if (!collapsed() && state() === "running" && follow()) glideToEnd();
    });
  });

  onMount(() => {
    mounted = true;
    measureOverflow();
    if (typeof ResizeObserver === "undefined" || !listEl) return;
    const observer = new ResizeObserver(() => measureOverflow());
    observer.observe(listEl);
    onCleanup(() => observer.disconnect());
  });

  const onListScroll = () => {
    if (!listEl || performance.now() < followUntil) return;
    const bottom = nearBottom();
    setAtBottom(bottom);
    setFollow(bottom);
  };

  const jumpToNewest = () => {
    setFollow(true);
    if (!listEl) return;
    followUntil = performance.now() + 500;
    setAtBottom(true);
    listEl.scrollTo({ top: listEl.scrollHeight, behavior: "smooth" });
  };

  const toggleRun = (id: string) => {
    setFolded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  let lastState: RunState | null = null;
  createEffect(() => {
    const next = state();
    if (lastState !== null && lastState !== "done" && next === "done") setCollapsed(true);
    lastState = next;
  });

  // A live run folds as soon as the agent starts speaking, while tools can
  // still be marked running until the final chat event closes the turn.
  createEffect(() => {
    if (props.collapseSignal && props.collapseSignal > 0) setCollapsed(true);
  });

  const stopRun = () => {
    setEndedAt(Date.now());
    setLocalState("stopped");
    props.onStop?.();
  };

  const restartRun = () => {
    setStartedAt(Date.now());
    setEndedAt(undefined);
    setClock(Date.now());
    setFollow(true);
    setAtBottom(true);
    setCollapsed(false);
    setLocalState("running");
    props.onRestart?.();
  };

  return (
    <section class="cot-card" classList={{ "is-collapsed": collapsed() }} aria-label={goalTitle(data())}>
      <header class="cot-head">
        <button
          type="button"
          class="cot-head-toggle"
          aria-expanded={!collapsed()}
          aria-controls={`cot-body-${cardId}`}
          title={collapsed() ? "Expand chain of thought" : "Collapse chain of thought"}
          onClick={() => setCollapsed((v) => !v)}
        >
          <span class="cot-head-text">
            <span class="cot-title" title={goalTitle(data())}>
              {goalTitle(data())}
            </span>
            <span class="cot-sub">{subtitle()}</span>
          </span>
          <span class={`cot-head-chev ${collapsed() ? "" : "is-open"}`}>
            <ChevronIcon />
          </span>
        </button>
        <span class="cot-pill" data-kind={state()}>
          <Show when={state() === "running"}>
            <span class="cot-pill-spinner" aria-hidden="true" />
          </Show>
          <span>{pillLabel()}</span>
        </span>
      </header>

      <div id={`cot-body-${cardId}`} class="cot-body" classList={{ "is-collapsed": collapsed() }}>
      <div class="cot-list-wrap">
        <div
          class="cot-list"
          ref={listEl}
          style={{ height: `${listHeight()}px` }}
          tabIndex={0}
          role="region"
          aria-label={`${data().title} agents`}
          onScroll={onListScroll}
          onFocusIn={() => setFollow(false)}
          onWheel={() => {
            followUntil = 0;
          }}
          onTouchMove={() => {
            followUntil = 0;
          }}
        >
          <Index each={runs()}>
            {(run, i) => (
              <LeadBlock
                run={run()}
                index={i}
                state={state()}
                open={!folded()[run().id]}
                onToggle={() => toggleRun(run().id)}
              />
            )}
          </Index>
        </div>
        <Show when={!follow() && !atBottom() && overflowing()}>
          <button type="button" class="cot-jump" aria-label="Jump to newest agents" title="Jump to newest agents" onClick={jumpToNewest}>
            <ChevronIcon />
          </button>
        </Show>
      </div>
      </div>

      <footer class="cot-foot">
        <div class="cot-stats">
          <For each={stats()}>
            {(stat) => (
              <div class="cot-stat">
                <span class="cot-stat-label">
                  <StatIcon kind={stat.kind} />
                  <span>{stat.label}</span>
                </span>
                <span class="cot-stat-value">{stat.value}</span>
              </div>
            )}
          </For>
        </div>
        <Show when={state() === "running"}>
          <button type="button" class="cot-btn" onClick={stopRun}>
            Stop
          </button>
        </Show>
        <Show when={state() !== "running"}>
          <button type="button" class="cot-btn" onClick={restartRun}>
            Run again
          </button>
        </Show>
      </footer>
    </section>
  );
}

/** True when a run needs the full multi-agent card (todos or handoffs). */
export function isComplexRun(run: CotRun): boolean {
  if (run.runs.length > 1) return true;
  return run.runs.some((r) =>
    r.agents.some((a) => a.kind === "handoff" || a.name === "write_todos" || a.name === "task"),
  );
}

/** Global action the agent set out to do: first todo, else first handoff, else prompt. */
export function goalTitle(run: CotRun): string {
  for (const r of run.runs) {
    for (const a of r.agents) {
      if (a.name === "write_todos" && a.task) {
        const m = a.task.match(/"content"\s*:\s*"([^"]+)"/);
        const t = (m?.[1] ?? a.task.split("·")[0] ?? "").trim();
        if (t && !t.startsWith("[") && !t.startsWith("{")) return t;
        if (m?.[1]) return m[1].trim();
      }
    }
  }
  const handoff = run.runs.flatMap((r) => r.agents).find((a) => a.kind === "handoff" && a.task?.trim());
  return handoff?.task?.trim() || run.title;
}

function XIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

/** Status glyph for a trace line: spinner / check / x / clock by state. */
function TraceGlyph(props: { state: RunAgentState; blocked: boolean }): JSX.Element {
  return (
    <span class="flex h-[18px] w-[22px] shrink-0 items-center justify-center" aria-hidden="true">
      <Show
        when={props.blocked}
        fallback={
          <Show
            when={props.state === "working"}
            fallback={
              <Show when={props.state === "done"} fallback={<span class="h-[18px] w-[18px] text-white/35 [&>svg]:h-full [&>svg]:w-full"><ClockIcon /></span>}>
                <span class="h-[18px] w-[18px] text-emerald-400 [&>svg]:h-full [&>svg]:w-full"><CheckIcon /></span>
              </Show>
            }
          >
            <span class="cot-spinner" />
          </Show>
        }
      >
        <span class="h-[16px] w-[16px] text-red-400 [&>svg]:h-full [&>svg]:w-full"><XIcon /></span>
      </Show>
    </span>
  );
}

/** Hostnames scraped from a step's task text, for search-result badges. */
function hostBadges(task: string | undefined): string[] {
  if (!task) return [];
  const found = [...task.matchAll(/https?:\/\/([^/\s)"']+)/g)].map((m) => m[1]!);
  return [...new Set(found)].slice(0, 4);
}

/**
 * Trace-style summary for normal conversations (shadcn Trace pattern):
 * one summary line ("Worked in N steps") expanding into step lines,
 * thoughts shown. Complex/todo runs keep the full MultiAgentRun card.
 */
export function TraceSummary(props: { run: CotRun; onStop?: () => void; collapseSignal?: number }): JSX.Element {
  const [userOpen, setUserOpen] = createSignal<boolean | undefined>(undefined);
  const steps = createMemo(() =>
    props.run.runs.flatMap((r) => r.agents.map((a) => ({ a, run: r }))),
  );
  const running = createMemo(
    () => props.run.state === "running" || steps().some((s) => (s.a.state ?? "queued") === "working"),
  );
  const isBlocked = (a: RunAgent, r: AgentRun) =>
    a.name === "policy" || (String(r.result ?? "").startsWith("Blocked") && a.kind === "handoff");
  const failed = createMemo(() => steps().filter((s) => isBlocked(s.a, s.run)).length);
  const thinkingNow = createMemo(() =>
    steps().some((s) => (s.a.state ?? "queued") === "working" && agentKind(s.a, s.run) === "thought"),
  );
  const open = createMemo(() => userOpen() ?? running());
  const title = createMemo(() => {
    if (running()) return thinkingNow() ? "Thinking" : "Working";
    const n = steps().length;
    const noun = n === 1 ? "step" : "steps";
    return failed() > 0 ? `Failed in ${n} ${noun}` : `Worked in ${n} ${noun}`;
  });

  createEffect(() => {
    if (props.collapseSignal && props.collapseSignal > 0) setUserOpen(false);
  });

  const stepTitle = (a: RunAgent, r: AgentRun): string => {
    if (isBlocked(a, r)) return `Blocked: ${a.task ?? a.name}`;
    if (agentKind(a, r) === "thought") return (a.state ?? "queued") === "working" ? "Thinking" : "Thought";
    return a.task ? `${a.name} — ${a.task}` : a.name;
  };

  return (
    <div class="trace-summary px-1 py-0.5" aria-label={props.run.title}>
      <div class="flex w-full items-center gap-2">
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={open()}
          onClick={() => setUserOpen(!open())}
        >
          <TraceGlyph state={failed() > 0 && !running() ? "done" : running() ? "working" : "done"} blocked={failed() > 0 && !running()} />
          <span class="truncate text-sm font-medium text-white/85">{title()}</span>
          <span class={`ml-auto shrink-0 text-white/40 transition-transform duration-300 ${open() ? "rotate-180" : ""}`}>
            <span class="block h-4 w-4 [&>svg]:h-full [&>svg]:w-full"><ChevronIcon /></span>
          </span>
        </button>
        <Show when={running() && props.onStop}>
          <button
            type="button"
            class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-red-500/90 text-white transition hover:bg-red-500 active:scale-95"
            aria-label="Stop the running turn"
            title="Stop the running turn"
            onClick={(e) => { e.stopPropagation(); props.onStop?.(); }}
          >
            <svg viewBox="0 0 20 20" class="h-3 w-3" fill="currentColor" aria-hidden="true">
              <rect x="5" y="5" width="10" height="10" rx="2" />
            </svg>
          </button>
        </Show>
      </div>
      <div
        style={{
          display: "grid",
          "grid-template-rows": open() ? "1fr" : "0fr",
          transition: "grid-template-rows 350ms cubic-bezier(0.22,1,0.36,1)",
        }}
      >
        <div class="min-h-0 overflow-hidden">
          <div class="relative ml-[10px] space-y-1.5 border-l border-white/10 py-2 pl-4">
            <For each={steps()}>
              {(s) => {
                const a = () => s.a;
                const blocked = () => isBlocked(a(), s.run);
                const dur = () => (a().startedAt && a().endedAt ? formatRunTime(a().endedAt! - a().startedAt!) : "");
                return (
                  <div class="flex items-start gap-2">
                    <span class="relative -ml-[25px] flex h-[18px] w-[22px] shrink-0 items-center justify-center">
                      <Show
                        when={blocked()}
                        fallback={
                          <ActionIcon
                            name={a().name}
                            kind={a().kind}
                            class={`h-4 w-4 ${(a().state ?? "queued") === "working" ? "animate-pulse" : (a().state ?? "queued") === "queued" ? "opacity-40" : ""}`}
                          />
                        }
                      >
                        <span class="h-4 w-4 text-red-400 [&>svg]:h-full [&>svg]:w-full"><XIcon /></span>
                      </Show>
                    </span>
                    <span class="min-w-0 flex-1">
                      <span
                        class={`block truncate text-[13px] leading-snug ${blocked() ? "text-red-300/90" : "text-white/75"}`}
                        title={stepTitle(a(), s.run)}
                      >
                        {stepTitle(a(), s.run)}
                      </span>
                      <Show when={a().detail && agentKind(a(), s.run) === "thought"}>
                        <span class="mt-0.5 block whitespace-pre-wrap break-words text-[12px] leading-snug text-white/45 line-clamp-4">
                          {a().detail}
                        </span>
                      </Show>
                      <Show when={hostBadges(a().task).length > 0}>
                        <span class="mt-1 flex flex-wrap gap-1.5">
                          <For each={hostBadges(a().task)}>
                            {(host) => (
                              <span class="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/70">{host}</span>
                            )}
                          </For>
                        </span>
                      </Show>
                    </span>
                    <Show when={dur()}>
                      <span class="shrink-0 font-mono text-[10px] tabular-nums text-white/35">{dur()}</span>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Chain-of-thought transcript entry: accepts a run or legacy flat steps. */
export function ChainOfThoughtThread(props: {
  run?: CotRun;
  steps?: CotStepData[];
  onStop?: () => void;
  onRestart?: () => void;
  collapseSignal?: number;
}): JSX.Element {
  const data = createMemo(() => props.run ?? (props.steps && props.steps.length > 0 ? runFromSteps(props.steps) : null));
  return (
    <Show when={data()}>
      {(run) => (
        <Show
          when={isComplexRun(run())}
          fallback={<TraceSummary run={run()} onStop={props.onStop} collapseSignal={props.collapseSignal} />}
        >
          <MultiAgentRun data={run()} onStop={props.onStop} onRestart={props.onRestart} collapseSignal={props.collapseSignal} />
        </Show>
      )}
    </Show>
  );
}
