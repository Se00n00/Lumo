"""HyDE theme catalog, local store and gallery downloads.

Contract: scans ``~/.config/hyde`` plus the local Lumo theme store into plain
dicts, and downloads gallery themes into the Lumo data dir. Dependencies:
stdlib + optional Pillow. Used by: src.server.routes.hyde.
"""

import hashlib
import io
import json
import os
import re
import shutil
import tarfile
import tempfile
import threading
import time
import zlib
from pathlib import Path, PurePosixPath
from urllib.parse import quote
from urllib.request import Request, urlopen

from src.paths import LumoPaths

try:
    from PIL import Image
except Exception:  # pragma: no cover - optional thumbnailer
    Image = None  # type: ignore

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"}
_HYDE_ROOT = Path.home() / ".config" / "hyde"
_THEMES_DIR = _HYDE_ROOT / "themes"
_CONF = _HYDE_ROOT / "hyde.conf"
_THUMB_DIR = Path.home() / ".cache" / "lumo" / "hyde-thumbs"
_GALLERY_URL = (
    "https://raw.githubusercontent.com/HyDE-Project/hyde-gallery/"
    "hyde-gallery/hyde-themes.json"
)
_GALLERY_CACHE = Path.home() / ".cache" / "lumo" / "hyde-gallery.json"
_SIZE_CACHE = Path.home() / ".cache" / "lumo" / "hyde-sizes.json"
_GALLERY_TTL = 6 * 60 * 60
_MAX_ARCHIVE_BYTES = 512 * 1024 * 1024
_JOBS: dict[str, dict] = {}
_JOBS_LOCK = threading.Lock()
_SIZE_LOCK = threading.Lock()
_DOWNLOAD_STATES = ("downloading", "installing")
_LINK_RE = re.compile(
    r"^https?://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)"
    r"(?:\.git)?(?:/tree/(.+?))?/?$"
)
_HEX_RE = re.compile(r"([0-9a-fA-F]{6})\b")
_HYPR_RGBA_HEX = re.compile(r"rgba\(\s*([0-9a-fA-F]{6})[0-9a-fA-F]{0,2}\s*\)")
_HYPR_RGBA_RGB = re.compile(r"rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})")
_KITTY_LINE = re.compile(r"^\s*([a-z_]+)\s+(#[0-9a-fA-F]{6})\b")


def _natural_key(name: str) -> list:
    """Sort key that orders wallpaper names naturally.

    ..
    """
    parts = re.split(r"(\d+)", name.lower())
    return [int(part) if part.isdigit() else part for part in parts]


def _luminance(hex_color: str) -> float:
    """Relative brightness of one #rrggbb color (0 darkest, 1 lightest).

    ..
    """
    raw = hex_color.lstrip("#")
    if len(raw) != 6:
        return 0.0
    r = int(raw[0:2], 16) / 255.0
    g = int(raw[2:4], 16) / 255.0
    b = int(raw[4:6], 16) / 255.0
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _kitty_colors(path: Path) -> dict:
    """Read named colors and font family from one kitty.theme file.

    ..
    """
    out: dict = {}
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return out
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        match = _KITTY_LINE.match(line)
        if match:
            out[match.group(1)] = match.group(2).lower()
            continue
        font = re.match(r"^\s*font_family\s+(.+?)\s*$", line)
        if font:
            out["font_family"] = font.group(1).strip().strip('"\'')
    return out


def _hypr_colors(path: Path) -> dict:
    """Read active border colors and font from one hypr.theme file.

    ..
    """
    out: dict = {"colors": [], "font": ""}
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return out
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("$FONT") and "=" in stripped:
            out["font"] = stripped.split("=", 1)[1].strip().strip('"\'')
        if "col.active_border" not in stripped:
            continue
        hexes = _HYPR_RGBA_HEX.findall(stripped)
        if hexes:
            out["colors"].extend(f"#{value.lower()}" for value in hexes)
        else:
            for r, g, b in _HYPR_RGBA_RGB.findall(stripped):
                out["colors"].append(
                    f"#{min(255, int(r)):02x}{min(255, int(g)):02x}{min(255, int(b)):02x}"
                )
    return out


