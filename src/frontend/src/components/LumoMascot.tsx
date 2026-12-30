/**
 * Lumo bot mascot: one shared bot drawn once, versioned per agent.
 *
 * Contract: the same head/face for every variant; only the accent colour,
 * antenna knob and a small screen mark differ (planner orbit ring, shell
 * terminal prompt, browser compass ring, computer window dots). Pure SVG,
 * colour inherited from the variant, never fetches assets.
 */
import type { JSX } from "solid-js";

const VARIANT_COLORS: Record<string, string> = {
  planner: "#8b5cf6",
  "shell-use": "#10b981",
  "browser-use": "#f59e0b",
  "computer-use": "#38bdf8",
};

/** Antenna knob per variant — the version signature of the bot. */
function Knob(props: { variant: string; color: string }) {
  switch (props.variant) {
    case "shell-use":
      return <rect x="26.5" y="0.5" width="11" height="11" rx="3" fill={props.color} />;
    case "browser-use":
      return (
        <>
          <circle cx="32" cy="7" r="5.5" fill="none" stroke={props.color} stroke-width="2.6" />
          <circle cx="32" cy="7" r="1.9" fill={props.color} />
        </>
      );
    case "computer-use":
      return <path d="M32 0.5 L40 12 L24 12 Z" fill={props.color} />;
    default:
      return (
        <>
          <ellipse cx="32" cy="7" rx="10" ry="3.6" fill="none" stroke={props.color} stroke-width="2.2" transform="rotate(-18 32 7)" />
          <circle cx="32" cy="7" r="2.6" fill={props.color} />
        </>
      );
  }
}

/** Small screen mark per variant, drawn in the face's top corner. */
function ScreenMark(props: { variant: string; color: string }) {
  switch (props.variant) {
    case "shell-use":
      return (
        <g stroke={props.color} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">
          <path d="M17.5 27.5 L21 30.5 L17.5 33.5" />
          <path d="M24 34 L29 34" />
        </g>
      );
    case "browser-use":
      return (
        <g stroke={props.color} stroke-width="1.7" fill="none">
          <circle cx="46.5" cy="29" r="4.2" />
          <path d="M46.5 24.8 L46.5 33.2" />
          <path d="M42.6 27.2 L50.4 27.2" />
        </g>
      );
    case "computer-use":
      return (
        <g fill={props.color}>
          <circle cx="18" cy="28" r="1.7" />
          <circle cx="23" cy="28" r="1.7" />
          <circle cx="28" cy="28" r="1.7" />
        </g>
      );
    default:
      return null;
  }
}

/** The Lumo bot for one agent variant (same bot, different version). */
export function LumoMascot(props: { variant: string; size?: number; class?: string }): JSX.Element {
  const color = VARIANT_COLORS[props.variant] ?? "#38bdf8";
  const size = props.size ?? 32;
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      class={props.class}
      role="img"
      aria-label={`${props.variant} Lumo bot`}
    >
      <line x1="32" y1="13" x2="32" y2="19" stroke={color} stroke-width="3" stroke-linecap="round" />
      <Knob variant={props.variant} color={color} />
      <rect x="3" y="34" width="6" height="12" rx="3" fill={color} />
      <rect x="55" y="34" width="6" height="12" rx="3" fill={color} />
      <rect x="8" y="16" width="48" height="40" rx="15" fill="#232838" />
      <rect x="14" y="23" width="36" height="26" rx="11" fill="#0b0e14" />
      <ScreenMark variant={props.variant} color={color} />
      <circle cx="25" cy="37" r="3.2" fill={color} />
      <circle cx="39" cy="37" r="3.2" fill={color} />
      <rect x="27" y="43.5" width="10" height="2.8" rx="1.4" fill={color} opacity="0.85" />
    </svg>
  );
}
