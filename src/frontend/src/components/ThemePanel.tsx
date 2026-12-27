/**
 * Theme picker content for the bottom back panel: Dither, installed HyDE
 * themes (with wallpaper strip) and downloadable HyDE gallery themes.
 *
 * Contract: controlled by app.tsx (theme/hyde signals + callbacks); exports
 * ThemeId helpers and preview background for the onboarding tour. No storage.
 */
import { For, Show } from "solid-js";
import type { JSX } from "solid-js";
import { Icon } from "./Icon.js";
import { hydeThumbnailUrl, type HydeAvailableTheme, type HydeCatalog, type HydeDownloadJob } from "../api/hyde.js";

export type ModeName = "dark" | "light";
export type ThemeId = "dither" | `hyde:${string}`;

/** User-controlled HyDE wallpaper brightness slider range (percent). */
export const HYDE_BRIGHTNESS = { min: 40, max: 160, step: 5, default: 100 } as const;

export const MODES: { id: ModeName; label: string }[] = [
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];

/** Resolve the human label for one visual mode. */
export function modeById(id: ModeName): { id: ModeName; label: string } {
  return MODES.find((mode) => mode.id === id) ?? MODES[0]!;
}

/** Build the theme id for one installed HyDE theme name. */
export function hydeThemeId(name: string): ThemeId {
  return `hyde:${name}`;
}

/** Extract the HyDE theme name from a theme id, or "" for Dither. */
export function hydeThemeName(id: ThemeId): string {
  return id.startsWith("hyde:") ? id.slice(5) : "";
}

/** Display label for one theme id (Dither or HyDE theme name). */
export function themeLabel(id: ThemeId): string {
  if (id === "dither") return "Dither";
  return hydeThemeName(id) || "HyDE";
}

/** Preview background for one theme tile in the active visual mode. */
export function themePreviewBackground(
  id: ThemeId,
  mode: ModeName,
  catalog: HydeCatalog | null = null,
  wallpaper = "",
): string {
  if (id === "dither") {
    return mode === "light"
      ? "radial-gradient(circle at 1px 1px, rgba(20,20,20,0.28) 1px, transparent 1.4px) 0 0 / 6px 6px, linear-gradient(135deg, #f4f4f4 0%, #d4d4d4 100%)"
      : "radial-gradient(circle at 1px 1px, rgba(255,255,255,0.36) 1px, transparent 1.4px) 0 0 / 6px 6px, linear-gradient(135deg, #070707 0%, #1f1f1f 100%)";
  }
  const entry = catalog?.themes.find((item) => item.name === hydeThemeName(id));
  const name = entry
    ? entry.wallpapers.includes(wallpaper)
      ? wallpaper
      : entry.activeWallpaper || entry.wallpapers[0] || ""
    : "";
  if (entry && name) return `url(${hydeThumbnailUrl(entry.name, name, 360)}) center / cover no-repeat`;
  return mode === "light"
    ? "linear-gradient(135deg, #eef2f8 0%, #d8e2f0 100%)"
    : "linear-gradient(135deg, #131723 0%, #2a3350 100%)";
}

/** Gradient preview background for one downloadable gallery theme swatch. */
function downloadPreview(colors: string[]): string {
  const bg = colors[0] || "#131723";
  const accent = colors[1] || "#2a3350";
  return `linear-gradient(135deg, ${bg} 0%, ${accent} 100%)`;
}

