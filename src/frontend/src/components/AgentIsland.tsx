/**
 * Dynamic island for per-thread agent selection.
 *
 * Contract: before a thread's first turn the island sits top-center expanded
 * (every agent mascot, most-used first) so the user can pick this thread's
 * agent; every mascot is the same Lumo bot in a different version, and
 * hovering one tells what it does. Once the conversation starts it collapses
 * to the top-right showing only the active mascot, and while a turn executes
 * it shows the live activity there. Selection/usage persist in localStorage;
 * the roster mirrors the backend specialists in src/agent/long_running.
 */
import { For, Show, createMemo } from "solid-js";
import { LumoMascot } from "./LumoMascot.js";

export type ThreadAgent = {
  id: string;
  name: string;
  color: string;
  blurb: string;
  skills: string[];
  specialist: string;
};

export type RankedAgent = ThreadAgent & { uses: number };

export const THREAD_AGENTS: ThreadAgent[] = [
  {
    id: "planner",
    name: "Lumo",
    color: "#8b5cf6",
    blurb: "Plans, delegates specialists, and chats",
    skills: ["plan", "delegate via task", "chat"],
    specialist: "",
  },
  {
    id: "shell-use",
    name: "Shell",
    color: "#10b981",
    blurb: "Terminal, files and Python on this machine",
    skills: ["bash", "python_exec", "read/write/edit", "grep/glob", "move/delete"],
    specialist: "shell-use",
  },
  {
    id: "browser-use",
    name: "Browser",
    color: "#f59e0b",
    blurb: "Searches and operates the web",
    skills: ["websearch", "webfetch", "open_url", "browser click/type", "download_file"],
    specialist: "browser-use",
  },
  {
    id: "computer-use",
    name: "Computer",
    color: "#38bdf8",
    blurb: "Drives the desktop GUI",
    skills: ["screenshot", "click", "type_text", "press_key", "scroll", "open_app"],
    specialist: "computer-use",
  },
];

const USAGE_KEY = "lumo.agents.usage";
const threadKey = (sid: string) => `lumo.agents.thread.${sid}`;

/** Agent lookup by id; unknown ids fall back to the planner. */
export function agentById(id: string): ThreadAgent {
  return THREAD_AGENTS.find((a) => a.id === id) ?? THREAD_AGENTS[0]!;
}

/** Safe localStorage reads that never throw in restricted webviews. */
function readLocal(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Safe localStorage writes that never throw in restricted webviews. */
function writeLocal(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage unavailable — selection stays in memory for this run */
  }
}

/** Per-thread agent choice plus cross-thread usage ranking. */
export class ThreadAgentStore {
  /** Turn counts per agent id, most-used first when sorted. */
  static usage(): Record<string, number> {
    try {
      const raw = JSON.parse(readLocal(USAGE_KEY) || "{}") as Record<string, unknown>;
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) out[k] = Math.floor(n);
      }
      return out;
    } catch {
      return {};
    }
  }

  /** Roster ranked by use count (ties keep roster order). */
  static sorted(): RankedAgent[] {
    const uses = ThreadAgentStore.usage();
    return THREAD_AGENTS.map((a, i) => ({ ...a, uses: uses[a.id] ?? 0, _i: i } as RankedAgent & { _i: number }))
      .sort((x, y) => y.uses - x.uses || x._i - y._i)
      .map(({ _i, ...a }) => a as RankedAgent);
  }

  /** The most-used agent — the default for a fresh thread. */
  static topUsed(): ThreadAgent {
    return agentById(ThreadAgentStore.sorted()[0]?.id ?? "planner");
  }

  /** Saved agent for one thread, else the top-used agent. */
  static agentForThread(sid: string): ThreadAgent {
    const saved = readLocal(threadKey(sid)).trim();
    if (saved && THREAD_AGENTS.some((a) => a.id === saved)) return agentById(saved);
    return ThreadAgentStore.topUsed();
  }

  /** Persist the agent chosen for one thread before its first turn. */
  static selectForThread(sid: string, id: string): void {
    if (THREAD_AGENTS.some((a) => a.id === id)) writeLocal(threadKey(sid), id);
  }

  /** Count one executed turn for an agent (drives top-used ordering). */
  static recordUse(id: string): void {
    if (!THREAD_AGENTS.some((a) => a.id === id)) return;
    const uses = ThreadAgentStore.usage();
    uses[id] = (uses[id] ?? 0) + 1;
    writeLocal(USAGE_KEY, JSON.stringify(uses));
  }
}

