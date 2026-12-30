/* ══ Budget donut — Solid port of Bencho's block (MIT) ═════
   Copied from https://github.com/cabralorenzo/bencho
   (blocks/budget-donut) with local changes: ported from React to
   Solid (springs run on a frame signal; framer-motion digit roll
   and thumb are CSS), and demo categories replaced by a cats prop. */
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import "./BudgetDonut.css";

export type Cat = { name: string; amount: number; hue: string };

const MONO = [100, 72, 54, 38, 24]; /* ink steps for Mono */

const W = 360;
const PLOT = 320; /* the card's inner width */
const VIEWS = ["3D", "Flat"] as const;
type View = (typeof VIEWS)[number];
const H = 204; /* the drawing's height, the same in both styles */
const CX = PLOT / 2;
const CY = H / 2; /* and where the figure sits in both */
/* each pair is [Flat, 3D] */
const BIG = [92, 130] as const; /* outer radius */
const TILT = [1, 0.6] as const; /* 1 is straight down */
const ROUND = [8, 10] as const; /* a slice's corners */
const GAP = 5; /* air between two slices */
const SWELL = 7; /* Flat: how far a picked slice grows outward */
const LIFT_OUT = 16; /* 3D: how far it moves out along its middle */
const LIFT_UP = 12; /* and how far up at the back */
const DROP = 46; /* 3D: px the slices fall from on first view */
const mix = (p: readonly [number, number], t: number) => p[0] + (p[1] - p[0]) * t;

const fmt = (n: number) => n.toLocaleString("en-US");
const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

/* the slices' angles, clockwise from the top */
const spansFor = (cats: Cat[], total: number) => {
  let a = 0;
  return cats.map((c) => {
    const s = a;
    a += total > 0 ? (c.amount / total) * 360 : 0;
    return [s, a] as const;
  });
};

const rad = (a: number) => ((a - 90) * Math.PI) / 180;
type Pt = [number, number];

/* a slice from above, clockwise. Each corner is a small circle touching
   both the arc and the cut */
