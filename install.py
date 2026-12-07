#!/usr/bin/env python3
"""
Desktop installer/updater for ZenoThistle.
Builds in a temporary staging folder, then swaps the completed app into place.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import platform
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
ZENO_DIR = BASE_DIR / "zeno"
APP_DIR_NAME = "ZenoThistle"
PERSISTENT_FILES = (
    ".env",
    "actions.log",
    "agent_runs.json",
    "assistant_chats.json",
    "chats.json",
    "chats.json.bak",
    "memory.md",
    "permissions.json",
    "safety.db",
    "safety.db-journal",
    "safety.db-shm",
    "safety.db-wal",
)
PERSISTENT_DIRECTORIES = ("memory_lobes", "screenshots")
PERSISTENT_NESTED_FILES = (Path("config") / "agent_safety.json",)


def _ensure_venv() -> None:
    """Re-exec under .venv Python if available and not already active."""
    venv_py = BASE_DIR / ".venv" / "Scripts" / "python.exe"
    if sys.prefix == sys.base_prefix and venv_py.is_file():
        try:
            code = subprocess.call([str(venv_py), str(Path(__file__).resolve()), *sys.argv[1:]])
            sys.exit(code)
        except KeyboardInterrupt:
            sys.exit(0)


def default_install_dir() -> Path:
    """Return the standard per-user install location."""
    programs_dir = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "Programs"
    return programs_dir / APP_DIR_NAME


def read_desktop_shortcut_target() -> Path | None:
    """Read the target of an existing ZenoThistle desktop shortcut on Windows."""
    if sys.platform != "win32":
        return None

    ps_script = (
        "$desktop = [Environment]::GetFolderPath('Desktop'); "
        "$shell = New-Object -ComObject WScript.Shell; "
        "$names = @('ZenoThistle.lnk', 'Zeno Desktop AI Assistant.lnk', 'Zeno AI Assistant.lnk'); "
        "foreach ($name in $names) { "
        "$path = Join-Path $desktop $name; "
        "if (Test-Path $path) { "
        "$shortcut = $shell.CreateShortcut($path); "
        "if ($shortcut.TargetPath) { Write-Output $shortcut.TargetPath; break } "
        "} }"
    )
    result = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        print(f"[-] Warning: Could not inspect the desktop shortcut: {result.stderr.strip()}")
        return None
    target_text = result.stdout.strip()
    return Path(target_text) if target_text else None


def find_existing_install(default_dir: Path) -> Path | None:
    """Scan common install roots and prefer a shortcut or standard-location match."""
    candidates = scan_existing_installs()
    shortcut_target = read_desktop_shortcut_target()
    if (
        shortcut_target
        and shortcut_target.name.lower() in {"zenothistle.exe", "zeno.exe"}
        and shortcut_target.is_file()
    ):
        shortcut_dir = shortcut_target.parent.resolve()
        return shortcut_dir
    resolved_default = default_dir.resolve()
    if resolved_default in candidates:
        return resolved_default
    if len(candidates) == 1:
        return candidates[0]
    if len(candidates) > 1:
        print("\nMultiple ZenoThistle installations were found:")
        for index, candidate in enumerate(candidates, start=1):
            print(f"  [{index}] {candidate}")
        while True:
            choice = input("Choose the installation to update: ").strip()
            if choice.isdigit() and 1 <= int(choice) <= len(candidates):
                return candidates[int(choice) - 1]
            print(f"Enter a number from 1 to {len(candidates)}.")
    return None


def scan_existing_installs(search_roots: list[Path] | None = None) -> list[Path]:
    """Search common per-user and system app folders for packaged Zeno executables."""
    if search_roots is None:
        home = Path.home()
        search_roots = [home, default_install_dir().parent]
        local_app_data = os.environ.get("LOCALAPPDATA")
        if local_app_data:
            search_roots.append(Path(local_app_data) / "Programs")
        for variable in ("ProgramFiles", "ProgramFiles(x86)"):
            directory = os.environ.get(variable)
            if directory:
                search_roots.append(Path(directory))

    skipped_directory_names = {
        "$recycle.bin",
        ".git",
        ".venv",
        "__pycache__",
        "appdata",
        "cache",
        "node_modules",
        "packages",
        "system volume information",
        "temp",
        "windowsapps",
    }
    found: set[Path] = set()
    scan_errors: list[OSError] = []

    def record_scan_error(error: OSError) -> None:
        scan_errors.append(error)

    for search_root in search_roots:
        if not search_root.is_dir():
            continue
        root = search_root.resolve()
        for current, directories, files in os.walk(root, topdown=True, onerror=record_scan_error):
            relative = Path(current).relative_to(root)
            depth = len(relative.parts)
            if depth >= 6:
                directories[:] = []
            else:
                directories[:] = [
                    name for name in directories
                    if name.lower() not in skipped_directory_names
                ]
            if {"ZenoThistle.exe", "Zeno.exe"}.intersection(files):
                found.add(Path(current).resolve())

    if scan_errors:
        print(f"[-] Note: Skipped {len(scan_errors)} inaccessible folder(s) while searching for installs.")
    return sorted(found, key=lambda path: str(path).lower())


def resolve_install_dir(requested_dir: Path | None, default_dir: Path) -> Path:
    """Resolve a user-supplied folder or automatically reuse the existing install."""
    if requested_dir is None:
        return find_existing_install(default_dir) or default_dir

    selected_dir = requested_dir.expanduser()
    if (
        (selected_dir / "ZenoThistle.exe").is_file()
        or (selected_dir / "Zeno.exe").is_file()
        or selected_dir.name.lower() == APP_DIR_NAME.lower()
    ):
        return selected_dir
    return selected_dir / APP_DIR_NAME


def preserve_user_data(old_app_dir: Path, new_app_dir: Path) -> int:
    """Copy known user data from the old packaged runtime into the staged build."""
    roots = (Path("_internal") / "zeno", Path("zeno"))
    new_root = next(
        (new_app_dir / relative for relative in roots if (new_app_dir / relative).is_dir()),
        new_app_dir / roots[0],
    )
    copied = 0
    for relative_root in roots:
        old_root = old_app_dir / relative_root
        if not old_root.is_dir():
            continue

        for name in PERSISTENT_FILES:
            source = old_root / name
            if source.is_file():
                destination = new_root / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, destination)
                copied += 1

        for name in PERSISTENT_DIRECTORIES:
            source = old_root / name
            if source.is_dir():
                destination = new_root / name
                shutil.copytree(source, destination, dirs_exist_ok=True, copy_function=shutil.copy2)
                copied += 1

        for relative_file in PERSISTENT_NESTED_FILES:
            source = old_root / relative_file
            if source.is_file():
                destination = new_root / relative_file
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, destination)
                copied += 1
    return copied


def preserve_project_data(old_app_dir: Path) -> int:
    """Move legacy install-local project stores into stable per-user storage."""
    if os.name == "nt":
        user_data = Path(os.environ.get("APPDATA", str(Path.home() / "AppData" / "Roaming"))) / APP_DIR_NAME
    elif sys.platform == "darwin":
        user_data = Path.home() / "Library" / "Application Support" / APP_DIR_NAME
    else:
        user_data = Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local" / "share"))) / APP_DIR_NAME

    destination_root = user_data / "projects"
    destination_db = destination_root / "projects.db"
    if destination_db.exists():
        return 0

    old_roots = (Path("_internal") / "zeno", Path("zeno"))
    legacy_root = next(
        (old_app_dir / relative / "projects" for relative in old_roots
         if (old_app_dir / relative / "projects" / "projects.db").is_file()),
        None,
    )
    if legacy_root is None:
        return 0

    legacy_db = legacy_root / "projects.db"
    connection = sqlite3.connect(str(legacy_db))
    try:
        project_ids = [str(row[0]) for row in connection.execute("SELECT id FROM projects").fetchall()]
    finally:
        connection.close()

    destination_root.mkdir(parents=True, exist_ok=True)
    copied = 0
    for project_id in project_ids:
        if not project_id or Path(project_id).name != project_id:
            raise ValueError(f"Invalid project identifier in legacy database: {project_id!r}")
        source = legacy_root / project_id
        target = destination_root / project_id
        if source.is_dir() and not target.exists():
            shutil.copytree(source, target, copy_function=shutil.copy2)
            copied += 1

    shutil.copy2(legacy_db, destination_db)
    return copied + 1


def ensure_applications_closed() -> None:
    """Avoid replacing locked files or copying data while either app is running."""
    if sys.platform != "win32":
        return

    result = subprocess.run(
        ["tasklist", "/FO", "CSV", "/NH"],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(f"Could not check whether ZenoThistle is running: {result.stderr.strip()}")

    process_names = {
        row[0].lower()
        for row in csv.reader(result.stdout.splitlines())
        if row
    }
    running = [
        name for name in ("zenothistle.exe", "zeno.exe", "thistlemini.exe")
        if name in process_names
    ]
    if running:
        raise RuntimeError(
            "Close ZenoThistle and ThistleMini before updating, then run `python install.py` again."
        )


def replace_install(staged_app_dir: Path, app_dir: Path, staging_root: Path) -> None:
    """Swap in a completed build and restore the old directory if the swap fails."""
    old_app_dir = staging_root / "previous_install"
    had_old_install = app_dir.exists()
    if had_old_install:
        try:
            app_dir.replace(old_app_dir)
        except OSError as exc:
            raise RuntimeError(
                f"Could not move the existing install at {app_dir}. Close the app and try again."
            ) from exc

    try:
        staged_app_dir.replace(app_dir)
    except BaseException:
        if had_old_install and old_app_dir.exists() and not app_dir.exists():
            old_app_dir.replace(app_dir)
        raise


def saved_mini_autostart() -> bool:
    """Keep the existing Mini startup preference when updating."""
    settings_path = (
        Path(os.environ.get("APPDATA", str(Path.home() / "AppData" / "Roaming")))
        / "ZenoThistle"
        / "mini"
        / "mini_settings.json"
    )
    try:
        settings = json.loads(settings_path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return False
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[-] Warning: Could not read ThistleMini startup preference: {exc}")
        return False
    return bool(settings.get("start_with_windows", False)) if isinstance(settings, dict) else False


def pick_folder_dialog(initial_dir: Path) -> Path | None:
    """Open a native folder picker dialog on Windows (tkinter or PowerShell fallback)."""
    try:
        import tkinter as tk
        from tkinter import filedialog

        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        selected = filedialog.askdirectory(
            title="Choose where to install ZenoThistle",
            initialdir=str(initial_dir if initial_dir.exists() else Path.home()),
        )
        root.destroy()
        return Path(selected) if selected else None
    except Exception:
        pass

    # Fallback: PowerShell FolderBrowserDialog
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
        "$d.Description = 'Choose where to install ZenoThistle'; "
        "$d.ShowNewFolderButton = $true; "
        "if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }"
    )
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_script],
            capture_output=True,
            text=True,
        )
        out = res.stdout.strip()
        return Path(out) if out else None
    except Exception:
        return None


def prompt_install_dir() -> Path:
    """Walk the user through choosing the installation directory."""
    default_dir = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "Programs"
    print("\n==========================================")
    print("       ZenoThistle Desktop Installer      ")
    print("==========================================\n")
    print("How would you like to choose the installation folder?")
    print("  [1] Open Windows Explorer folder picker (Recommended)")
    print(f"  [2] Type / paste a folder path (Default: {default_dir})")
    print("  [q] Cancel installation\n")

    while True:
        choice = input("Select an option [1/2/q] (default 1): ").strip().lower()
        if choice in ("q", "quit", "exit"):
            print("Installation cancelled.")
            sys.exit(0)

        if choice in ("", "1"):
            print("Opening folder picker...")
            picked = pick_folder_dialog(default_dir)
            if picked is not None:
                return picked
            print("No folder selected. Try again or choose [2] to enter a path.")
            continue

        if choice == "2":
            raw = input(f"Enter install folder path [{default_dir}]: ").strip().strip('"')
            target = Path(os.path.expandvars(os.path.expanduser(raw))) if raw else default_dir
            return target

        print("Please enter 1, 2, or q.")


def refresh_windows_icon_cache() -> None:
    """Notify Windows Shell so updated desktop shortcut icons appear immediately."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        SHCNE_ASSOCCHANGED = 0x08000000
        SHCNF_IDLIST = 0x0000
        ctypes.windll.shell32.SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None)
    except Exception:
        pass


