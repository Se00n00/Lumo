/*
Shared GitHub release metadata helpers for the Lumo product page: asset
classification, platform detection and the best installer selection.
*/

export type ReleaseAssetKind =
  | "appimage"
  | "deb"
  | "rpm"
  | "dmg"
  | "exe"
  | "ipa"
  | "other";

export type ReleaseAsset = {
  name: string;
  url: string;
  size: number;
  kind: ReleaseAssetKind;
};

export type LatestRelease = {
  ok: boolean;
  tag: string;
  version: string;
  name: string;
  url: string;
  published_at: string;
  assets: ReleaseAsset[];
  message?: string;
};

export type ReleasePlatform =
  | "linux"
  | "macos"
  | "windows"
  | "ios"
  | "android"
  | "unknown";

export const GITHUB_REPO = "Se00n00/Lumo";
export const GITHUB_FALLBACK_REPOS = ["Se00n00/VoiceRT"] as const;

/** Classify one GitHub release asset filename into an installer kind. */
export function assetKind(name: string): ReleaseAssetKind {
  const lower = String(name || "").toLowerCase();
  if (lower.endsWith(".appimage")) return "appimage";
  if (lower.endsWith(".deb")) return "deb";
  if (lower.endsWith(".rpm")) return "rpm";
  if (lower.endsWith(".dmg")) return "dmg";
  if (lower.endsWith(".exe")) return "exe";
  if (lower.endsWith(".ipa")) return "ipa";
  return "other";
}

/** Return the asset URL for one installer kind, or empty when missing. */
export function assetUrl(release: LatestRelease | null, kind: ReleaseAssetKind): string {
  return release?.assets.find((asset) => asset.kind === kind)?.url ?? "";
}

/** Guess the visitor platform in the browser for the primary download CTA. */
export function detectPlatform(): ReleasePlatform {
  if (typeof navigator === "undefined") return "unknown";
  const ua = `${navigator.userAgent || ""} ${navigator.platform || ""}`.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (/android/.test(ua)) return "android";
  if (/win/.test(ua)) return "windows";
  if (/mac/.test(ua)) return "macos";
  if (/linux|x11/.test(ua)) return "linux";
  return "unknown";
}

/** Pick the best downloadable installer URL for one platform. */
export function pickDownload(release: LatestRelease | null, platform: ReleasePlatform): string {
  if (!release?.ok) return "";
  const prefs: ReleaseAssetKind[] = platform === "windows"
    ? ["exe"]
    : platform === "macos"
      ? ["dmg"]
      : platform === "ios"
        ? ["ipa"]
        : ["deb", "appimage", "rpm"];
  for (const kind of prefs) {
    const url = assetUrl(release, kind);
    if (url) return url;
  }
  return release.url;
}
