/* ══ Pull graph — Solid port of Bencho's Pull/Balance (MIT) ══
   Copied/adapted from https://github.com/cabralorenzo/bencho
   (blocks/pull, Balance.tsx): a stretchy balance-style card whose
   smooth line you scrub, with series tabs; pulling the card down
   past the threshold refreshes (here: the metrics poll) under a
   spinning dots ring. Market readings/sounds dropped; series and
   figure come from live metric history props. */
import { For, Show, createMemo, createSignal, onCleanup } from "solid-js";
import "./PullGraph.css";

export type PullSeries = { key: string; label: string; color: string; data: number[] };

const VW = 640;
const VH = 200;
const GROW = 110;
const SQUASH = 8;
const THRESHOLD = 58;
const BASE_H = 252;

type Pt = { x: number; y: number };

/** Catmull-Rom to bezier smoothing (Balance draws its line this way). */
function smoothPath(pts: Pt[]): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

/** Balance-style graph card: scrub the line, pull down to refresh. */
export function PullGraph(props: {
  series: PullSeries[];
  unit?: string;
  onRefresh?: () => void;
  spinDots?: number;
}) {
  const [sel, setSel] = createSignal(0);
  const [scrub, setScrub] = createSignal<number | null>(null);
  const [raw, setRaw] = createSignal(0);
  const [phase, setPhase] = createSignal<"idle" | "hold" | "work">("idle");
  let grab: { y: number; pulling: boolean } | null = null;
  let workTimer: number | undefined;

  onCleanup(() => window.clearTimeout(workTimer));

  const active = createMemo(() => props.series[Math.min(sel(), Math.max(0, props.series.length - 1))] ?? props.series[0]);
  const data = createMemo(() => active()?.data ?? []);
  const points = createMemo<Pt[]>(() => {
    const vals = data();
    const n = vals.length;
    if (n === 0) return [];
    const xOf = (i: number) => (n > 1 ? (i / (n - 1)) * (VW - 24) + 12 : VW / 2);
    const yOf = (v: number) => VH - 14 - Math.min(1, Math.max(0, v / 100)) * (VH - 36);
    return vals.map((v, i) => ({ x: xOf(i), y: yOf(v) }));
  });
  const line = createMemo(() => smoothPath(points()));

  /* rubber-band pull: drawn = R*raw/(R+raw), growth saturates by tanh */
  const R = 510;
  const drawn = createMemo(() => (R * raw()) / (R + raw()));
  const grow = createMemo(() => {
    const d = phase() === "work" ? THRESHOLD : drawn();
    return GROW * Math.tanh(d / GROW);
  });
  const armed = createMemo(() => drawn() >= THRESHOLD);

  const shown = createMemo(() => {
    const vals = data();
    if (vals.length === 0) return 0;
    const s = scrub() ?? vals.length - 1;
    const lo = Math.floor(s);
    const hi = Math.min(vals.length - 1, Math.ceil(s));
    return vals[lo]! + (vals[hi]! - vals[lo]!) * (s - lo);
  });
  const delta = createMemo(() => {
    const vals = data();
    return vals.length ? shown() - vals[0]! : 0;
  });
  const shownPt = createMemo<Pt | null>(() => {
    const pts = points();
    if (!pts.length) return null;
    const s = scrub() ?? pts.length - 1;
    const lo = Math.floor(s);
    const hi = Math.min(pts.length - 1, Math.ceil(s));
    const f = s - lo;
    const a = pts[lo]!;
    const b = pts[hi]!;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  });

  const endPull = () => {
    if (phase() === "work") return;
    if (armed() && grab?.pulling) {
      setPhase("work");
      props.onRefresh?.();
      workTimer = window.setTimeout(() => { setPhase("idle"); setRaw(0); }, 750);
    } else {
      setPhase("idle");
      setRaw(0);
    }
    grab = null;
  };

  const onDown = (e: PointerEvent) => {
    if (phase() === "work") return;
    grab = { y: e.clientY, pulling: false };
  };
  const onMoveRoot = (e: PointerEvent) => {
    if (!grab || phase() === "work") return;
    const dy = e.clientY - grab.y;
    if (dy > 10 && !grab.pulling) {
      grab.pulling = true;
      setScrub(null);
    }
    if (grab.pulling) {
      setRaw(Math.max(0, dy));
      setPhase("hold");
    }
  };
  const onScrub = (e: PointerEvent) => {
    if (grab?.pulling || phase() === "work") return;
    const vals = data();
    if (vals.length < 2) return;
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    setScrub(Math.min(vals.length - 1, Math.max(0, ratio * (vals.length - 1))));
  };

  const figInt = () => Math.floor(shown()).toLocaleString("en-US");
  const figDec = () => `.${Math.round((shown() - Math.floor(shown())) * 10)}`;
  const dots = () => props.spinDots ?? 6;

  return (
    <div
      class="pull-wrap"
      style={{
        height: `${BASE_H + grow()}px`,
        "margin-bottom": `${-grow()}px`,
        transition: phase() === "hold" ? "none" : `height 480ms cubic-bezier(0.34,1.45,0.64,1), margin-bottom 480ms cubic-bezier(0.34,1.45,0.64,1)`,
      }}
    >
      <div
        class="pull-card"
        touch-action="none"
        onPointerDown={onDown}
        onPointerMove={onMoveRoot}
        onPointerUp={endPull}
        onPointerCancel={endPull}
      >
        <div class="pull-head">
          <div class="pull-figure" aria-live="polite">
            <span class="pull-int">{figInt()}</span>
            <span class="pull-dec">{figDec()}</span>
            <span class="pull-unit">{props.unit ?? "%"}</span>
          </div>
          <Show when={phase() === "work" || armed()}>
            <span class="pull-spin" aria-hidden="true">
              <For each={Array.from({ length: dots() })}>
                {(_, i) => <i style={`transform:rotate(${(i() * 360) / dots()}deg) translateY(-11px)`} />}
              </For>
            </span>
          </Show>
        </div>
        <p class="pull-delta" style={{ color: delta() >= 0 ? "#f87171" : "#34d399" }}>
          {delta() >= 0 ? "+" : ""}
          {delta().toFixed(1)}
          <span class="pull-delta-sub">
            {" · "}
            {data().length > 1 && data()[0] ? `${delta() >= 0 ? "+" : ""}${Math.round((delta() / data()[0]!) * 100)}%` : "—"} over window
          </span>
          <Show when={phase() === "hold"}>
            <span class="pull-hint">{armed() ? "Release to refresh" : "Pull to refresh"}</span>
          </Show>
        </p>

        <div class="pull-graph">
          <Show when={points().length >= 2} fallback={<p class="pull-empty">Collecting samples…</p>}>
            <svg
              viewBox={`0 0 ${VW} ${VH}`}
              preserveAspectRatio="none"
              class="h-full w-full"
              onPointerMove={onScrub}
              onPointerLeave={() => setScrub(null)}
              aria-hidden="true"
            >
              <path d={line()} fill="none" stroke={active()?.color ?? "#34d399"} stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round" />
              <Show when={shownPt()}>
                {(p) => <circle cx={p().x} cy={p().y} r="6" fill="none" stroke={active()?.color ?? "#34d399"} stroke-width="2.5" vector-effect="non-scaling-stroke" />}
              </Show>
            </svg>
          </Show>
        </div>

        <div class="pull-tabs" role="tablist" aria-label="Metric">
          <span class="pull-thumb" style={{ left: `calc(4px + ${sel()} * (100% - 8px) / ${Math.max(1, props.series.length)})` }} aria-hidden="true" />
          <For each={props.series}>
            {(s, i) => (
              <button
                type="button"
                role="tab"
                aria-selected={sel() === i()}
                class="pull-tab"
                data-on={sel() === i() || undefined}
                onClick={() => { setSel(i()); setScrub(null); }}
              >
                {s.label}
              </button>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}