/** One Lumo-bot button in the expanded island roster; hover explains it. */
function MascotButton(props: {
  agent: RankedAgent;
  active: boolean;
  topUsed: boolean;
  onSelect: (id: string) => void;
}) {
  const a = props.agent;
  return (
    <button
      type="button"
      aria-pressed={props.active}
      aria-label={`${a.name} agent${props.topUsed ? " (top used)" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        props.onSelect(a.id);
      }}
      class={`group relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-all duration-300 hover:scale-110 active:scale-95 ${
        props.active ? "scale-110 ring-2 ring-white" : "opacity-75 ring-1 ring-white/20 hover:opacity-100"
      }`}
      style={{ background: `${a.color}33` }}
    >
      <LumoMascot variant={a.id} size={34} />
      <span
        role="tooltip"
        class="pointer-events-none absolute left-1/2 top-full z-50 mt-2 w-44 -translate-x-1/2 rounded-xl bg-black/90 px-3 py-2 text-left opacity-0 shadow-2xl ring-1 ring-white/15 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100"
      >
        <span class="block text-xs font-semibold leading-tight text-white">{a.name}</span>
        <span class="mt-0.5 block text-[11px] leading-snug text-white/65">{a.blurb}</span>
      </span>
      <Show when={props.topUsed}>
        <span class="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 font-mono text-[9px] font-bold leading-none text-slate-950" title="Top used">
          ★
        </span>
      </Show>
    </button>
  );
}

/** The floating island: expanded picker up top, collapsed live pill at right. */
export function AgentIsland(props: {
  agents: RankedAgent[];
  activeId: string;
  locked: boolean;
  busy: boolean;
  activity: string;
  onSelect: (id: string) => void;
  onStop: () => void;
}) {
  const expanded = createMemo(() => !props.locked && !props.busy);
  const active = createMemo(() => props.agents.find((a) => a.id === props.activeId) ?? props.agents[0]);
  const topUsedId = createMemo(() => props.agents[0]?.id ?? "");

  return (
    <div
      class="pointer-events-none absolute inset-x-0 top-3 z-30 flex px-3"
      style={{ "justify-content": expanded() ? "center" : "flex-end" }}
      aria-label="Thread agent"
    >
      <div
        class={`pointer-events-auto rounded-[28px] bg-black/70 text-white shadow-2xl ring-1 ring-white/15 backdrop-blur-xl transition-all duration-700 ease-in-out ${
          expanded() ? "max-w-[min(94vw,540px)]" : "max-w-[min(94vw,330px)]"
        }`}
      >
        <Show
          when={expanded()}
          fallback={
            <div class="flex items-center gap-2.5 px-3 py-2">
              <Show when={active()}>
                {(a) => (
                  <>
                    <span
                      class={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ring-1 ring-white/25 ${props.busy ? "animate-bounce" : ""}`}
                      style={{ background: `${a().color}33` }}
                      aria-hidden="true"
                    >
                      <LumoMascot variant={a().id} size={28} />
                    </span>
                    <span class="min-w-0">
                      <span class="block truncate text-xs font-semibold leading-tight">{a().name}</span>
                      <span class="block truncate text-[11px] leading-tight text-white/60">
                        {props.busy && props.activity ? props.activity : a().blurb}
                      </span>
                    </span>
                  </>
                )}
              </Show>
              <Show when={props.busy}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onStop();
                  }}
                  title="Stop the running turn"
                  aria-label="Stop the running turn"
                  class="ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-red-500/90 text-white transition hover:bg-red-500 active:scale-95"
                >
                  <svg viewBox="0 0 20 20" class="h-3 w-3" fill="currentColor" aria-hidden="true">
                    <rect x="5" y="5" width="10" height="10" rx="2" />
                  </svg>
                </button>
              </Show>
            </div>
          }
        >
          <div class="flex flex-wrap items-center justify-center gap-2 px-3 py-2.5">
            <For each={props.agents}>
              {(a) => <MascotButton agent={a} active={a.id === props.activeId} topUsed={a.id === topUsedId()} onSelect={props.onSelect} />}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}
