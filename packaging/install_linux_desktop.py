"""
Install or remove a Lumo launcher entry in the Linux application menu.

Contract: writes only under ``XDG_DATA_HOME`` (default ``~/.local/share``)
and refreshes the desktop database when available; used by Linux users who
run a built binary or AppImage without installing a system package.
Dependencies: stdlib only.
"""

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

__all__ = ["DesktopInstaller", "main"]

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ICON = ROOT / "src" / "frontend" / "src-tauri" / "icons" / "icon.png"
CANDIDATE_BINARIES = (
    ROOT / "src" / "frontend" / "src-tauri" / "target" / "release" / "lumo-tauri",
    ROOT / "src" / "frontend" / "src-tauri" / "target" / "debug" / "lumo-tauri",
)


class DesktopInstaller:
    """Write and remove one freedesktop launcher entry for Lumo."""

    def __init__(self, binary: str = "", icon: str = "",
                 uninstall: bool = False) -> None:
        self.binary = str(binary or "").strip()
        self.icon = str(icon or "").strip()
        self.uninstall = bool(uninstall)

    def data_dir(self) -> Path:
        """Resolve the per-user XDG data directory.

        ..
        """
        base = os.environ.get("XDG_DATA_HOME", "").strip()
        return Path(base).expanduser() if base else Path.home() / ".local" / "share"

    def entry_path(self) -> Path:
        """Path of the Lumo desktop entry file.

        ..
        """
        return self.data_dir() / "applications" / "lumo.desktop"

    def icon_dest(self) -> Path:
        """Path where the launcher icon is installed.

        ..
        """
        return self.data_dir() / "icons" / "hicolor" / "512x512" / "apps" / "lumo.png"

    def resolve_binary(self) -> Path:
        """Locate the Lumo executable or exit with a clear error.

        ..
        """
        if self.binary:
            path = Path(self.binary).expanduser().resolve()
            if not path.is_file():
                raise SystemExit(f"binary not found: {path}")
            return path
        found = shutil.which("lumo-tauri")
        if found:
            return Path(found).resolve()
        for candidate in CANDIDATE_BINARIES:
            if candidate.is_file():
                return candidate.resolve()
        raise SystemExit(
            "no lumo-tauri binary found; build the app or pass --binary PATH")

    def resolve_icon(self) -> Path | None:
        """Pick the launcher icon source, if one exists.

        ..
        """
        if self.icon:
            path = Path(self.icon).expanduser().resolve()
            if not path.is_file():
                raise SystemExit(f"icon not found: {path}")
            return path
        if DEFAULT_ICON.is_file():
            return DEFAULT_ICON
        return None

    def entry_text(self, binary: Path, has_icon: bool) -> str:
        """Render the freedesktop desktop entry for this installation.

        ..
        """
        icon = "lumo" if has_icon else "lumo-tauri"
        return "\n".join([
            "[Desktop Entry]",
            "Type=Application",
            "Version=1.0",
            "Name=Lumo",
            "Comment=Local-first AI agent for voice, terminal and files",
            f"Exec={binary}",
            f"Icon={icon}",
            "Terminal=false",
            "Categories=Development;",
            "StartupWMClass=lumo-tauri",
            "StartupNotify=true",
            "Keywords=Lumo;AI;Agent;Assistant;Voice;Terminal;",
            "",
        ])

    def refresh_menu(self) -> None:
        """Refresh the desktop database when the tool is installed.

        ..
        """
        tool = shutil.which("update-desktop-database")
        if not tool:
            return
        subprocess.run([tool, str(self.entry_path().parent)],
                       check=False, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL)

    def install(self) -> Path:
        """Create the menu entry and icon, then refresh the menu cache.

        ..
        """
        binary = self.resolve_binary()
        icon = self.resolve_icon()
        self.entry_path().parent.mkdir(parents=True, exist_ok=True)
        if icon is not None:
            self.icon_dest().parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(icon, self.icon_dest())
        self.entry_path().write_text(
            self.entry_text(binary, icon is not None), encoding="utf-8")
        self.refresh_menu()
        return self.entry_path()

    def remove(self) -> None:
        """Delete the menu entry and icon installed by this script.

        ..
        """
        for path in (self.entry_path(), self.icon_dest()):
            if path.exists():
                path.unlink()
        self.refresh_menu()


def main(argv: list[str] | None = None) -> int:
    """Install or remove the Linux desktop launcher from the CLI.

    ..
    """
    parser = argparse.ArgumentParser(description="install Lumo in the Linux app menu")
    parser.add_argument("--binary", default="", help="path to lumo-tauri or an AppImage")
    parser.add_argument("--icon", default="", help="path to a PNG icon")
    parser.add_argument("--uninstall", action="store_true",
                        help="remove the launcher entry and icon")
    args = parser.parse_args(argv)
    installer = DesktopInstaller(args.binary, args.icon, args.uninstall)
    if installer.uninstall:
        installer.remove()
        print("removed Lumo from the application menu")
        return 0
    entry = installer.install()
    print(f"installed Lumo launcher: {entry}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
