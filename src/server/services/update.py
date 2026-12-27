"""
App update service: running version vs the latest GitHub release.

Contract: plain dict payloads for ``src.server.routes.update`` with a
short in-process cache; reads ``VERSION`` (packaged) or ``pyproject.toml``
(source) and queries the public releases API, touching no app state.
"""

import json
import os
import re
import sys
import time
import tomllib
import urllib.error
import urllib.request
from pathlib import Path

__all__ = ["check", "current_version"]

REPO = "Se00n00/Lumo"
FALLBACK_REPOS = ("Se00n00/VoiceRT",)
RELEASES_URL = f"https://github.com/{REPO}/releases"
CACHE_S = 300.0

_cache: dict = {"at": 0.0, "payload": None}


def _root() -> Path:
    """Repo root in source runs, backend-dist in packaged runs.

    ..
    """
    return Path(__file__).resolve().parents[3]


def _parse(version: str) -> tuple:
    """Numeric X.Y.Z tuple for comparison, () when unparseable.

    ..
    """
    match = re.match(r"v?(\d+)(?:\.(\d+))?(?:\.(\d+))?",
                     str(version or "").strip())
    if not match:
        return ()
    return tuple(int(part or 0) for part in match.groups())


def current_version() -> str:
    """Version from VERSION, then pyproject.toml, else 0.0.0.

    ..
    """
    root = _root()
    stamp = root / "VERSION"
    if stamp.is_file():
        text = stamp.read_text(encoding="utf-8").strip()
        if text:
            return text
    project = root / "pyproject.toml"
    try:
        raw = project.read_text(encoding="utf-8")
        value = str((tomllib.loads(raw).get("project") or {}).get("version")
                    or "").strip()
        if value:
            return value
    except (OSError, tomllib.TOMLDecodeError):
        pass
    return "0.0.0"


def _repos() -> tuple[str, ...]:
    """Repositories to query: explicit override, current name, legacy name.

    ..
    """
    override = os.environ.get("LUMO_GITHUB_REPO", "").strip().strip("/")
    if override:
        return (override,)
    return (REPO, *FALLBACK_REPOS)


def _fetch_latest() -> dict:
    """Latest published release JSON from GitHub (one network boundary).

    ..
    """
    last_missing: Exception | None = None
    for repo in _repos():
        request = urllib.request.Request(
            f"https://api.github.com/repos/{repo}/releases/latest",
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": f"Lumo/{current_version()}",
            })
        try:
            with urllib.request.urlopen(request, timeout=6) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                last_missing = exc
                continue
            raise
    raise last_missing or RuntimeError("no GitHub repository configured")


def _asset_kind(name: str) -> str:
    """Classify one release asset filename into an installer kind.

    ..
    """
    lower = str(name or "").lower()
    if lower.endswith(".appimage"):
        return "appimage"
    if lower.endswith(".deb"):
        return "deb"
    if lower.endswith(".rpm"):
        return "rpm"
    if lower.endswith(".dmg"):
        return "dmg"
    if lower.endswith(".exe"):
        return "exe"
    if lower.endswith(".ipa"):
        return "ipa"
    return "other"


def _release_assets(release: dict) -> list[dict]:
    """Normalise GitHub release assets into safe download entries.

    ..
    """
    assets: list[dict] = []
    for item in release.get("assets") or []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        url = str(item.get("browser_download_url") or "").strip()
        if not name or not url:
            continue
        size = item.get("size")
        assets.append({
            "name": name,
            "url": url,
            "size": int(size) if isinstance(size, (int, float)) else 0,
            "kind": _asset_kind(name),
        })
    return assets


def _pick_download(assets: list[dict]) -> dict | None:
    """Pick the best installer asset for the host operating system.

    ..
    """
    if sys.platform.startswith("win"):
        preferences = ("exe",)
    elif sys.platform == "darwin":
        preferences = ("dmg",)
    else:
        preferences = ("deb", "appimage", "rpm")
    for kind in preferences:
        for asset in assets:
            if asset.get("kind") == kind:
                return asset
    return None


def check(force: bool = False) -> dict:
    """Compare the running version with the latest release. Never raises.

    ..
    """
    now = time.time()
    if (not force and _cache["payload"] is not None
            and now - _cache["at"] < CACHE_S):
        return dict(_cache["payload"])
    current = current_version()
    try:
        release = _fetch_latest()
    except Exception as exc:
        return {"kind": "error", "current": current,
                "message": (f"update check failed: {type(exc).__name__}: "
                            f"{exc}")[:200]}
    tag = str(release.get("tag_name") or "").strip()
    latest = tag.lstrip("v") or current
    old, new = _parse(current), _parse(latest)
    available = (new > old) if (old and new) else (latest != current)
    assets = _release_assets(release)
    download = _pick_download(assets)
    page_url = str(release.get("html_url") or RELEASES_URL)
    payload = {
        "kind": "ok",
        "current": current,
        "latest": latest,
        "tag": tag,
        "update_available": bool(available),
        "url": page_url,
        "download_url": str(download.get("url")) if download else page_url,
        "download_name": str(download.get("name")) if download else "",
        "assets": assets,
        "name": str(release.get("name") or ""),
        "notes": str(release.get("body") or "")[:4000],
        "published_at": str(release.get("published_at") or ""),
    }
    _cache.update({"at": now, "payload": payload})
    return dict(payload)