def create_desktop_shortcut(exe_path: Path, icon_path: Path) -> None:
    """Create ZenoThistle.lnk on the user's Desktop pointing to the installed exe."""
    desktop_dir = Path.home() / "Desktop"
    # Remove legacy Zeno shortcut if present
    legacy = desktop_dir / "Zeno Desktop AI Assistant.lnk"
    if legacy.exists():
        try:
            legacy.unlink()
        except Exception:
            pass

    shortcut_file = desktop_dir / "ZenoThistle.lnk"
    if shortcut_file.exists():
        try:
            shortcut_file.unlink()
        except Exception:
            pass

    target = str(exe_path).replace("'", "''")
    working = str(exe_path.parent).replace("'", "''")
    icon = str(icon_path if icon_path.exists() else exe_path).replace("'", "''")
    link = str(shortcut_file).replace("'", "''")

    ps_cmd = (
        f"$ws = New-Object -ComObject WScript.Shell; "
        f"$s = $ws.CreateShortcut('{link}'); "
        f"$s.TargetPath = '{target}'; "
        f"$s.WorkingDirectory = '{working}'; "
        f"$s.IconLocation = '{icon},0'; "
        f"$s.Description = 'ZenoThistle Desktop AI Assistant'; "
        f"$s.Save()"
    )
    res = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_cmd],
        capture_output=True,
        text=True,
    )
    if res.returncode == 0:
        refresh_windows_icon_cache()
        print(f"[+] Desktop shortcut created: {shortcut_file}")
    else:
        print(f"[-] Warning: Could not create Desktop shortcut: {res.stderr.strip()}")