def _palette(theme_dir: Path) -> dict:
    """Derive a small app palette from one HyDE theme's kitty/hypr files.

    ..
    """
    kitty = _kitty_colors(theme_dir / "kitty.theme")
    hypr = _hypr_colors(theme_dir / "hypr.theme")
    background = kitty.get("background") or "#101014"
    foreground = kitty.get("foreground") or "#f4f4f5"
    accent = (
        (hypr["colors"][0] if hypr["colors"] else "")
        or kitty.get("cursor")
        or kitty.get("active_tab_background")
        or kitty.get("color4")
        or kitty.get("selection_background")
        or "#38bdf8"
    )
    accent2 = (
        (hypr["colors"][1] if len(hypr["colors"]) > 1 else "")
        or kitty.get("color5")
        or kitty.get("selection_background")
        or accent
    )
    return {
        "background": background,
        "foreground": foreground,
        "accent": accent,
        "accent2": accent2,
        "dark": _luminance(background) < 0.5,
    }


def _font(theme_dir: Path) -> str:
    """Pick the theme's display font, falling back to JetBrains Mono.

    ..
    """
    kitty = _kitty_colors(theme_dir / "kitty.theme")
    hypr = _hypr_colors(theme_dir / "hypr.theme")
    return str(kitty.get("font_family") or hypr.get("font") or "JetBrains Mono")


def _wallpapers(theme_dir: Path) -> list:
    """List wallpaper image/gif names for one theme directory.

    ..
    """
    folder = theme_dir / "wallpapers"
    try:
        entries = [
            path.name for path in folder.iterdir()
            if path.is_file() and path.suffix.lower() in IMAGE_EXTS
            and not path.name.startswith(".")
        ]
    except OSError:
        return []
    return sorted(entries, key=_natural_key)


def _active_wallpaper(theme_dir: Path, wallpapers: list) -> str:
    """Resolve wall.set symlink to the theme's current wallpaper name.

    ..
    """
    link = theme_dir / "wall.set"
    try:
        if link.exists():
            resolved = link.resolve()
            if resolved.parent.name == "wallpapers" and resolved.name in wallpapers:
                return resolved.name
    except OSError:
        pass
    return wallpapers[0] if wallpapers else ""


def _local_themes_dir() -> Path:
    """Local store for themes downloaded inside Lumo.

    ..
    """
    return Path(LumoPaths.themes_dir())


def _theme_dirs() -> list:
    """Theme directories with source, local store shadowing system HyDE.

    ..
    """
    found: dict[str, tuple[Path, str]] = {}
    for root, source in ((_local_themes_dir(), "local"), (_THEMES_DIR, "system")):
        try:
            paths = [path for path in root.iterdir() if path.is_dir()]
        except OSError:
            continue
        for path in paths:
            if path.name not in found and not path.name.startswith("."):
                found[path.name] = (path, source)
    return [found[name] for name in sorted(found, key=str.lower)]


def _active_theme_name(names: list) -> str:
    """Parse the active HyDE theme name from hyde.conf.

    ..
    """
    try:
        text = _CONF.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    match = re.search(r'hydeTheme\s*=\s*"?([^"\n]+)"?', text)
    if match:
        wanted = match.group(1).strip()
        for name in names:
            if name.lower() == wanted.lower():
                return name
    return names[0] if names else ""


def _theme_entry(theme_dir: Path, source: str = "system") -> dict | None:
    """Build one catalog entry for a HyDE theme directory.

    ..
    """
    wallpapers = _wallpapers(theme_dir)
    if not wallpapers:
        return None
    return {
        "name": theme_dir.name,
        "wallpapers": wallpapers,
        "activeWallpaper": _active_wallpaper(theme_dir, wallpapers),
        "palette": _palette(theme_dir),
        "font": _font(theme_dir),
        "source": source,
        "removable": source == "local",
    }


