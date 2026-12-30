/* ══ Radial progress — Solid port of GoodUI's chart (MIT) ═══
   Copied from https://github.com/emrahsinekli/goodui
   (registry/components/charts/radial-progress.tsx, via
   https://goodui.dev/r/radial-progress.json) with local changes:
   ported from React+Motion to Solid (CSS transitions replace the
   springs), locale/labels plumbing dropped, ChartLegend replaced
   by a simple legend row. */
import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import "./RadialProgress.css";

export type RadialRing = {
  key?: string;
  label: string;
  value: number;
  max?: number;
  color?: string;
  formatValue?: (value: number, max: number) => string;
};

const fmtPct = (ratio: number) => `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;

/** Rolling centre figure (CSS port of GoodUI NumberFlow). */
function CenterFigure(props: { ratio: number }) {
  const text = () => fmtPct(props.ratio);
  return (
    <Show when={text()} keyed>
      {(t) => (
        <span class="gp-roll" aria-hidden="true">
          <For each={t.split("")}>
            {(ch) => (
              <span class="gp-wheel">
                <span class="gp-digit">{ch}</span>
              </span>
            )}
          </For>
        </span>
      )}
    </Show>
  );
}

/** Concentric goal rings: fill on view, hover a ring/legend row to focus it. */
export function RadialProgress(props: {
  rings: RadialRing[];
  title?: string;
  size?: number;
  thickness?: number;
  gap?: number;
  legend?: "end" | "bottom" | "none";
}) {
  const [active, setActive] = createSignal<string | null>(null);
  const [entered, setEntered] = createSignal(false);
  let rootEl!: HTMLDivElement;

  onMount(() => {
    if (typeof IntersectionObserver === "undefined" || !rootEl) {
      setEntered(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting) { setEntered(true); io.disconnect(); }
    }, { threshold: 0.2 });
    io.observe(rootEl);
    onCleanup(() => io.disconnect());
  });

  const size = () => props.size ?? 160;
  const thickness = () => props.thickness ?? 12;
  const gapPx = () => props.gap ?? 4;

  const items = createMemo(() =>
    props.rings.map((r, i) => {
      const max = r.max ?? 100;
      const ratio = max > 0 ? Math.max(0, r.value / max) : 0;
      return {
        ...r,
        key: r.key ?? r.label,
        max,
        ratio,
        color: r.color ?? `var(--chart-${(i % 5) + 1}, #38bdf8)`,
        radius: (size() - thickness()) / 2 - i * (thickness() + gapPx()),
      };
    }),
  );
  const focus = createMemo(() => items().find((r) => r.key === active()) ?? items()[0]);
  const c = () => size() / 2;
  const innerRadius = createMemo(() => {
    const last = items()[items().length - 1];
    return (last ? last.radius : c()) - thickness() / 2;
  });
  const fmtVal = (r: RadialRing & { max: number }) => (r.formatValue ?? ((v: number, m: number) => `${Math.round(v)} / ${Math.round(m)}`))(r.value, r.max);

  const onKeyDown = (e: KeyboardEvent) => {
    const list = items();
    if (!list.length) return;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const dir = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
      const i = list.findIndex((r) => r.key === active());
      setActive(list[(i + dir + list.length) % list.length]!.key);
    } else if (e.key === "Escape") setActive(null);
  };

  return (
    <div
      ref={(el) => { rootEl = el; }}
      class={`gp-radial flex w-full min-w-0 flex-wrap items-center justify-center gap-x-8 gap-y-4 ${props.legend === "bottom" ? "flex-col" : ""}`}
      aria-label={props.title}
    >
      <div
        role="group"
        aria-roledescription="progress rings"
        aria-label={items().map((r) => `${r.label}: ${fmtVal(r)}, ${fmtPct(r.ratio)}`).join("; ")}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        class="relative shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        style={{ width: `${size()}px`, height: `${size()}px` }}
      >
        <svg width={size()} height={size()} viewBox={`0 0 ${size()} ${size()}`} class="overflow-visible" aria-hidden="true">
          <g transform={`rotate(-90 ${c()} ${c()})`}>
            <For each={items()}>
              {(r, i) => {
                const circ = 2 * Math.PI * r.radius;
                const dim = () => active() !== null && active() !== r.key;
                return (
                  <g
                    class="cursor-pointer"
                    onPointerEnter={() => setActive(r.key)}
                    onPointerLeave={() => setActive(null)}
                  >
                    <circle
                      cx={c()} cy={c()} r={r.radius} fill="none" stroke-width={thickness()}
                      style={`stroke:color-mix(in oklab, ${r.color} 18%, transparent);opacity:${dim() ? 0.5 : 1}`}
                    />
                    <circle
                      cx={c()} cy={c()} r={r.radius} fill="none"
                      stroke-width={thickness()} stroke-linecap="round"
                      stroke-dasharray={String(circ)}
                      stroke-dashoffset={String(entered() ? circ * (1 - Math.min(1, r.ratio)) : circ)}
                      style={`stroke:${r.color};opacity:${dim() ? 0.35 : 1};transition:stroke-dashoffset 900ms cubic-bezier(0.16,1,0.3,1) ${i() * 120}ms,opacity 200ms ease`}
                    />
                  </g>
                );
              }}
            </For>
          </g>
        </svg>
        <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center" style={{ padding: `${Math.max(0, c() - innerRadius() + 4)}px` }}>
          <Show when={focus()}>
            {(f) => (
              <>
                <span class="text-2xl font-semibold leading-none tracking-tight text-white/90">
                  <CenterFigure ratio={entered() ? f().ratio : 0} />
                </span>
                <Show when={innerRadius() > 36}>
                  <span class="max-w-full truncate text-[11px] text-white/45">{active() ? f().label : (props.title ?? f().label)}</span>
                </Show>
              </>
            )}
          </Show>
        </div>
      </div>
      <Show when={(props.legend ?? "end") !== "none" && items().length > 0}>
        <div class={`flex gap-1.5 ${props.legend === "bottom" ? "flex-row flex-wrap justify-center" : "min-w-36 flex-col"}`} role="group" aria-label="Goals">
          <For each={items()}>
            {(r) => (
              <button
                type="button"
                aria-pressed={active() === r.key}
                onPointerEnter={() => setActive(r.key)}
                onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(r.key)}
                onBlur={() => setActive(null)}
                onClick={() => setActive(active() === r.key ? null : r.key)}
                class="flex items-center gap-2 rounded-full px-2 py-1 text-left text-xs text-white/70 transition hover:bg-white/8 hover:text-white"
              >
                <span class="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden="true" />
                <span class="flex-1 truncate">{r.label}</span>
                <span class="font-mono tabular-nums text-white/50">{fmtVal(r)}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
