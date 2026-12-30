/* ══ Stacked bars — Solid port of Bencho's block (MIT) ═════
   Copied from https://github.com/cabralorenzo/bencho
   (blocks/stacked-bars) with local changes: ported from React to
   Solid (motion ring/tooltip are CSS transitions), the escalated
   below-baseline row and Day/Week switch dropped, and bars are
   props — one per finished run, segments are step-kind seconds. */
import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import "./StackedBars.css";

export type StackBar = { label: string; short?: string; vals: number[] };

const W = 300;
const PAD = 16;
const CW = W - PAD * 2; /* the plot's width */
const CH = 104; /* room above the baseline */
const SEG_GAP = 2;
const LIFT = 2; /* air between the baseline and the bars */
const TIP_W = 132;

const fmt = (v: number) => (Math.round(v * 10) / 10).toString();
const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);

export function StackedBars(props: {
  bars: StackBar[];
  cats?: string[];
  title?: string;
  unit?: string;
  colour?: "Colour" | "Mono";
  gap?: number;
}) {
  const cats = () => props.cats ?? ["Thinking", "Tool", "Handoff", "Other"];
  const [at, setAt] = createSignal<number | null>(null);
  const [seen, setSeen] = createSignal(false);
  const [instant, setInstant] = createSignal(false);
  let rootEl!: HTMLDivElement;
  let plotEl!: HTMLDivElement;
  let wasAt: number | null = null;

  /* grow in once, the first time the card is on screen */
  onMount(() => {
    if (!rootEl) return;
    if (typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting) { setSeen(true); io.disconnect(); }
    }, { threshold: 0.3 });
    io.observe(rootEl);
    onCleanup(() => io.disconnect());
  });

  const data = createMemo(() => props.bars.slice(-30));
  const n = createMemo(() => Math.max(1, data().length));
  /* geometry: the gap gives way before a bar gets thinner than 3px */
  const geo = createMemo(() => {
    const count = n();
    const gapReq = props.gap ?? 6;
    const g = Math.max(1, Math.min(gapReq, (CW - 3 * count) / Math.max(1, count - 1)));
    const bw = (CW - g * (count - 1)) / count;
    const r = Math.min(2.5, bw / 2);
    const totals = data().map((b) => sum(b.vals));
    const maxT = Math.max(0.001, ...totals);
    const scale = (CH - LIFT - 2 - SEG_GAP * (cats().length - 1)) / maxT;
    const layout = data().map((b) => {
      let y = 0;
      const segs = b.vals.map((v) => {
        const h = v > 0 ? Math.max(2, v * scale) : 0;
        const s = { bottom: y, h };
        y += h + (v > 0 ? SEG_GAP : 0);
        return s;
      });
      return { segs, top: y - SEG_GAP };
    });
    return { g, bw, r, totals, layout, total: sum(totals) };
  });

  const ring = createMemo(() => {
    const i = at();
    if (i === null || i >= n()) return null;
    const { bw, layout } = geo();
    const L = layout[i]!;
    const left = i * (bw + geo().g);
    const up = seen() ? L.top : 0;
    return {
      x: left - 3,
      y: CH - LIFT - up - 3,
      h: up + LIFT + 4,
      tipX: (() => {
        const right = left + bw + 8;
        return right + TIP_W <= CW || left - 8 - TIP_W < 0 ? Math.min(CW - TIP_W, right) : left - 8 - TIP_W;
      })(),
    };
  });

  const pick = (e: PointerEvent) => {
    const b = plotEl.getBoundingClientRect();
    if (!b || b.width === 0) return;
    const i = Math.floor(((e.clientX - b.left) / b.width) * n());
    const idx = Math.max(0, Math.min(n() - 1, i));
    if (wasAt === null) setInstant(true);
    else setInstant(false);
    wasAt = idx;
    setAt(idx);
  };

  const cur = createMemo(() => {
    const i = at();
    return i !== null && i < n() ? data()[i]! : null;
  });
  const top2 = createMemo(() => {
    const c = cur();
    if (!c) return [];
    return c.vals.map((v, k) => ({ v, k })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 2);
  });

  return (
    <div
      ref={(el) => { rootEl = el; }}
      class="stb"
      data-colour={(props.colour ?? "Colour") === "Colour" ? "on" : "off"}
      data-scrub={cur() ? "" : undefined}
      style={{ width: "100%", "--stb-r": `${geo().r}px`, "--stb-rr": `${geo().r + 3}px` }}
    >
      <div class="stb-head">
        <div class="stb-titles">
          <div class="stb-title">{props.title ?? "Run breakdown"}</div>
        </div>
      </div>

      <div class="stb-figure">
        <span class="stb-num" aria-label={fmt(geo().total)}>
          <Show when={fmt(geo().total)} keyed>
            {(v) => (
              <>
                <For each={v.split("")}>
                  {(ch, i) => (
                    <span class="stb-digit" data-pop="" style={`--i:${i()}`}>
                      {ch}
                    </span>
                  )}
                </For>
              </>
            )}
          </Show>
        </span>
        <span class="stb-unit">{props.unit ?? "s"}</span>
      </div>

      <Show
        when={data().length > 0}
        fallback={<p class="text-[11px] text-white/40">No finished runs in this thread yet — step-kind seconds will stack here.</p>}
      >
        <div
          ref={(el) => { plotEl = el; }}
          class="stb-plot"
          style={{ height: `${CH + 1}px` }}
          onPointerDown={(e) => {
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* scripted */ }
            pick(e);
          }}
          onPointerMove={pick}
          onPointerUp={(e) => {
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* scripted */ }
            if (e.pointerType !== "mouse") { setAt(null); wasAt = null; }
          }}
          onPointerCancel={() => { setAt(null); wasAt = null; }}
          onPointerLeave={() => { setAt(null); wasAt = null; }}
        >
          <span class="stb-base" style={{ top: `${CH}px` }} />
          <For each={data()}>
            {(_, i) => (
              <div
                class="stb-col"
                data-on={at() === i() || undefined}
                style={{ left: `${i() * (geo().bw + geo().g)}px`, width: `${geo().bw}px`, "--i": String(i()) }}
              >
                <For each={geo().layout[i()]!.segs}>
                  {(s, k) => (
                    <span
                      class="stb-bar"
                      style={`--c:var(--stb-c${k() + 1});bottom:${1 + LIFT + (seen() ? s.bottom : 0)}px;height:${seen() ? s.h : 0}px;--i:${i()}`}
                    />
                  )}
                </For>
              </div>
            )}
          </For>

          <Show when={ring()}>
            {(rg) => (
              <>
                <span
                  class="stb-ring"
                  aria-hidden="true"
                  style={`width:${geo().bw + 6}px;height:${rg().h}px;transform:translate(${rg().x}px,${rg().y}px);transition:${instant() ? "none" : "transform 450ms cubic-bezier(0.34,1.45,0.64,1),height 450ms cubic-bezier(0.34,1.45,0.64,1)"}`}
                />
                <div
                  class="stb-tip"
                  style={`width:${TIP_W}px;transform:translateX(${rg().tipX}px);transition:${instant() ? "none" : "transform 450ms cubic-bezier(0.34,1.45,0.64,1)"}`}
                  aria-hidden={!cur()}
                >
                  <Show when={cur()}>
                    {(c) => (
                      <>
                        <div class="stb-tip-head">
                          <span>{c().label}</span>
                          <b>{fmt(geo().totals[at()!] ?? 0)}s</b>
                        </div>
                        <For each={top2()}>
                          {(row) => (
                            <div class="stb-tip-row">
                              <i style={`--c:var(--stb-c${row.k + 1})`} />
                              <span>{cats()[row.k]}</span>
                              <b>{fmt(row.v)}s</b>
                            </div>
                          )}
                        </For>
                      </>
                    )}
                  </Show>
                </div>
              </>
            )}
          </Show>
        </div>

        <div class="stb-axis">
          <span>{data()[0]!.short ?? data()[0]!.label}</span>
          <span>{data()[data().length - 1]!.short ?? data()[data().length - 1]!.label}</span>
        </div>
      </Show>
    </div>
  );
}
