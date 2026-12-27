/*
Latest GitHub release proxy for the Lumo product page. Caches the GitHub
API response briefly and normalises asset metadata for the download cards.
*/

import { NextResponse } from "next/server";
import {
  assetKind,
  GITHUB_FALLBACK_REPOS,
  GITHUB_REPO,
  type LatestRelease,
  type ReleaseAsset
} from "@/lib/releases";

export const dynamic = "force-dynamic";

/** Repositories to probe in order: env override, renamed repo, legacy repo. */
function repoCandidates(): string[] {
  const override = (process.env.LUMO_GITHUB_REPO || process.env.NEXT_PUBLIC_GITHUB_REPO || "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  return override ? [override] : [GITHUB_REPO, ...GITHUB_FALLBACK_REPOS];
}

/** Fetch and normalise the latest release from the first reachable repo. */
async function fetchLatestRelease(): Promise<LatestRelease | null> {
  for (const repo of repoCandidates()) {
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Lumo-site"
      },
      next: { revalidate: 300 }
    });
    if (response.status === 404) continue;
    if (!response.ok) return null;
    const raw = (await response.json()) as {
      tag_name?: string;
      html_url?: string;
      name?: string;
      published_at?: string;
      assets?: { name?: string; browser_download_url?: string; size?: number }[];
    };
    const tag = String(raw.tag_name ?? "").trim();
    if (!tag) continue;
    const assets: ReleaseAsset[] = [];
    for (const item of raw.assets ?? []) {
      const name = String(item.name ?? "").trim();
      const url = String(item.browser_download_url ?? "").trim();
      if (!name || !url) continue;
      assets.push({
        name,
        url,
        size: Number(item.size) || 0,
        kind: assetKind(name)
      });
    }
    return {
      ok: true,
      tag,
      version: tag.replace(/^v/i, ""),
      name: String(raw.name ?? tag),
      url: String(raw.html_url ?? `https://github.com/${repo}/releases/latest`),
      published_at: String(raw.published_at ?? ""),
      assets
    };
  }
  return null;
}

/** Build a fallback payload pointing at the public releases page. */
function fallbackRelease(message: string): LatestRelease {
  return {
    ok: false,
    tag: "",
    version: "",
    name: "",
    url: `https://github.com/${GITHUB_REPO}/releases/latest`,
    published_at: "",
    assets: [],
    message
  };
}

/** GET /api/releases/latest — cached latest release for download buttons. */
export async function GET(): Promise<NextResponse> {
  try {
    const release = await fetchLatestRelease();
    if (release) {
      return NextResponse.json(release, {
        headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" }
      });
    }
    return NextResponse.json(fallbackRelease("release lookup failed"), {
      headers: { "Cache-Control": "public, s-maxage=60" }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "release lookup failed";
    return NextResponse.json(fallbackRelease(message), {
      headers: { "Cache-Control": "no-store" }
    });
  }
}