def main(argv: list[str] | None = None) -> int:
    _ensure_venv()

    parser = argparse.ArgumentParser(description="Build, install, or update ZenoThistle.")
    parser.add_argument(
        "--install-dir",
        type=Path,
        help="Install into this app folder, or create a ZenoThistle folder inside this directory.",
    )
    shortcut_options = parser.add_mutually_exclusive_group()
    shortcut_options.add_argument("--shortcut", dest="make_shortcut", action="store_true")
    shortcut_options.add_argument("--no-shortcut", dest="make_shortcut", action="store_false")
    parser.set_defaults(make_shortcut=None)
    mini_options = parser.add_mutually_exclusive_group()
    mini_options.add_argument("--install-mini", dest="install_mini", action="store_true")
    mini_options.add_argument("--no-mini", dest="install_mini", action="store_false")
    parser.set_defaults(install_mini=None)
    parser.add_argument(
        "--mini-autostart",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Set whether ThistleMini starts with Windows; by default the existing setting is kept.",
    )
    args = parser.parse_args(argv)

    app_dir = find_existing_install(default_install_dir()) if args.install_dir is None else None
    if app_dir is None:
        selected_dir = args.install_dir if args.install_dir is not None else prompt_install_dir()
        app_dir = resolve_install_dir(selected_dir, default_install_dir())

    install_parent = app_dir.parent
    install_parent.mkdir(parents=True, exist_ok=True)
    is_update = any(
        (app_dir / name).is_file()
        for name in ("ZenoThistle.exe", "Zeno.exe")
    )

    shortcut_target = read_desktop_shortcut_target() if is_update else None
    shortcut_matches_install = bool(
        shortcut_target
        and shortcut_target.name.lower() in {"zenothistle.exe", "zeno.exe"}
        and shortcut_target.parent.resolve() == app_dir.resolve()
    )
    mini_exe_name = "ThistleMini.exe" if os.name == "nt" else "ThistleMini"
    mini_installed = (app_dir / "ThistleMini" / mini_exe_name).is_file()

    if is_update:
        print(f"\n[*] Existing app found. Updating in place: {app_dir}")
        make_shortcut = shortcut_matches_install if args.make_shortcut is None else args.make_shortcut
        install_mini = mini_installed if args.install_mini is None else args.install_mini
        mini_autostart = saved_mini_autostart() if args.mini_autostart is None else args.mini_autostart
    else:
        print(f"\n[*] No existing app found. Starting a fresh install at {app_dir}")
        make_shortcut = True if args.make_shortcut is None else args.make_shortcut
        install_mini = True if args.install_mini is None else args.install_mini
        mini_autostart = False if args.mini_autostart is None else args.mini_autostart

        if args.make_shortcut is None:
            want_shortcut = input("\nCreate a Desktop shortcut for ZenoThistle? [Y/n]: ").strip().lower()
            make_shortcut = want_shortcut in ("", "y", "yes")
        if args.install_mini is None:
            want_mini = input("Install ThistleMini background sidekick add-on? [Y/n]: ").strip().lower()
            install_mini = want_mini in ("", "y", "yes")
        if install_mini and args.mini_autostart is None:
            want_auto = input("Start ThistleMini automatically when Windows powers up? [y/N]: ").strip().lower()
            mini_autostart = want_auto in ("y", "yes")

    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print("[-] PyInstaller is not installed. Run: pip install pyinstaller")
        return 1
    print(f"[*] PyInstaller {PyInstaller.__version__} is available.")

    os_name = platform.system().lower()
    data_sep = ";" if os_name == "windows" else ":"
    icon_file = BASE_DIR / "zeno_icon.ico"
    main_script = ZENO_DIR / "main.py"

    ensure_applications_closed()
    with tempfile.TemporaryDirectory(
        prefix=".zenothistle_update_",
        dir=str(install_parent),
    ) as tmp_dir:
        tmp = Path(tmp_dir)
        staged_dist = tmp / "dist"
        web_dist = tmp / "web_dist"
        work_dir = tmp / "work"
        spec_dir = tmp / "spec"
        staged_dist.mkdir()

        print("\n[1/3] Building frontend assets...")
        npm_cmd = "npm.cmd" if os_name == "windows" else "npm"
        subprocess.run(
            [npm_cmd, "run", "build", "--", "--outDir", str(web_dist), "--emptyOutDir"],
            cwd=BASE_DIR,
            check=True,
        )

        print("[2/3] Packaging ZenoThistle into a temporary staging folder...")
        cmd = [
            sys.executable,
            "-m",
            "PyInstaller",
            f"--name={APP_DIR_NAME}",
            f"--distpath={staged_dist}",
            f"--workpath={work_dir}",
            f"--specpath={spec_dir}",
            "--noconfirm",
            "--clean",
            "--onedir",
            "--windowed",
            f"--add-data={ZENO_DIR / 'resources'}{data_sep}zeno/resources",
            "--collect-all=webview",
            "--collect-all=reportlab",
            "--collect-all=pptx",
            "--copy-metadata=pywebview",
        ]

        if icon_file.exists():
            cmd.append(f"--icon={icon_file}")
            cmd.append(f"--add-data={icon_file}{data_sep}.")
            cmd.append(f"--add-data={icon_file}{data_sep}dist")

        for entry in sorted(web_dist.iterdir()):
            dest = f"dist/{entry.name}" if entry.is_dir() else "dist"
            cmd.append(f"--add-data={entry}{data_sep}{dest}")

        cmd.append(str(main_script))
        subprocess.run(cmd, cwd=BASE_DIR, check=True)
        staged_app_dir = staged_dist / APP_DIR_NAME

        if install_mini:
            print("[2b/3] Packaging ThistleMini add-on...")
            mini_script = BASE_DIR / "mini_main.py"
            mini_cmd = [
                sys.executable,
                "-m",
                "PyInstaller",
                "--name=ThistleMini",
                f"--distpath={staged_app_dir}",
                f"--workpath={tmp / 'work_mini'}",
                f"--specpath={tmp / 'spec_mini'}",
                "--noconfirm",
                "--clean",
                "--onedir",
                "--windowed",
                "--collect-all=webview",
                "--collect-all=pystray",
                "--copy-metadata=pywebview",
                f"--add-data={web_dist / 'mini.html'}{data_sep}dist",
                f"--add-data={web_dist / 'assets'}{data_sep}dist/assets",
            ]
            if icon_file.exists():
                mini_cmd.extend([f"--icon={icon_file}", f"--add-data={icon_file}{data_sep}."])
            mini_cmd.append(str(mini_script))
            subprocess.run(mini_cmd, cwd=BASE_DIR, check=True)

        preserved_items = preserve_user_data(app_dir, staged_app_dir)
        if preserved_items:
            print(f"[+] Preserved {preserved_items} existing app data item(s).")
        preserved_projects = preserve_project_data(app_dir)
        if preserved_projects:
            print(f"[+] Preserved the project database and {preserved_projects - 1} project folder(s).")

        ensure_applications_closed()
        replace_install(staged_app_dir, app_dir, tmp)

    # Copy icon into the installed folder
    installed_icon = app_dir / "zeno_icon.ico"
    if icon_file.exists() and app_dir.is_dir():
        shutil.copy2(icon_file, installed_icon)

    print("[3/3] Finalizing installation...")
    exe_path = app_dir / ("ZenoThistle.exe" if os_name == "windows" else "ZenoThistle")
    if make_shortcut and os_name == "windows" and exe_path.exists():
        create_desktop_shortcut(exe_path, installed_icon)

    mini_exe = app_dir / "ThistleMini" / ("ThistleMini.exe" if os_name == "windows" else "ThistleMini")
    if os_name == "windows":
        try:
            from zeno.mini.settings_mini import save_mini_settings, set_start_with_windows
            registered, registration_message = set_start_with_windows(
                install_mini and mini_autostart,
                exe_override=mini_exe,
            )
            if not registered:
                print(f"[-] Warning: {registration_message}")
            if install_mini:
                save_mini_settings({"start_with_windows": mini_autostart})
            elif registered:
                print("[+] Removed ThistleMini from Windows startup.")
            if install_mini and mini_autostart and registered:
                print("[+] Registered ThistleMini to start on Windows power up.")
        except Exception as exc:
            print(f"[-] Warning: Could not update ThistleMini startup registration: {exc}")

    print("\n==========================================")
    print("   ZenoThistle Ready!                      ")
    print("==========================================")
    print(f"Installed at: {app_dir}")
    print(f"Executable:   {exe_path}\n")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\nInstallation cancelled.")
        sys.exit(0)
    except (OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        print(f"\n[-] Installation failed: {exc}")
        print("    The previous installation was left in place if packaging or replacement failed.")
        sys.exit(1)
