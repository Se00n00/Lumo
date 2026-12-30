/* ══ Activity heatmap — Solid port of UIArc's block (MIT) ═══
   Copied/adapted from https://uiarc.dev (activity-heatmap,
   shadcn registry @uiarc/activity-heatmap): a contribution-style
   calendar, one square per day. Ported from React+Motion to Solid
   (CSS transitions replace the springs); selection/legend-pin
   extras dropped, hover/focus tooltip + level preview kept. */
import { For, Show, createMemo, createSignal, onMount } from "solid-js";
import "./ActivityHeatmap.css";

export type ActivityDay = { date: string; count: number };

const DAY = 86_400_000;
const CELL = 11;
const GAP = 3;
const toUtc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);

type Model = {
  start: number;
  length: number;
  lead: number;
  weeks: number;
  total: number;
  counts: number[];
  levels: number[];
  thresholds: [number, number, number];
  months: { col: number; label: string }[];
  perLevel: number[];
};

function buildModel(days: ActivityDay[], weekStartsOn: 0 | 1): Model {
  const dates = days.map((d) => toUtc(d.date)).filter(Number.isFinite);
  const start = dates.length ? Math.min(...dates) : toUtc("2025-01-01");
  const length = dates.length ? Math.round((Math.max(...dates) - start) / DAY) + 1 : 0;
  const counts = new Array<number>(length).fill(0);
  for (const day of days) {
    const index = Math.round((toUtc(day.date) - start) / DAY);
    if (index >= 0 && index < length) counts[index] = (counts[index] ?? 0) + Math.max(0, day.count);
  }
  const max = counts.reduce((a, b) => Math.max(a, b), 0);
  const bounds: [number, number, number] = [
    Math.max(1, Math.ceil(max * 0.25)),
    Math.max(2, Math.ceil(max * 0.5)),
    Math.max(3, Math.ceil(max * 0.75)),
  ];
  const levels = counts.map((c) => (c <= 0 ? 0 : c <= bounds[0] ? 1 : c <= bounds[1] ? 2 : c <= bounds[2] ? 3 : 4));
  const lead = (new Date(start).getUTCDay() - weekStartsOn + 7) % 7;
  const weeks = Math.ceil((lead + length) / 7);
  const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
  const months: Model["months"] = [];
  for (let index = 0; index < length; index++) {
    const date = new Date(start + index * DAY);
    if (index === 0 || date.getUTCDate() === 1) {
      months.push({ col: Math.floor((lead + index) / 7), label: monthName.format(date) });
    }
  }
  if (months.length > 1 && months[1]!.col - months[0]!.col < 3) months.shift();
  const perLevel = [0, 0, 0, 0, 0];
  for (const l of levels) perLevel[l] = (perLevel[l] ?? 0) + 1;
  return { start, length, lead, weeks, total: counts.reduce((a, b) => a + b, 0), counts, levels, thresholds: bounds, months, perLevel };
}