/** Renders Dither, installed HyDE theme tiles, wallpapers and downloads. */
export function ThemePanel(props: {
  mode: ModeName;
  theme: ThemeId;
  onTheme: (theme: ThemeId) => void;
  hydeCatalog: HydeCatalog | null;
  hydeWallpaper: string;
  onHydeWallpaper: (name: string) => void;
  hydeAvailable: HydeAvailableTheme[];
  hydeDownloads: Record<string, HydeDownloadJob>;
  hydeBrightness: number;
  hydeBusy: string;
  hydeError: string;
  onHydeBrightness: (value: number) => void;
  onDownloadTheme: (name: string) => void;
  onRemoveTheme: (name: string) => void;
}): JSX.Element {
  const hydeThemes = () => props.hydeCatalog?.themes ?? [];
  const downloadable = () => {
    const installed = new Set(hydeThemes().map((item) => item.name.toLowerCase()));
    return props.hydeAvailable.filter(
      (item) => !item.installed && !installed.has(item.name.toLowerCase()),
    );
  };
  const selectedHyde = () => {
    if (!props.theme.startsWith("hyde:")) return null;
    const entry = hydeThemes().find((item) => item.name === hydeThemeName(props.theme));
    if (!entry) return null;
    const wallpaper = entry.wallpapers.includes(props.hydeWallpaper)
      ? props.hydeWallpaper
      : entry.activeWallpaper || entry.wallpapers[0] || "";
    return { entry, wallpaper };
  };

  return (
    <div class="theme-picker">
      <div class="theme-grid" role="group" aria-label="Themes">
        <button
          type="button"
          class="theme-card"
          aria-pressed={props.theme === "dither"}
          title="Dither"
          onClick={() => props.onTheme("dither")}
        >
          <span class="theme-card-shot theme-card-shot-dither" data-mode={props.mode} />
          <span class="theme-card-meta">
            <span class="theme-card-name">Dither</span>
            <span class="theme-card-swatch" data-mode={props.mode}>
              <i />
            </span>
          </span>
          <Show when={props.theme === "dither"}>
            <span class="theme-card-check" aria-hidden="true">
              <Icon name="check" class="h-2.5 w-2.5" />
            </span>
          </Show>
        </button>

        <For each={hydeThemes()}>
          {(entry) => {
            const id = hydeThemeId(entry.name);
            const on = () => props.theme === id;
            const wall = () =>
              on() && entry.wallpapers.includes(props.hydeWallpaper)
                ? props.hydeWallpaper
                : entry.activeWallpaper || entry.wallpapers[0] || "";
            return (
              <button
                type="button"
                class="theme-card"
                aria-pressed={on()}
                title={`${entry.name}${entry.source === "local" ? " · stored locally" : ""}${props.hydeCatalog?.active.theme === entry.name ? " · active in HyDE" : ""}`}
                onClick={() => props.onTheme(id)}
              >
                <span
                  class="theme-card-shot"
                  style={{
                    "background-image": wall() ? `url(${hydeThumbnailUrl(entry.name, wall(), 360)})` : undefined,
                  }}
                >
                  <Show when={props.hydeCatalog?.active.theme === entry.name}>
                    <span class="theme-card-active-dot" title="Active in HyDE" />
                  </Show>
                </span>
                <span class="theme-card-meta">
                  <span class="theme-card-name">{entry.name}</span>
                  <span class="theme-card-swatch" style={{ background: entry.palette.background }}>
                    <i style={{ background: entry.palette.accent }} />
                  </span>
                </span>
                <Show when={on()}>
                  <span class="theme-card-check" aria-hidden="true">
                    <Icon name="check" class="h-2.5 w-2.5" />
                  </span>
                </Show>
              </button>
            );
          }}
        </For>
      </div>

      <Show when={props.theme.startsWith("hyde:")}>
        <div class="hyde-brightness">
          <label class="hyde-brightness-head" for="hyde-brightness-range">
            <span class="theme-section-title">Wallpaper brightness</span>
            <span class="hyde-brightness-value">{props.hydeBrightness}%</span>
          </label>
          <input
            id="hyde-brightness-range"
            class="hyde-brightness-range"
            type="range"
            min={HYDE_BRIGHTNESS.min}
            max={HYDE_BRIGHTNESS.max}
            step={HYDE_BRIGHTNESS.step}
            value={props.hydeBrightness}
            onInput={(event) => props.onHydeBrightness(Number(event.currentTarget.value))}
          />
        </div>
      </Show>

      <Show when={selectedHyde()}>
        {(selected) => (
          <>
            <div
              class="hyde-wallpapers theme-wallpaper-strip"
              role="group"
              aria-label={`${selected().entry.name} wallpapers`}
            >
              <For each={selected().entry.wallpapers}>
                {(name) => (
                  <button
                    type="button"
                    class={`hyde-wall ${selected().wallpaper === name ? "is-active" : ""}`}
                    aria-pressed={selected().wallpaper === name}
                    title={name}
                    onClick={() => props.onHydeWallpaper(name)}
                  >
                    <img
                      src={hydeThumbnailUrl(selected().entry.name, name, 320)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                    <span class="hyde-wall-name">{name}</span>
                  </button>
                )}
              </For>
            </div>
            <Show when={selected().entry.source === "local"}>
              <div class="hyde-local-row">
                <span class="bp-hint">Stored locally in Lumo</span>
                <button
                  type="button"
                  class="theme-remove-btn"
                  disabled={Boolean(props.hydeBusy)}
                  onClick={() => props.onRemoveTheme(selected().entry.name)}
                >
                  {props.hydeBusy === selected().entry.name ? "Removing…" : "Remove"}
                </button>
              </div>
            </Show>
          </>
        )}
      </Show>

      <Show when={props.hydeCatalog && hydeThemes().length === 0}>
        <p class="bp-hint px-1">
          No themes installed yet. Download one from the HyDE gallery below or install themes in
          ~/.config/hyde/themes.
        </p>
      </Show>

      <Show when={downloadable().length > 0 || props.hydeError}>
        <div class="theme-downloads">
          <div class="theme-section-head">
            <span class="theme-section-title">Download themes</span>
            <span class="bp-hint">{downloadable().length} from HyDE gallery</span>
          </div>
          <Show when={props.hydeError}>
            <p class="theme-error" role="alert">{props.hydeError}</p>
          </Show>
          <div class="theme-grid">
            <For each={downloadable()}>
              {(item) => {
                const job = () => props.hydeDownloads[item.name];
                const active = () => {
                  const current = job();
                  return Boolean(
                    current &&
                      (current.state === "starting" ||
                        current.state === "downloading" ||
                        current.state === "installing"),
                  );
                };
                const percent = () => Math.max(0, Math.min(100, Math.round(job()?.percent ?? 0)));
                return (
                  <div class="theme-card theme-download-card" title={item.description || item.name}>
                    <span
                      class="theme-card-shot"
                      style={{ "background-image": downloadPreview(item.colors) }}
                    >
                      <Show when={active()}>
                        <span
                          class="theme-progress"
                          role="progressbar"
                          aria-valuemin="0"
                          aria-valuemax="100"
                          aria-valuenow={percent()}
                        >
                          <span class="theme-progress-label">
                            {job()?.state === "starting" ? "Starting…" : `${percent()}%`}
                          </span>
                          <span class="theme-progress-track">
                            <span
                              class="theme-progress-fill"
                              style={{ width: `${percent()}%` }}
                            />
                          </span>
                        </span>
                      </Show>
                    </span>
                    <span class="theme-card-meta">
                      <span class="theme-card-name">{item.name}</span>
                      <span
                        class="theme-card-swatch"
                        style={{ background: item.colors[0] || "#111" }}
                      >
                        <i style={{ background: item.colors[1] || "#f4f4f5" }} />
                      </span>
                    </span>
                    <Show when={item.description}>
                      <span class="theme-download-desc">{item.description}</span>
                    </Show>
                    <button
                      type="button"
                      class="theme-download-btn"
                      disabled={active()}
                      onClick={() => props.onDownloadTheme(item.name)}
                    >
                      {active() ? "Downloading…" : "Download"}
                    </button>
                  </div>
                );
              }}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}