function outline(a0: number, a1: number, ri: number, ro: number, c: number): Pt[] {
  const off = GAP / 2 + c;
  const out: Pt[] = [];
  const bend = (x: number, y: number, rr: number, from: number, to: number, n: number) => {
    for (let k = 0; k <= n; k++) { const t = from + ((to - from) * k) / n; out.push([x + rr * Math.cos(t), y + rr * Math.sin(t)]); }
  };
  const A = rad(a0), B = rad(a1), Q = Math.PI / 2;
  const go = Math.asin(off / (ro - c)), gi = Math.asin(off / (ri + c));
  const at = (t: number, rr: number): Pt => [rr * Math.cos(t), rr * Math.sin(t)];
  bend(...at(A + go, ro - c), c, A - Q, A + go, 6);
  bend(0, 0, ro, A + go, B - go, Math.ceil((a1 - a0) / 3));
  bend(...at(B - go, ro - c), c, B - go, B + Q, 6);
  bend(...at(B - gi, ri + c), c, B + Q, B - gi + Math.PI, 6);
  bend(0, 0, ri, B - gi, A + gi, Math.ceil((a1 - a0) / 3));
  bend(...at(A + gi, ri + c), c, A + gi - Math.PI, A - Q, 6);
  /* where two bends meet the point is there twice, which would cut a wall in two */
  return out.filter((p, k) => { const q = out[(k + 1) % out.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4; });
}

/* the stretches of an outline that face you: the ones running right to left */
function facing(pts: Pt[]): Pt[][] {
  const n = pts.length, runs: Pt[][] = [];
  const near = pts.map((p, k) => pts[(k + 1) % n]![0] < p[0] - 1e-6);
  const start = near.findIndex((v, k) => v && !near[(k + n - 1) % n]);
  for (let k = 0; k < n && start >= 0; k++) {
    const j = (start + k) % n;
    if (!near[j]) continue;
    if (!near[(j + n - 1) % n]) runs.push([pts[j]!]);
    runs[runs.length - 1]!.push(pts[(j + 1) % n]!);
  }
  return runs;
}
const line = (pts: Pt[]) => pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join(" L ");

/* a spring per value, integrated by hand so one loop moves them all */
type Spring = { x: number; v: number; to: number };
const settle = (s: Spring) => Math.abs(s.x - s.to) < 0.001 && Math.abs(s.v) < 0.001;
const newSpring = (x: number): Spring => ({ x, v: 0, to: x });

/** Rolling figure for the ring's centre (CSS port of the motion roll). */
function Figure(props: { v: string; up: boolean }) {
  return (
    <span class="bdg-roll" aria-hidden="true">
      <For each={props.v.split("")}>
        {(c) => <span class={`bdg-digit ${props.up ? "bdg-in-up" : "bdg-in-down"}`}>{c}</span>}
      </For>
    </span>
  );
}

export function BudgetDonut(props: {
  cats: Cat[];
  title?: string;
  tone?: "Colour" | "Mono";
  depth?: number;
  hole?: number;
}) {
  let rootEl!: HTMLDivElement;
  const [sel, setSel] = createSignal<number | null>(null);
  const [hot, setHot] = createSignal<number | null>(null);
  const [frameTick, setFrame] = createSignal(0);
  const [view, setView] = createSignal<View>("3D");
  const solid = () => view() === "3D";

  /* springs, (re)sized to the category count */
  let lift: Spring[] = [];
  let hov: Spring[] = [];
  let drop: Spring[] = [];
  let rise: Spring[] = [];
  let topIdx: number | null = null;
  let raf = 0;
  const tip: Spring = newSpring(1);

  function ensureSprings(n: number) {
    if (lift.length === n) return;
    const wasSolid = solid();
    lift = Array.from({ length: n }, () => newSpring(0));
    hov = Array.from({ length: n }, () => newSpring(0));
    drop = Array.from({ length: n }, () => newSpring(1));
    rise = Array.from({ length: n }, () => newSpring(wasSolid ? 1 : 0));
    topIdx = null;
  }

  function kick() {
    if (raf) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(1 / 30, (now - last) / 1000);
      last = now;
      let moving = false;
      const run = (s: Spring, k: number, c: number) => {
        for (let nn = 0; nn < 2; nn++) {
          const a = -k * (s.x - s.to) - c * s.v;
          s.v += a * (dt / 2);
          s.x += s.v * (dt / 2);
        }
        if (settle(s)) { s.x = s.to; s.v = 0; } else moving = true;
      };
      lift.forEach((s) => run(s, 320, 22));
      hov.forEach((s) => run(s, 500, 40));
      drop.forEach((s) => run(s, 260, 20));
      run(tip, 40, 12.6);
      rise.forEach((s) => run(s, 190, 17));
      setFrame((f) => f + 1);
      raf = moving ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  }

  onCleanup(() => cancelAnimationFrame(raf));

  /* first view: the slices fall into the ring one after another */
  onMount(() => {
    ensureSprings(props.cats.length);
    if (!rootEl) return;
    const timers: number[] = [];
    let seen = false;
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting) || seen) return;
      seen = true;
      props.cats.forEach((_, i) => {
        timers.push(window.setTimeout(() => { if (drop[i]) { drop[i].to = 0; kick(); } }, 120 + i * 90));
      });
    });
    io.observe(rootEl);
    onCleanup(() => { io.disconnect(); timers.forEach(clearTimeout); });
  });

  /* a change of view: over it goes, slices rise/sink in turn */
  let wasSolid = true;
  createEffect(() => {
    const isSolid = solid();
    ensureSprings(props.cats.length);
    if (wasSolid === isSolid) return;
    wasSolid = isSolid;
    const to = isSolid ? 1 : 0;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      [tip, ...rise].forEach((s) => { s.x = s.to = to; s.v = 0; });
      kick();
      return;
    }
    const timers = props.cats.map((_, i) => window.setTimeout(() => { if (rise[i]) { rise[i].to = to; kick(); } }, isSolid ? 340 + i * 80 : i * 30));
    timers.push(window.setTimeout(() => { tip.to = to; kick(); }, isSolid ? 0 : 120));
    onCleanup(() => timers.forEach(clearTimeout));
  });

  const pick = (i: number | null) => {
    ensureSprings(props.cats.length);
    const next = i === sel() ? null : i;
    lift.forEach((s, k) => { s.to = k === next ? 1 : 0; });
    if (next !== null) topIdx = next;
    setSel(next);
    kick();
  };

  const point = (i: number | null) => {
    if (i === hot()) return;
    ensureSprings(props.cats.length);
    hov.forEach((s, k) => { s.to = k === i ? 1 : 0; });
    setHot(i);
    kick();
  };

  const colour = (i: number) =>
    props.tone === "Mono" ? `color-mix(in srgb, var(--on) ${MONO[i] ?? 18}%, var(--sl))` : props.cats[i]!.hue;

  /* one computed frame: spans, slice paths, walls, shown figure */
  const frame = createMemo(() => {
    frameTick(); // re-run on every animation tick
    const cats = props.cats;
    ensureSprings(cats.length);
    const t = tip.x;
    const tilt = mix(TILT, t);
    const big = mix(BIG, t);
    const depth = props.depth ?? 24;
    const hole = props.hole ?? 68;
    const table = CY + (depth / 2) * t;
    const total = cats.reduce((s, c) => s + c.amount, 0);
    const spans = spansFor(cats, total);

    const slice = (i: number) => {
      const [s0, s1] = spans[i]!;
      const turn = 360 * t;
      const m = rad((s0 + s1) / 2 + turn);
      const L = lift[i]!.x;
      const up = hov[i]!.x * (1 - Math.min(1, Math.max(0, L)));
      const d = drop[i]!.x;
      const ro = big + (L * SWELL + up * 2 - d * 14) * (1 - t);
      const pts = outline(s0 + turn, s1 + turn, (big * hole) / 100 - d * 14 * (1 - t), ro, mix(ROUND, t));
      const tall = Math.max(0, depth * rise[i]!.x);
      const ox = CX + Math.cos(m) * L * LIFT_OUT * t;
      const oy = table + Math.sin(m) * L * LIFT_OUT * t * tilt - (L * LIFT_UP * (1 - Math.max(0, Math.sin(m))) + up * 3 + d * DROP) * t;
      const at = (z: number) => ([x, y]: Pt): Pt => [ox + x, oy + y * tilt - z];
      return {
        top: `M ${line(pts.map(at(tall)))} Z`,
        walls: tall < 0.3 ? [] : facing(pts).map((runPts) => ({
          d: `M ${line(runPts.map(at(tall + 0.5)))} L ${line([...runPts].reverse().map(at(0)))} Z`,
          y: runPts.reduce((sum, p) => sum + p[1], 0) / runPts.length,
        })),
      };
    };

    const all = cats.map((_, i) => slice(i));
    const last = topIdx !== null && lift[topIdx] && lift[topIdx].x > 0.08 ? topIdx : null;
    const rest = cats.map((_, i) => i).filter((i) => i !== last);
    const walls = rest.flatMap((i) => all[i]!.walls.map((w, k) => ({ ...w, i, k }))).sort((a, b) => a.y - b.y);
    const s = sel();
    const shown = s === null ? total : cats[s]!.amount;
    return { walls, rest, last, all, shown, total, spans };
  });

  const pathProps = (i: number) => ({
    fill: colour(i),
    "data-dim": (sel() !== null && sel() !== i) || undefined,
    onPointerEnter: () => point(i),
    onClick: (e: MouseEvent) => { e.stopPropagation(); pick(i); },
  });

  return (
    <div class="bdg" ref={(el) => { rootEl = el; }} style={{ width: `${W}px`, "max-width": "100%" }} data-tone={props.tone === "Mono" ? "mono" : "colour"}>
      <div class="bdg-head">
        <h3 class="bdg-title">{props.title ?? "Agent turns"}</h3>
        <div class="bdg-seg" role="radiogroup" aria-label="View">
          <For each={VIEWS}>
            {(x) => (
              <button type="button" role="radio" aria-checked={view() === x} class="bdg-seg-opt" onClick={() => setView(x)}>
                <Show when={view() === x}><span class="bdg-seg-thumb" /></Show>
                <span class="bdg-seg-text">{x}</span>
              </button>
            )}
          </For>
        </div>
      </div>

      <div class="bdg-plot" style={{ height: `${H}px` }} onPointerLeave={() => point(null)} onClick={() => sel() !== null && pick(null)}>
        <svg width={PLOT} height={H} viewBox={`0 0 ${PLOT} ${H}`} aria-hidden>
          <For each={frame().walls}>{(w) => <path class="bdg-wall" d={w.d} {...pathProps(w.i)} />}</For>
          <For each={frame().rest}>{(i) => <path class="bdg-top" d={frame().all[i]!.top} {...pathProps(i)} />}</For>
          <Show when={frame().last !== null}>
            <For each={frame().all[frame().last!]!.walls}>{(w, k) => <path class="bdg-wall" d={w.d} {...pathProps(frame().last!)} />}</For>
            <path class="bdg-top" d={frame().all[frame().last!]!.top} {...pathProps(frame().last!)} />
          </Show>
        </svg>

        <div class="bdg-mid" style={{ top: `${CY}px` }}>
          <span class="bdg-fig" role="img" aria-label={sel() === null ? `Total ${fmt(frame().shown)}` : `${props.cats[sel()!]!.name} ${fmt(frame().shown)}`}>
            <Show when={fmt(frame().shown)} keyed>
              {(v) => <Figure v={v} up={sel() !== null} />}
            </Show>
          </span>
        </div>
      </div>

      <div class="bdg-keys" role="radiogroup" aria-label="Category">
        <For each={props.cats}>
          {(c, i) => (
            <button
              type="button"
              role="radio"
              aria-checked={sel() === i()}
              class="bdg-key"
              data-dim={(sel() !== null && sel() !== i()) || undefined}
              onClick={() => pick(i())}
              onPointerEnter={() => point(i())}
              onPointerLeave={() => point(null)}
            >
              <span class="bdg-dot" style={{ background: colour(i()) }} />
              <span class="bdg-key-name">{c.name}</span>
              <span class="bdg-key-pct">{pct(c.amount, frame().total)}%</span>
            </button>
          )}
        </For>
      </div>
    </div>
  );
}