const fmtNum = (n: number) => Math.round(n).toLocaleString("en-US");
const dateFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** GitHub-style year heatmap: weeks as columns, one square per day. */
export function ActivityHeatmap(props: {
  days: ActivityDay[];
  label: string;
  period: string;
  unit?: { one: string; other: string };
}) {
  const unit = () => props.unit ?? { one: "token", other: "tokens" };
  const model = createMemo(() => buildModel(props.days, 1));
  const [highlight, setHighlight] = createSignal<number | null>(null);
  const [tip, setTip] = createSignal<{ x: number; y: number; primary: string; secondary: string } | null>(null);
  const [revealed, setRevealed] = createSignal(false);
  let rootEl!: HTMLDivElement;
  let hideTimer: number | undefined;

  onMount(() => {
    const id = window.setTimeout(() => setRevealed(true), 40);
    return () => window.clearTimeout(id);
  });

  const showTip = (index: number, el: HTMLElement) => {
    window.clearTimeout(hideTimer);
    const root = rootEl.getBoundingClientRect();
    const cell = el.getBoundingClientRect();
    const count = model().counts[index] ?? 0;
    const date = new Date(model().start + index * DAY);
    const x = Math.min(Math.max(cell.left - root.left + cell.width / 2, 80), Math.max(80, root.width - 80));
    setTip({
      x,
      y: cell.top - root.top,
      primary: count ? `${fmtNum(count)} ${count === 1 ? unit().one : unit().other}` : `No ${unit().other}`,
      secondary: dateFmt.format(date),
    });
  };
  const hideTip = (delay = 110) => {
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => setTip(null), delay);
  };

  const onGridKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const raw = target.dataset?.index;
    if (raw === undefined) return;
    const hit = Number(raw);
    const moves: Record<string, number> = {
      ArrowUp: hit - 1,
      ArrowDown: hit + 1,
      ArrowLeft: hit - 7,
      ArrowRight: hit + 7,
      Home: 0,
      End: model().length - 1,
    };
    if (e.key in moves) {
      e.preventDefault();
      const next = Math.min(Math.max(moves[e.key]!, 0), model().length - 1);
      rootEl.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus();
    } else if (e.key === "Escape") setTip(null);
  };

  const ranges = () => {
    const [a, b, c] = model().thresholds;
    const u = unit();
    return [`no ${u.other}`, a === 1 ? `1 ${u.one}` : `1–${a} ${u.other}`, `${a + 1}–${b} ${u.other}`, `${b + 1}–${c} ${u.other}`, `${c + 1}+ ${u.other}`];
  };

  return (
    <div ref={(el) => { rootEl = el; }} class="ahm-root" role="group" aria-label={props.label}>
      <div class="ahm-summary">
        <span class="ahm-total">
          <Show when={fmtNum(model().total)} keyed>
            {(v) => (
              <span class="ahm-roll" aria-hidden="true">
                <For each={v.split("")}>{(ch) => <span class="ahm-digit">{ch}</span>}</For>
              </span>
            )}
          </Show>{" "}
          {model().total === 1 ? unit().one : unit().other}
        </span>
        <span class="ahm-period">{props.period}</span>
        <Show when={highlight() !== null}>
          <span class="ahm-caption">
            {fmtNum(model().perLevel[highlight()!] ?? 0)} {(model().perLevel[highlight()!] ?? 0) === 1 ? "day" : "days"} with {ranges()[highlight()!]}
          </span>
        </Show>
      </div>

      <div class="ahm-scroll">
        <div class="ahm-months" aria-hidden="true">
          <For each={model().months}>
            {(m) => (
              <span class="ahm-month" style={{ left: `${28 + m.col * (CELL + GAP)}px` }}>
                {m.label}
              </span>
            )}
          </For>
        </div>
        <div class="ahm-body">
          <div class="ahm-weekdays" aria-hidden="true">
            <span style={{ "grid-row": "2" }}>Mon</span>
            <span style={{ "grid-row": "4" }}>Wed</span>
            <span style={{ "grid-row": "6" }}>Fri</span>
          </div>
          <div class="ahm-grid" data-reveal={revealed() ? "done" : "hidden"} onKeyDown={onGridKeyDown} onPointerLeave={() => hideTip()}>
            <For each={Array.from({ length: model().weeks })}>
              {(_, col) => (
                <div class="ahm-week">
                  <For each={Array.from({ length: 7 })}>
                    {(_, row) => {
                      const index = col() * 7 + row() - model().lead;
                      return (
                        <Show
                          when={index >= 0 && index < model().length}
                          fallback={<span class="ahm-cell ahm-empty" aria-hidden="true" />}
                        >
                          <button
                            type="button"
                            class="ahm-cell"
                            data-index={index}
                            data-level={model().levels[index]}
                            style={{
                              "--d": `${Math.min(420, col() * 18)}ms`,
                              opacity: highlight() === null || highlight() === model().levels[index] ? 1 : 0.25,
                            }}
                            aria-label={`${fmtNum(model().counts[index] ?? 0)} ${unit().other} on ${dateFmt.format(new Date(model().start + index * DAY))}`}
                            onPointerEnter={(e) => showTip(index, e.currentTarget)}
                            onFocus={(e) => showTip(index, e.currentTarget)}
                            onBlur={() => hideTip()}
                          />
                        </Show>
                      );
                    }}
                  </For>
                </div>
              )}
            </For>
          </div>
        </div>
      </div>

      <div class="ahm-legend">
        <span>Less</span>
        <For each={[0, 1, 2, 3, 4]}>
          {(level) => (
            <button
              type="button"
              class="ahm-swatch"
              data-level={level}
              aria-label={ranges()[level]}
              title={ranges()[level]}
              onPointerEnter={() => setHighlight(level)}
              onPointerLeave={() => setHighlight(null)}
              onFocus={() => setHighlight(level)}
              onBlur={() => setHighlight(null)}
              onClick={() => setHighlight(highlight() === level ? null : level)}
            />
          )}
        </For>
        <span>More</span>
      </div>

      <Show when={tip()}>
        {(t) => (
          <div class="ahm-tip" style={{ transform: `translate(${t().x}px, ${t().y}px) translate(-50%, calc(-100% - 10px))` }} aria-hidden="true">
            <span class="ahm-tip-primary">{t().primary}</span>
            <span class="ahm-tip-secondary">{t().secondary}</span>
          </div>
        )}
      </Show>
    </div>
  );
}
