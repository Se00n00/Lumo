/**
 * Observability content for the bottom back panel, styled as a run trace:
 * header with status, a Gantt timeline of the live/last run (one lane per
 * agent run, bars per step), a steps list, plus model/context cards with a
 * segmented usage bar and a context waffle.
 *
 * Contract: pure presentation over app polling state (metrics poll, live
 * run snapshots, agent-island selection) plus Bencho MIT widgets for the
 * context field and agent-turn donut; no fetching except the caller's
 * refresh callback. Step times come from LiveRun startedAt/endedAt.
 */
import { For, Show, createMemo, createSignal } from "solid-js";
import type { JSX } from "solid-js";
import type { Legs, Metrics } from "../api/client.js";
import type { CotRun, RunAgent } from "./chain-of-thought.js";
import { LumoMascot } from "./LumoMascot.js";
import { ContextMeter } from "./bencho/ContextMeter.js";
import { BudgetDonut } from "./bencho/BudgetDonut.js";
import { StackedBars } from "./bencho/StackedBars.js";
import { RadialProgress } from "./goodui/RadialProgress.js";
import { PullGraph } from "./bencho/PullGraph.js";
import { ActivityHeatmap } from "./uiarc/ActivityHeatmap.js";

const KIND_COLORS: Record<string, string> = {
  thought: "#6d5bd0",
  tool: "#4f8ff7",
  handoff: "#d946ef",
  other: "#64748b",
};

type Step = {
  key: string;
  runId: string;
  runTitle: string;
  agent: RunAgent;
  blocked: boolean;
};