def catalog() -> dict:
    """Return installed HyDE themes, active selection and palettes.

    ..
    """
    themes = []
    for path, source in _theme_dirs():
        entry = _theme_entry(path, source)
        if entry is not None:
            themes.append(entry)
    names = [entry["name"] for entry in themes]
    active_name = _active_theme_name(names)
    active = next((entry for entry in themes if entry["name"] == active_name), None)
    return {
        "root": str(_THEMES_DIR),
        "localRoot": str(_local_themes_dir()),
        "active": {
            "theme": active["name"] if active else "",
            "wallpaper": active["activeWallpaper"] if active else "",
        },
        "themes": themes,
    }


def wallpaper_path(theme: str, name: str) -> Path | None:
    """Resolve one wallpaper inside an installed HyDE theme, or None.

    ..
    """
    theme = str(theme or "").strip()
    name = str(name or "").strip()
    if not theme or not name or os.path.basename(name) != name:
        return None
    theme_dir = next((path for path, _source in _theme_dirs() if path.name == theme), None)
    if theme_dir is None:
        return None
    path = theme_dir / "wallpapers" / name
    if path.suffix.lower() not in IMAGE_EXTS:
        return None
    try:
        return path if path.is_file() else None
    except OSError:
        return None


def thumbnail(theme: str, name: str, width: int = 320) -> tuple[bytes, str] | None:
    """Render a cached JPEG thumbnail for one HyDE wallpaper, when possible.

    ..
    """
    path = wallpaper_path(theme, name)
    if path is None or Image is None:
        return None
    try:
        width = max(120, min(640, int(width)))
        stat = path.stat()
        key = f"{theme}|{name}|{stat.st_mtime_ns}|{width}"
        digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:20]
        cache = _THUMB_DIR / f"{digest}.jpg"
        if cache.is_file():
            return cache.read_bytes(), "image/jpeg"
        with Image.open(path) as image:
            if getattr(image, "is_animated", False):
                image.seek(0)
            if image.mode not in ("RGB", "L"):
                image = image.convert("RGB")
            image.thumbnail((width, width), Image.Resampling.LANCZOS)
            buffer = io.BytesIO()
            image.save(buffer, "JPEG", quality=78, optimize=True)
        data = buffer.getvalue()
        _THUMB_DIR.mkdir(parents=True, exist_ok=True)
        tmp = cache.with_suffix(".tmp")
        tmp.write_bytes(data)
        os.replace(tmp, cache)
        return data, "image/jpeg"
    except Exception:
        return None


def _safe_theme_name(name: str) -> bool:
    """True when a theme name is a safe single directory component.

    ..
    """
    text = str(name or "")
    return (
        bool(text)
        and len(text) <= 64
        and text not in (".", "..")
        and "/" not in text
        and "\\" not in text
        and "\x00" not in text
    )


def _parse_link(link: str) -> dict | None:
    """Split one HyDE gallery GitHub link into owner, repo and branch.

    ..
    """
    match = _LINK_RE.match(str(link or "").strip())
    if not match:
        return None
    return {
        "owner": match.group(1),
        "repo": match.group(2),
        "branch": (match.group(3) or "").strip(),
    }


def _parse_gallery_text(text: str) -> list:
    """Parse the concatenated JSON arrays in the HyDE gallery index.

    ..
    """
    merged = re.sub(r"\]\s*\[", ",", text)
    if not merged.lstrip().startswith("["):
        return []
    data = json.loads(merged)
    return data if isinstance(data, list) else []


