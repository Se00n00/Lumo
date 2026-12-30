/* ══ Context meter — Solid port of Bencho's block (MIT) ═════
   Copied from https://github.com/cabralorenzo/bencho
   (blocks/context-meter) with local changes: ported from React to
   Solid (digit roll is CSS, no framer-motion), the demo Compact
   toggle is gone, and kinds/windowK arrive as props from live
   metrics instead of the block's demo data. */
import { For, Show, createMemo, createSignal } from "solid-js";
import "./ContextMeter.css";
import "./tokens.css";

export type CtxKind = { id: string; name: string; k: number };
export type MeterStyle = "Field" | "Bar";

/* 200 cells: 20 across, 10 down, each an exact 11 by 11 on a 3px gap */
const COLS = 20;
const ROWS = 10;
const DOT_W = 11;
const DOT_H = 11;
const GAP = 3;
const CELLS = COLS * ROWS;

/* thousands -> display tokens: 0.056 -> "56", 124.8 -> "124.8K" */
const fmtTok = (k: number) => {
  const v = k * 1000;
  return v >= 1000 ? `${(v / 1000).toFixed(1)}K` : String(Math.round(v));
};

/** Rolling digit figure; remount-by-key (Show keyed) replays the roll. */
function Roll(props: { text: string; up: boolean }) {
  return (
    <span class="ctx-roll" aria-hidden="true">
      <For each={props.text.split("")}>
        {(c) =>
          /[0-9]/.test(c) ? (
            <span class="ctx-wheel">
              <span class={`ctx-digit ${props.up ? "ctx-in-up" : "ctx-in-down"}`}>{c}</span>
            </span>
          ) : (
            <span class="ctx-sym">{c}</span>
          )
        }
      </For>
    </span>
  );
}

/* the bar's corners: OUTER at its two ends, INNER where pieces meet */
const OUTER = 6;
const INNER = 2;
const corners = (first: boolean, last: boolean) => ({
  "border-top-left-radius": first ? `${OUTER}px` : `${INNER}px`,
  "border-bottom-left-radius": first ? `${OUTER}px` : `${INNER}px`,
  "border-top-right-radius": last ? `${OUTER}px` : `${INNER}px`,
  "border-bottom-right-radius": last ? `${OUTER}px` : `${INNER}px`,
});

/** Context window as a field of dots (or one stacked bar), live data. */
export function ContextMeter(props: {
  /* token spend per kind, in thousands; ids name CSS kind colours */
  kinds: CtxKind[];
  /* total window in thousands */
  windowK: number;
  style?: MeterStyle;
  colour?: "Colour" | "Mono";
  title?: string;
}) {
  const [hot, setHot] = createSignal<string | null>(null);
  const used = createMemo(() => props.kinds.reduce((a, c) => a + c.k, 0));
  const win = createMemo(() => Math.max(props.windowK, used(), 0.001));
  /* biggest first — the order of the field, the bar and the chips alike */
  const order = createMemo(() => props.kinds.map((_, i) => i).sort((a, b) => props.kinds[b]!.k - props.kinds[a]!.k));
  const owner = createMemo<(number | null)[]>(() => {
    const out: (number | null)[] = [];
    for (const ci of order()) {
      const n = Math.round((props.kinds[ci]!.k / win()) * CELLS);
      for (let j = 0; j < n && out.length < CELLS; j++) out.push(ci);
    }
    while (out.length < CELLS) out.push(null);
    return out;
  });
  const hotKind = createMemo(() => {
    const h = hot();
    return h ? props.kinds.findIndex((c) => c.id === h) : -1;
  });
  const target = createMemo(() => {
    const hk = hotKind();
    return hk >= 0 ? props.kinds[hk]!.k : used();
  });
  let lastTarget = target();
  const dirUp = createMemo(() => {
    const t = target();
    const u = t >= lastTarget;
    lastTarget = t;
    return u;
  });

  return (
    <div
      class="ctx"
      data-hot={hot() || undefined}
      data-mono={props.colour === "Mono" || undefined}
      onPointerLeave={() => setHot(null)}
    >
      <div class="ctx-head">
        <span class="ctx-title">{props.title ?? "Context window"}</span>
        <span class="ctx-of">{Math.round((used() / win()) * 100)}%</span>
      </div>
      <div class="ctx-figure" aria-live="polite">
        <span class="ctx-num">
          <span class="ctx-sr">{fmtTok(target())}</span>
          <Show when={fmtTok(target())} keyed>
            {(t) => <Roll text={t} up={dirUp()} />}
          </Show>
        </span>
        <span class="ctx-of">{hotKind() >= 0 ? props.kinds[hotKind()]!.name : `of ${fmtTok(win())}`}</span>
      </div>
      <Show
        when={(props.style ?? "Field") === "Bar"}
        fallback={
          <div
            class="ctx-grid"
            style={{
              "grid-template-rows": `repeat(${ROWS}, ${DOT_H}px)`,
              "grid-template-columns": `repeat(${COLS}, ${DOT_W}px)`,
              gap: `${GAP}px`,
            }}
            aria-hidden="true"
            onPointerLeave={() => setHot(null)}
          >
            <For each={owner()}>
              {(o) => (
                <i
                  class="ctx-dot"
                  data-kind={o === null ? undefined : props.kinds[o]!.id}
                  data-dim={(hot() !== null && (o === null || props.kinds[o]!.id !== hot())) || undefined}
                  onPointerEnter={() => setHot(o === null ? null : props.kinds[o]!.id)}
                />
              )}
            </For>
          </div>
        }
      >
        <div class="ctx-bar" aria-hidden="true" onPointerLeave={() => setHot(null)}>
          <For each={order()}>
            {(ci, n) => {
              const c = props.kinds[ci]!;
              return (
                <i
                  class="ctx-seg"
                  data-kind={c.id}
                  data-dim={(hot() !== null && c.id !== hot()) || undefined}
                  style={{ "flex-grow": String(c.k), ...corners(n() === 0, false) }}
                  onPointerEnter={() => setHot(c.id)}
                />
              );
            }}
          </For>
          <i
            class="ctx-seg ctx-seg-room"
            style={{ "flex-grow": String(Math.max(0, win() - used())), ...corners(false, true) }}
            data-dim={hot() !== null || undefined}
            onPointerEnter={() => setHot(null)}
          />
        </div>
      </Show>
      <div class="ctx-chips" onPointerLeave={() => setHot(null)}>
        <For each={order().map((ci) => props.kinds[ci]!)}>
          {(c) => (
            <button
              type="button"
              class="ctx-chip"
              data-on={hot() === c.id || undefined}
              onPointerEnter={() => setHot(c.id)}
              onFocus={() => setHot(c.id)}
              onBlur={() => setHot(null)}
            >
              <i class="ctx-swatch" data-kind={c.id} />
              {c.name}
            </button>
          )}
        </For>
      </div>
    </div>
  );
}