/** Clamp a 0..1 fraction for meter math. */
function frac(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

/** Format a token count compactly (124800 -> 124.8k). */
function fmtK(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 1 : 0)}k`;
  return String(Math.round(n));
}

/** Format a millisecond span as seconds (2800 -> "2.8s"). */
function fmtDur(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

/** Colour for one step bar: policy/deny steps read red, kinds carry hues. */
function stepColor(step: Step): string {
  if (step.blocked || step.agent.name === "policy") return "#f87171";
  return KIND_COLORS[step.agent.kind ?? "tool"] ?? "#4f8ff7";
}

/** Flatten a run into ordered steps with stable keys. */
function flattenSteps(run: CotRun | null): Step[] {
  if (!run) return [];
  const out: Step[] = [];
  for (const r of run.runs) {
    const blockedRun = String(r.result ?? "").startsWith("Blocked");
    for (const a of r.agents) {
      out.push({
        key: `${r.id}:${a.id}`,
        runId: r.id,
        runTitle: r.title,
        agent: a,
        blocked: blockedRun && a.kind === "handoff",
      });
    }
  }
  return out;
}

/** Usage meters, counters, live agent activity and pipeline health. */
export function ObservabilityPanel(props: {
  title: string;
  metrics: Metrics | null;
  ctx: { tokens: number; ctx: number; pct: number } | null;
  legs: Legs | null;
  liveRun: CotRun | null;
  busy: boolean;
  activity: string;
  agentId: string;
  agentName: string;
  dark: boolean;
  agentTurns: { name: string; amount: number; hue: string }[];
  hist: { vram: number; gpu: number; cpu: number; ctx: number }[];
  runBars: { label: string; vals: number[] }[];
  chatTokens: number;
  tokenDays: { date: string; count: number }[];
  onRefresh?: () => void;
}): JSX.Element {
  const [hoverKey, setHoverKey] = createSignal("");
  const steps = createMemo(() => flattenSteps(props.liveRun));
  const runStart = createMemo(() => props.liveRun?.startedAt ?? Date.now());
  const runEnd = createMemo(() => props.liveRun?.endedAt ?? Date.now());
  const span = createMemo(() => Math.max(1000, runEnd() - runStart()));

  const ctxTokens = () => props.ctx?.tokens ?? props.metrics?.context.tokens ?? 0;
  const ctxTotal = () => props.ctx?.ctx ?? props.metrics?.context.ctx ?? 0;
  const ctxFrac = () => frac(props.ctx?.pct ?? props.metrics?.context.pct ?? 0);
  /* Bencho ContextMeter kinds: Chat = measured thread estimate (chars/3.5,
     capped at the backend total), System + tools = the remainder. */
  const [ctxStyle, setCtxStyle] = createSignal<"Field" | "Bar">("Bar");
  const ctxKinds = createMemo(() => {
    const usedK = ctxTokens() / 1000;
    const chatK = Math.min(usedK, props.chatTokens / 1000);
    const restK = Math.max(0, usedK - chatK);
    const kinds: { id: string; name: string; k: number }[] = [];
    if (restK > 0) kinds.push({ id: "sys", name: "System + tools", k: restK });
    if (chatK > 0) kinds.push({ id: "chat", name: "Chat", k: chatK });
    return kinds;
  });
  const avgTurn = () => {
    const t = props.metrics?.turns;
    return t && t.done > 0 ? `${(t.total_s / t.done).toFixed(1)}s` : "—";
  };
  const modelLabel = () => props.legs?.model.label ?? props.metrics?.model.label ?? "—";
  const health = () => props.metrics?.health;

  const status = createMemo(() => {
    if (props.busy) return { label: "Running", cls: "bg-sky-400/15 text-sky-300", dot: "bg-sky-400 animate-pulse" };
    const s = props.liveRun?.state;
    if (s === "done") return { label: "Completed", cls: "bg-emerald-400/15 text-emerald-300", dot: "bg-emerald-400" };
    if (s === "stopped") return { label: "Stopped", cls: "bg-red-400/15 text-red-300", dot: "bg-red-400" };
    return { label: "Idle", cls: "bg-white/8 text-white/55", dot: "bg-white/40" };
  });

  /** Bar geometry for one step inside its lane. */
  const barGeom = (step: Step, indexInRun: number, laneCount: number) => {
    const a = step.agent;
    const start = runStart();
    const total = span();
    const fallbackStart = start + (laneCount > 0 ? (indexInRun / laneCount) * total : 0);
    const fallbackEnd = start + (laneCount > 0 ? ((indexInRun + 1) / laneCount) * total : total);
    const s = a.startedAt ?? fallbackStart;
    const e = a.endedAt ?? (a.startedAt ? runEnd() : fallbackEnd);
    const left = Math.min(100, Math.max(0, ((s - start) / total) * 100));
    const width = Math.min(100 - left, Math.max(2.5, ((e - s) / total) * 100));
    return { left, width, durMs: Math.max(0, e - s) };
  };

  const detail = createMemo(() => {
    const all = steps();
    if (all.length === 0) return null;
    const hovered = all.find((s) => s.key === hoverKey());
    if (hovered) return hovered;
    const working = [...all].reverse().find((s) => (s.agent.state ?? "queued") === "working");
    return working ?? all[all.length - 1]!;
  });

  return (
    <div class="space-y-3" data-theme={props.dark ? "dark" : "light"}>
      {/* Header: title, status, meta, refresh */}
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 class="min-w-0 max-w-[16rem] truncate text-[15px] font-semibold text-white/90" title={props.title}>
          {props.title || "Observability"}
        </h3>
        <span class={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold leading-none ${status().cls}`}>
          <span class={`h-1.5 w-1.5 rounded-full ${status().dot}`} />
          {status().label}
        </span>
        <span class="flex flex-wrap items-center gap-x-3 font-mono text-[10.5px] tabular-nums text-white/40">
          <span>{props.metrics?.turns.done ?? 0} turns</span>
          <span>{fmtK(ctxTokens())} tokens</span>
          <span>{props.liveRun ? `${props.liveRun.runs.length} agents` : "0 agents"}</span>
          <span>{props.liveRun ? fmtDur(span()) : "—"}</span>
        </span>
        <span class="ml-auto flex items-center gap-1.5">
          <Show when={props.onRefresh}>
            <button
              type="button"
              onClick={() => props.onRefresh?.()}
              title="Refresh metrics"
              aria-label="Refresh metrics"
              class="rounded-full bg-white/8 px-2.5 py-1 text-[11px] font-medium text-white/75 ring-1 ring-white/10 transition hover:bg-white/15 hover:text-white active:scale-95"
            >
              ↻ Replay
            </button>
          </Show>
        </span>
      </div>

      {/* Timeline */}
      <section class="bp-card p-3.5" aria-label="Run timeline">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-white/50">
          <span class="flex items-center gap-1.5"><span class="h-2 w-3.5 rounded-sm" style={{ background: KIND_COLORS.thought }} />Thinking</span>
          <span class="flex items-center gap-1.5"><span class="h-2 w-3.5 rounded-sm" style={{ background: KIND_COLORS.tool }} />Tool call</span>
          <span class="flex items-center gap-1.5"><span class="h-2 w-3.5 rounded-sm" style={{ background: KIND_COLORS.handoff }} />Handoff</span>
          <span class="flex items-center gap-1.5">
            <span
              class="h-2 w-3.5 rounded-sm"
              style={{ background: "repeating-linear-gradient(45deg, rgba(255,255,255,0.35) 0 2px, transparent 2px 5px)" }}
            />
            Queued
          </span>
          <span class="ml-auto font-mono tabular-nums text-sky-300/90">{props.liveRun ? fmtDur(span()) : ""}</span>
        </div>

        <Show
          when={props.liveRun && steps().length > 0}
          fallback={
            <div class="flex min-h-24 flex-col items-center justify-center gap-2 text-center">
              <span class="bp-status">
                <span class="bp-dot" />
                {props.busy ? "run starting…" : "no run yet"}
              </span>
              <p class="text-[10.5px] text-white/40">Send a message and the agent timeline will stream here.</p>
            </div>
          }
        >
          <div class="relative mt-3">
            <div class="space-y-1.5">
              <For each={props.liveRun!.runs}>
                {(run) => (
                  <div class="flex items-center gap-2.5">
                    <span class="w-24 shrink-0 truncate text-right font-mono text-[10px] text-white/45" title={run.title}>
                      {run.title}
                    </span>
                    <div class="relative h-6 flex-1 overflow-hidden rounded-md bg-white/[0.03]">
                      <For each={run.agents}>
                        {(a, i) => {
                          const step: Step = {
                            key: `${run.id}:${a.id}`,
                            runId: run.id,
                            runTitle: run.title,
                            agent: a,
                            blocked: String(run.result ?? "").startsWith("Blocked") && a.kind === "handoff",
                          };
                          const g = barGeom(step, i(), run.agents.length);
                          const queued = (a.state ?? "queued") === "queued";
                          return (
                            <button
                              type="button"
                              title={`${a.name} — ${a.task ?? ""} (${fmtDur(g.durMs)})`}
                              aria-label={`${a.name} step`}
                              onMouseEnter={() => setHoverKey(step.key)}
                              onFocus={() => setHoverKey(step.key)}
                              class="absolute top-1/2 flex h-4 -translate-y-1/2 items-center overflow-hidden rounded px-1.5 text-left font-mono text-[9px] leading-none text-white/90 transition hover:brightness-125"
                              style={{
                                left: `${g.left}%`,
                                width: `${g.width}%`,
                                background: queued
                                  ? "repeating-linear-gradient(45deg, rgba(255,255,255,0.28) 0 2px, rgba(255,255,255,0.06) 2px 5px)"
                                  : stepColor(step),
                                opacity: (a.state ?? "queued") === "working" ? "1" : "0.82",
                              }}
                            >
                              <span class="truncate">{a.name}</span>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </div>
            <div class="pointer-events-none absolute bottom-0 right-0 top-0 w-px bg-sky-400/80" aria-hidden="true">
              <span class="absolute -left-4 -top-1 rounded bg-sky-500 px-1 py-px font-mono text-[9px] font-semibold leading-none text-white">
                {fmtDur(span())}
              </span>
            </div>
            <div class="mt-1.5 flex pl-[6.5rem]" aria-hidden="true">
              <div class="flex flex-1 justify-between font-mono text-[9px] tabular-nums text-white/30">
                <For each={[0, 25, 50, 75, 100]}>
                  {(t) => <span>{Math.round((span() * t) / 100 / 1000)}s</span>}
                </For>
              </div>
            </div>
          </div>

          <Show when={detail()}>
            {(d) => (
              <div class="mt-3 flex items-center gap-2.5 rounded-xl bg-black/30 px-3 py-2 ring-1 ring-white/8">
                <span class="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: stepColor(d()) }} aria-hidden="true" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[11.5px] font-medium text-white/85">
                    {d().blocked ? "Blocked — " : ""}
                    {d().agent.name}
                    <span class="ml-1.5 font-normal text-white/40">{d().runTitle}</span>
                  </span>
                  <span class="block truncate text-[11px] text-white/50">{d().agent.task || "—"}</span>
                </span>
                <span class="shrink-0 font-mono text-[10.5px] tabular-nums text-white/45">
                  {fmtDur(barGeom(d(), 0, 1).durMs)} · {(d().agent.state ?? "queued")}
                </span>
              </div>
            )}
          </Show>
        </Show>
      </section>

      {/* UIArc activity heatmap (MIT): global token usage by day */}
      <section class="bp-card p-3.5" aria-label="Token usage by day">
        <ActivityHeatmap
          days={props.tokenDays}
          label="Token usage by day across conversations"
          period="tokens in recent conversations (26 weeks)"
          unit={{ one: "token", other: "tokens" }}
        />
        <p class="mt-1 text-[10px] leading-snug text-white/30">
          Estimate: conversation length / 3.5 per token, bucketed by conversation start day.
        </p>
      </section>

      {/* Bencho Pull graph (MIT): balance-style line, pull down to refresh */}
      <section aria-label="Resource graph">
        <PullGraph
          unit="%"
          onRefresh={props.onRefresh}
          series={[
            { key: "cpu", label: "CPU", color: "#34d399", data: props.hist.map((p) => p.cpu) },
            { key: "gpu", label: "GPU", color: "#38bdf8", data: props.hist.map((p) => p.gpu) },
            { key: "vram", label: "VRAM", color: "#a78bfa", data: props.hist.map((p) => p.vram) },
            { key: "ctx", label: "Ctx", color: "#fbbf24", data: props.hist.map((p) => p.ctx) },
          ]}
        />
      </section>

      {/* Bencho stacked bars (MIT): resource mix per poll sample */}
      <section aria-label="Resource mix">
        <StackedBars
          title="Resource mix"
          unit="pct"
          cats={["VRAM", "GPU", "CPU", "Ctx"]}
          bars={props.hist.slice(-20).map((p, i) => ({ label: `#${i + 1}`, vals: [p.vram, p.gpu, p.cpu, p.ctx] }))}
        />
      </section>

      <div class="grid gap-3 lg:grid-cols-2">
        {/* Steps list */}
        <div class="space-y-3">
        <section class="bp-card p-3.5" aria-label="Steps">
          <div class="flex items-center gap-2">
            <span class="rounded-full bg-white/12 px-2.5 py-0.5 text-[11px] font-semibold text-white/85">Steps</span>
            <span class="font-mono text-[10px] tabular-nums text-white/35">{steps().length} total</span>
            <span class="ml-auto flex items-center gap-1.5 font-mono text-[10px] text-white/40">
              <LumoMascot variant={props.agentId} size={16} />
              {props.agentName}
            </span>
          </div>
          <div class="thin-scroll mt-2 max-h-44 space-y-0.5 overflow-y-auto pr-1">
            <Show when={steps().length > 0} fallback={<p class="py-3 text-[11px] text-white/35">No steps yet — the current run's steps will list here.</p>}>
              <For each={steps()}>
                {(s) => (
                  <button
                    type="button"
                    onMouseEnter={() => setHoverKey(s.key)}
                    onFocus={() => setHoverKey(s.key)}
                    class="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left transition hover:bg-white/5"
                    title={`${s.agent.name} — ${s.agent.task ?? ""}`}
                  >
                    <span class="h-2 w-2 shrink-0 rounded-full" style={{ background: stepColor(s) }} aria-hidden="true" />
                    <span class="min-w-0 flex-1">
                      <span class="block truncate font-mono text-[11px] text-white/80">
                        {s.agent.name}
                        <span class="ml-1.5 font-sans text-[10px] text-white/35">{s.runTitle}</span>
                      </span>
                      <span class="block truncate text-[10.5px] text-white/45">{s.agent.task || "—"}</span>
                    </span>
                    <span class={`shrink-0 font-mono text-[10px] tabular-nums ${s.blocked ? "text-red-300/90" : "text-white/40"}`}>
                      {s.blocked ? "blocked" : (s.agent.state ?? "queued")}
                    </span>
                  </button>
                )}
              </For>
            </Show>
          </div>
          <Show when={props.busy}>
            <p class="mt-2 truncate border-t border-white/8 pt-2 text-[11px] text-white/50" title={props.activity}>
              {props.activity || "Working…"}
            </p>
          </Show>
        </section>
        {/* Bencho stacked bars (MIT): step-kind seconds per finished run */}
        <StackedBars bars={props.runBars} title="Run breakdown" unit="s" />
        </div>

        {/* Model + context */}
        <div class="space-y-3">
          <section class="bp-card p-3.5" aria-label="Model usage">
            <div class="flex items-center gap-2">
              <LumoMascot variant={props.agentId} size={20} />
              <p class="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-white/90" title={modelLabel()}>
                {modelLabel()}
              </p>
              <span class="text-[10.5px] text-white/40">{props.busy ? "Running" : props.liveRun?.state === "done" ? "Final answer" : "Idle"}</span>
            </div>
            <div class="mt-3 grid grid-cols-4 gap-3">
              <div class="min-w-0">
                <p class="bp-label">Context</p>
                <p class="mt-1 truncate font-mono text-[13px] tabular-nums text-white/90">{Math.round(ctxFrac() * 100)}%</p>
              </div>
              <div class="min-w-0">
                <p class="bp-label">Tokens</p>
                <p class="mt-1 truncate font-mono text-[13px] tabular-nums text-white/90">{fmtK(ctxTokens())}</p>
              </div>
              <div class="min-w-0">
                <p class="bp-label">Turns</p>
                <p class="mt-1 truncate font-mono text-[13px] tabular-nums text-white/90">{props.metrics?.turns.done ?? 0}</p>
              </div>
              <div class="min-w-0">
                <p class="bp-label">Avg turn</p>
                <p class="mt-1 truncate font-mono text-[13px] tabular-nums text-white/90">{avgTurn()}</p>
              </div>
            </div>
            <Show when={props.metrics} fallback={<p class="mt-2.5 text-[11px] text-white/40">Waiting for backend metrics…</p>}>
              {(m) => (
                <div class="mt-3">
                  <RadialProgress
                    title="Resources"
                    size={150}
                    thickness={11}
                    gap={4}
                    legend="end"
                    rings={[
                      { label: "VRAM", value: m().vram.allocated_mb, max: m().vram.total_mb, color: "#38bdf8", formatValue: (v) => `${Math.round(v)}M` },
                      { label: "RAM", value: m().ram.used_mb, max: m().ram.total_mb, color: "#fbbf24", formatValue: (v) => `${Math.round(v)}M` },
                      { label: "GPU", value: m().gpu_util, max: 100, color: "#34d399", formatValue: (v) => `${Math.round(v)}%` },
                      { label: "CPU", value: m().cpu.percent, max: 100, color: "#a78bfa", formatValue: (v) => `${Math.round(v)}%` },
                    ]}
                  />
                </div>
              )}
            </Show>
          </section>

          {/* Bencho (MIT) widgets: context field + agent-turns donut */}
          <div data-theme={props.dark ? "dark" : "light"} class="space-y-3">
            <div class="mb-2 flex items-center gap-1.5">
              <span class="text-[10px] uppercase tracking-[0.18em] text-white/40">Style</span>
              <For each={["Bar", "Field"] as const}>
                {(s) => (
                  <button
                    type="button"
                    aria-pressed={ctxStyle() === s}
                    onClick={() => setCtxStyle(s)}
                    class={`rounded-full px-2.5 py-1 text-[11px] font-medium transition active:scale-95 ${
                      ctxStyle() === s ? "bg-white/15 text-white" : "text-white/50 hover:bg-white/8 hover:text-white/80"
                    }`}
                  >
                    {s}
                  </button>
                )}
              </For>
              <span class="ml-auto font-mono text-[10px] text-white/30">bencho.dev/blocks/context-meter</span>
            </div>
            <ContextMeter
              kinds={ctxKinds()}
              windowK={Math.max(ctxTotal(), ctxTokens(), 1) / 1000}
              style={ctxStyle()}
              title="Context window"
            />
            <Show when={props.agentTurns.filter((a) => a.amount > 0)}>
              {(cats) => <BudgetDonut cats={cats()} title="Agent turns" />}
            </Show>
          </div>
        </div>
      </div>

      {/* Pipeline + health */}
      <section class="bp-card px-3.5 py-2.5" aria-label="Pipeline and health">
        <div class="flex flex-wrap items-center gap-2">
          <span class="bp-label shrink-0">Pipeline</span>
          <Show when={props.legs} fallback={<span class="text-[11px] text-white/40">waiting for backend legs…</span>}>
            {(l) => (
              <span class="flex flex-wrap items-center gap-1 font-mono text-[10px] leading-none">
                <span class="bp-leg" title="Voice activity detection">{l().legs.vad}</span>
                <span class="text-white/20" aria-hidden="true">→</span>
                <span class="bp-leg" title="Speech to text">{l().legs.stt}</span>
                <span class="text-white/20" aria-hidden="true">→</span>
                <span class="bp-leg bp-leg-model" title="Language model">{l().legs.llm}</span>
                <span class="text-white/20" aria-hidden="true">→</span>
                <span class="bp-leg" title="Text to speech">{l().legs.tts}</span>
              </span>
            )}
          </Show>
          <Show when={health()}>
            {(h) => (
              <span class="ml-auto flex items-center gap-1.5 text-[11px] text-white/50">
                <span class={`h-1.5 w-1.5 rounded-full ${h().agent_loaded ? "bg-emerald-400" : h().warming ? "animate-pulse bg-amber-400" : "bg-red-400"}`} />
                {h().agent_loaded ? "agent loaded" : h().warming ? "warming up" : "agent not loaded"}
                <Show when={h().missing.length > 0}>
                  <span class="text-amber-200/80" title={h().missing.join("\n")}>· {h().missing.length} missing</span>
                </Show>
              </span>
            )}
          </Show>
        </div>
      </section>
    </div>
  );
}