def _fetch_text(url: str, timeout: float = 10.0) -> str:
    """GET one UTF-8 text resource with a short timeout.

    ..
    """
    request = Request(url, headers={"User-Agent": "lumo/1.0"})
    with urlopen(request, timeout=timeout) as response:
        return response.read().decode("utf-8", errors="replace")


def _gallery_items() -> list:
    """Return the HyDE gallery index, cached locally for offline reuse.

    ..
    """
    cache = _GALLERY_CACHE
    try:
        if cache.is_file() and time.time() - cache.stat().st_mtime < _GALLERY_TTL:
            return _parse_gallery_text(cache.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    try:
        items = _parse_gallery_text(_fetch_text(_GALLERY_URL))
        if items:
            cache.parent.mkdir(parents=True, exist_ok=True)
            tmp = cache.with_name(f"hyde-gallery.{threading.get_ident()}.tmp")
            tmp.write_text(json.dumps(items), encoding="utf-8")
            os.replace(tmp, cache)
        return items
    except (OSError, ValueError):
        pass
    try:
        if cache.is_file():
            return _parse_gallery_text(cache.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    return []


def _gallery_themes() -> list:
    """Normalized downloadable entries from the HyDE gallery index.

    ..
    """
    rows = []
    for item in _gallery_items():
        if not isinstance(item, dict):
            continue
        name = str(item.get("THEME") or "").strip()
        link = _parse_link(str(item.get("LINK") or ""))
        if not name or link is None or not _safe_theme_name(name):
            continue
        colors = [
            color for color in item.get("COLORSCHEME", [])
            if isinstance(color, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", color)
        ][:2]
        owner_url = str(item.get("OWNER") or "").rstrip("/")
        link_text = f"https://github.com/{link['owner']}/{link['repo']}"
        if link["branch"]:
            link_text += f"/tree/{link['branch']}"
        rows.append({
            "name": name,
            "description": str(item.get("DESCRIPTION") or "").strip(),
            "author": owner_url.rsplit("/", 1)[-1] if owner_url else link["owner"],
            "owner": owner_url,
            "link": link_text,
            "colors": colors,
            "repo_owner": link["owner"],
            "repo": link["repo"],
            "branch": link["branch"],
        })
    return rows


def available() -> dict:
    """List downloadable HyDE gallery themes and whether each is installed.

    ..
    """
    installed = {entry["name"].lower() for entry in catalog()["themes"]}
    themes = []
    for item in _gallery_themes():
        themes.append({
            "name": item["name"],
            "description": item["description"],
            "author": item["author"],
            "owner": item["owner"],
            "link": item["link"],
            "colors": item["colors"],
            "installed": item["name"].lower() in installed,
        })
    return {"themes": themes, "root": str(_local_themes_dir())}


def _download_file(url: str, dest: Path, timeout: float = 120.0, progress=None) -> None:
    """Stream one remote archive to disk, reporting unpacked byte progress.

    ..
    """
    request = Request(url, headers={"User-Agent": "lumo/1.0"})
    with urlopen(request, timeout=timeout) as response, dest.open("wb") as out:
        unpacker = zlib.decompressobj(16 + zlib.MAX_WBITS)
        received = 0
        unpacked = 0
        while True:
            chunk = response.read(64 * 1024)
            if not chunk:
                break
            out.write(chunk)
            received += len(chunk)
            unpacked += len(unpacker.decompress(chunk))
            if progress is not None:
                progress(received, unpacked)


def _extract_archive(archive: Path, dest: Path) -> None:
    """Safely unpack a GitHub tar.gz and strip the repo-branch root folder.

    ..
    """
    total = 0
    with tarfile.open(archive, "r:gz") as tar:
        for member in tar.getmembers():
            if member.name.startswith("/") or "\\" in member.name:
                continue
            parts = PurePosixPath(member.name).parts
            if len(parts) < 2:
                continue
            rel = Path(*parts[1:])
            if rel.is_absolute() or any(part in ("..", "") for part in rel.parts):
                continue
            target = dest / rel
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                total += max(0, member.size)
                if total > _MAX_ARCHIVE_BYTES:
                    raise ValueError("theme archive is too large")
                target.parent.mkdir(parents=True, exist_ok=True)
                source = tar.extractfile(member)
                if source is None:
                    continue
                with source, target.open("wb") as out:
                    shutil.copyfileobj(source, out)


def _find_theme_root(extract_dir: Path, name: str = "") -> Path | None:
    """Find the folder holding wallpapers/ inside an extracted archive.

    ..
    """
    matches = []
    for current, dirs, _files in os.walk(extract_dir):
        dirs[:] = [entry for entry in dirs if entry != ".git"]
        path = Path(current)
        if _wallpapers(path):
            matches.append(path)
            dirs[:] = []
    if not matches:
        return None
    wanted = str(name or "").lower()
    preferred = [path for path in matches if path.name.lower() == wanted]
    return preferred[0] if preferred else matches[0]


def _default_branch(owner: str, repo: str) -> str:
    """Resolve one GitHub repository's default branch name.

    ..
    """
    text = _fetch_text(f"https://api.github.com/repos/{owner}/{repo}", timeout=10.0)
    data = json.loads(text)
    return str(data.get("default_branch") or "") if isinstance(data, dict) else ""


def _tree_bytes(owner: str, repo: str, branch: str) -> int:
    """Total uncompressed blob bytes for one GitHub branch, cached locally.

    ..
    """
    key = f"{owner}/{repo}@{branch}"
    with _SIZE_LOCK:
        try:
            cached = json.loads(_SIZE_CACHE.read_text(encoding="utf-8"))
            if isinstance(cached, dict) and isinstance(cached.get(key), int):
                return int(cached[key])
        except (OSError, ValueError):
            pass
    try:
        text = _fetch_text(
            f"https://api.github.com/repos/{owner}/{repo}/git/trees/"
            f"{quote(branch, safe='')}?recursive=1",
            timeout=10.0,
        )
        data = json.loads(text)
    except (OSError, ValueError):
        return 0
    tree = data.get("tree") if isinstance(data, dict) else None
    if not isinstance(tree, list):
        return 0
    total = sum(
        int(item.get("size") or 0)
        for item in tree
        if isinstance(item, dict) and item.get("type") == "blob"
    )
    if total <= 0:
        return 0
    with _SIZE_LOCK:
        try:
            cached = json.loads(_SIZE_CACHE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            cached = {}
        if not isinstance(cached, dict):
            cached = {}
        cached[key] = total
        try:
            _SIZE_CACHE.parent.mkdir(parents=True, exist_ok=True)
            tmp = _SIZE_CACHE.with_name(f"hyde-sizes.{threading.get_ident()}.tmp")
            tmp.write_text(json.dumps(cached), encoding="utf-8")
            os.replace(tmp, _SIZE_CACHE)
        except OSError:
            pass
    return total


def install_theme(name: str, progress=None, phase=None) -> dict:
    """Download one HyDE gallery theme into the local Lumo theme store.

    ..
    """
    wanted = str(name or "").strip()
    item = next(
        (row for row in _gallery_themes() if row["name"].lower() == wanted.lower()),
        None,
    )
    if item is None:
        return {"kind": "error", "message": f"theme not found in HyDE gallery: {wanted or '(empty)'}"}
    owner, repo, branch = item["repo_owner"], item["repo"], item["branch"]
    local = _local_themes_dir()
    local.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".download-", dir=str(local)))
    target = local / item["name"]
    try:
        resolved = branch or _default_branch(owner, repo)
        if not resolved:
            return {"kind": "error", "message": f"no branch found for {owner}/{repo}"}
        total = _tree_bytes(owner, repo, resolved) if progress is not None else 0

        def on_bytes(received: int, unpacked: int) -> None:
            percent = min(95, int(unpacked * 95 / total)) if total > 0 else 0
            progress(percent, received, total)

        archive = staging / "theme.tar.gz"
        _download_file(
            f"https://codeload.github.com/{owner}/{repo}/tar.gz/refs/heads/"
            f"{quote(resolved, safe='')}",
            archive,
            progress=on_bytes if progress is not None else None,
        )
        if phase is not None:
            phase()
        extract_dir = staging / "extract"
        extract_dir.mkdir()
        _extract_archive(archive, extract_dir)
        root = _find_theme_root(extract_dir, item["name"])
        if root is None:
            return {"kind": "error", "message": f"{item['name']} archive has no wallpapers"}
        if target.exists():
            shutil.rmtree(target)
        os.replace(root, target)
    except (OSError, tarfile.TarError, ValueError, json.JSONDecodeError, zlib.error) as exc:
        return {"kind": "error", "message": f"download failed: {exc}"}
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    entry = _theme_entry(target, "local")
    if entry is None:
        shutil.rmtree(target, ignore_errors=True)
        return {"kind": "error", "message": f"{item['name']} has no usable wallpapers"}
    return {"kind": "theme", "theme": entry, "catalog": catalog()}


def _set_job(name: str, **fields) -> None:
    """Patch one theme download job under the jobs lock.

    ..
    """
    with _JOBS_LOCK:
        job = _JOBS.setdefault(
            name,
            {"name": name, "state": "downloading", "percent": 0,
             "received": 0, "total": 0, "message": ""},
        )
        job.update(fields)


def _run_download(name: str) -> None:
    """Worker: install one theme while publishing its job progress.

    ..
    """
    _set_job(name, state="downloading", percent=0, received=0, total=0, message="")

    def on_progress(percent: int, received: int, total: int) -> None:
        _set_job(name, state="downloading", percent=percent, received=received, total=total)

    def on_phase() -> None:
        _set_job(name, state="installing", percent=96)

    result = install_theme(name, progress=on_progress, phase=on_phase)
    if result.get("kind") == "theme":
        _set_job(name, state="done", percent=100, message="")
    else:
        _set_job(name, state="error", message=str(result.get("message") or "download failed"))


def start_theme_download(name: str) -> dict:
    """Start one background theme download; multiple themes may run at once.

    ..
    """
    wanted = str(name or "").strip()
    item = next(
        (row for row in _gallery_themes() if row["name"].lower() == wanted.lower()),
        None,
    )
    if item is None:
        return {"kind": "error", "message": f"theme not found in HyDE gallery: {wanted or '(empty)'}"}
    canonical = item["name"]
    with _JOBS_LOCK:
        existing = _JOBS.get(canonical)
        if existing and existing.get("state") in _DOWNLOAD_STATES:
            return {"kind": "error", "message": f"{canonical} is already downloading"}
        _JOBS[canonical] = {
            "name": canonical, "state": "downloading", "percent": 0,
            "received": 0, "total": 0, "message": "",
        }
    worker = threading.Thread(target=_run_download, args=(canonical,), daemon=True)
    worker.start()
    return {"kind": "started", "name": canonical}


def download_status() -> dict:
    """Snapshot of theme download jobs keyed by theme name.

    ..
    """
    with _JOBS_LOCK:
        return {"downloads": {name: dict(job) for name, job in _JOBS.items()}}


def remove_theme(name: str) -> dict:
    """Delete one theme stored in the local Lumo theme store.

    ..
    """
    wanted = str(name or "").strip()
    if not _safe_theme_name(wanted):
        return {"kind": "error", "message": "invalid theme name"}
    target = _local_themes_dir() / wanted
    if not target.is_dir():
        return {"kind": "error", "message": f"theme not stored locally: {wanted}"}
    try:
        shutil.rmtree(target)
    except OSError as exc:
        return {"kind": "error", "message": f"remove failed: {exc}"}
    return {"kind": "theme", "removed": wanted, "catalog": catalog()}
