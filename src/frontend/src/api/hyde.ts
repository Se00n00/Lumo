/**
 * Local HyDE theme catalog client: installed themes, wallpapers and palettes
 * exposed by the desktop backend from ~/.config/hyde plus Lumo's local store.
 *
 * Contract: catalog fetches, URL builders and gallery download/remove actions;
 * no storage. Used by app.tsx and ThemePanel.tsx to render the theme picker.
 */
import { apiFetch, getAPI } from "./client.js";

export type HydePalette = {
  background: string;
  foreground: string;
  accent: string;
  accent2: string;
  dark: boolean;
};

export type HydeThemeInfo = {
  name: string;
  wallpapers: string[];
  activeWallpaper: string;
  palette: HydePalette;
  font: string;
  source?: "local" | "system" | string;
  removable?: boolean;
};

export type HydeCatalog = {
  root: string;
  localRoot?: string;
  active: { theme: string; wallpaper: string };
  themes: HydeThemeInfo[];
};

export type HydeAvailableTheme = {
  name: string;
  description: string;
  author: string;
  owner: string;
  link: string;
  colors: string[];
  installed: boolean;
};

export type HydeAvailable = {
  themes: HydeAvailableTheme[];
  root: string;
};

export type HydeThemeResult = {
  kind: string;
  message?: string;
  theme?: HydeThemeInfo;
};

export type HydeDownloadJob = {
  name: string;
  state: string;
  percent: number;
  received: number;
  total: number;
  message: string;
};

export type HydeDownloads = {
  downloads: Record<string, HydeDownloadJob>;
};

/** Fetch the installed HyDE catalog from the local backend. */
export async function fetchHydeCatalog(): Promise<HydeCatalog | null> {
  if (!getAPI()) return null;
  try {
    const response = await apiFetch(`/hyde/themes`);
    if (!response.ok) return null;
    const data = (await response.json()) as HydeCatalog;
    if (!data || !Array.isArray(data.themes)) return null;
    return data;
  } catch {
    return null;
  }
}

/** Fetch downloadable HyDE gallery themes and installed flags. */
export async function fetchHydeAvailable(): Promise<HydeAvailable | null> {
  if (!getAPI()) return null;
  try {
    const response = await apiFetch(`/hyde/available`);
    if (!response.ok) return null;
    const data = (await response.json()) as HydeAvailable;
    if (!data || !Array.isArray(data.themes)) return null;
    return data;
  } catch {
    return null;
  }
}

/** Start one HyDE gallery download into Lumo's local theme store. */
export async function startHydeDownload(name: string): Promise<HydeThemeResult> {
  if (!getAPI()) return { kind: "error", message: "backend offline" };
  try {
    const response = await apiFetch(`/hyde/themes/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = (await response.json()) as HydeThemeResult;
    if (!response.ok) {
      return { kind: "error", message: String((data as { detail?: string }).detail ?? `HTTP ${response.status}`) };
    }
    return data;
  } catch {
    return { kind: "error", message: `could not start download for ${name}` };
  }
}

/** Fetch progress for running and finished theme downloads. */
export async function fetchHydeDownloads(): Promise<HydeDownloads | null> {
  if (!getAPI()) return null;
  try {
    const response = await apiFetch(`/hyde/themes/downloads`);
    if (!response.ok) return null;
    const data = (await response.json()) as HydeDownloads;
    if (!data || !data.downloads || typeof data.downloads !== "object") return null;
    return data;
  } catch {
    return null;
  }
}

/** Remove one theme stored in Lumo's local theme store. */
export async function removeHydeTheme(name: string): Promise<HydeThemeResult> {
  if (!getAPI()) return { kind: "error", message: "backend offline" };
  try {
    const response = await apiFetch(`/hyde/themes/remove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = (await response.json()) as HydeThemeResult;
    if (!response.ok) {
      return { kind: "error", message: String((data as { detail?: string }).detail ?? `HTTP ${response.status}`) };
    }
    return data;
  } catch {
    return { kind: "error", message: `could not remove ${name}` };
  }
}

/** Absolute URL for one HyDE wallpaper file. */
export function hydeWallpaperUrl(theme: string, name: string): string {
  return `${getAPI()}/hyde/wallpaper?theme=${encodeURIComponent(theme)}&name=${encodeURIComponent(name)}`;
}

/** Absolute URL for a cached HyDE wallpaper thumbnail. */
export function hydeThumbnailUrl(theme: string, name: string, width = 320): string {
  return `${getAPI()}/hyde/thumbnail?theme=${encodeURIComponent(theme)}&name=${encodeURIComponent(name)}&width=${width}`;
}

/** Parse #rrggbb into an [r, g, b] triple, defaulting to neutral gray. */
export function hexToRgb(hex: string): [number, number, number] {
  const raw = String(hex || "").replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return [128, 128, 128];
  return [
    parseInt(raw.slice(0, 2), 16),
    parseInt(raw.slice(2, 4), 16),
    parseInt(raw.slice(4, 6), 16),
  ];
}

/** Pick dark or light ink for text drawn on top of a background color. */
export function contrastInk(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const brightness = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return brightness > 0.58 ? "#0b0b0f" : "#ffffff";
}
