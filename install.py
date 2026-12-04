#!/usr/bin/env python3
"""
Interactive Desktop Installer for ZenoThistle.
Builds and installs ZenoThistle.exe into a user-chosen folder without leaving
packaged binaries or dist/build folders in the source workspace.
"""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
ZENO_DIR = BASE_DIR / "zeno"


def _ensure_venv() -> None:
    """Re-exec under .venv Python if available and not already active."""
    venv_py = BASE_DIR / ".venv" / "Scripts" / "python.exe"
    if sys.prefix == sys.base_prefix and venv_py.is_file():
        try:
            code = subprocess.call([str(venv_py), str(Path(__file__).resolve()), *sys.argv[1:]])
            sys.exit(code)
        except KeyboardInterrupt:
            sys.exit(0)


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


def main() -> int:
    _ensure_venv()

    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print("[-] PyInstaller is not installed. Run: pip install pyinstaller")
        return 1

    selected_dir = prompt_install_dir()
    if (selected_dir / "ZenoThistle.exe").exists() or selected_dir.name.lower() == "zenothistle":
        app_dir = selected_dir
        install_parent = selected_dir.parent
        print(f"\n[*] Existing ZenoThistle folder detected at {app_dir} — updating in place.")
    else:
        install_parent = selected_dir
        app_dir = install_parent / "ZenoThistle"
        if (app_dir / "ZenoThistle.exe").exists():
            print(f"\n[*] Existing ZenoThistle install found at {app_dir} — updating in place.")

    install_parent.mkdir(parents=True, exist_ok=True)

    want_shortcut = input("\nCreate a Desktop shortcut for ZenoThistle? [Y/n]: ").strip().lower()
    make_shortcut = want_shortcut in ("", "y", "yes")

    want_mini = input("Install ThistleMini background sidekick add-on as well? [Y/n]: ").strip().lower()
    install_mini = want_mini in ("", "y", "yes")
    mini_autostart = False
    if install_mini:
        want_auto = input("Start ThistleMini automatically when Windows powers up? [y/N]: ").strip().lower()
        mini_autostart = want_auto in ("y", "yes")

    os_name = platform.system().lower()
    data_sep = ";" if os_name == "windows" else ":"
    icon_file = BASE_DIR / "zeno_icon.ico"
    main_script = ZENO_DIR / "main.py"

    with tempfile.TemporaryDirectory(prefix="zenothistle_build_") as tmp_dir:
        tmp = Path(tmp_dir)
        web_dist = tmp / "web_dist"
        work_dir = tmp / "work"
        spec_dir = tmp / "spec"

        print("\n[1/3] Building frontend assets...")
        npm_cmd = "npm.cmd" if os_name == "windows" else "npm"
        subprocess.run(
            [npm_cmd, "run", "build", "--", "--outDir", str(web_dist), "--emptyOutDir"],
            cwd=BASE_DIR,
            check=True,
        )

        print(f"[2/3] Packaging ZenoThistle into {app_dir} ...")
        cmd = [
            sys.executable,
            "-m",
            "PyInstaller",
            "--name=ZenoThistle",
            f"--distpath={install_parent}",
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

        if install_mini:
            print(f"[2b/3] Packaging ThistleMini add-on into {app_dir / 'ThistleMini'} ...")
            mini_script = BASE_DIR / "mini_main.py"
            mini_cmd = [
                sys.executable,
                "-m",
                "PyInstaller",
                "--name=ThistleMini",
                f"--distpath={app_dir}",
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

    # Copy icon into the installed folder
    installed_icon = app_dir / "zeno_icon.ico"
    if icon_file.exists() and app_dir.is_dir():
        shutil.copy2(icon_file, installed_icon)

    print("[3/3] Finalizing installation...")
    exe_path = app_dir / ("ZenoThistle.exe" if os_name == "windows" else "ZenoThistle")
    if make_shortcut and os_name == "windows" and exe_path.exists():
        create_desktop_shortcut(exe_path, installed_icon)

    if install_mini:
        mini_exe = app_dir / "ThistleMini" / ("ThistleMini.exe" if os_name == "windows" else "ThistleMini")
        if mini_autostart and os_name == "windows" and mini_exe.exists():
            try:
                from zeno.mini.settings_mini import save_mini_settings, set_start_with_windows
                set_start_with_windows(True, exe_override=mini_exe)
                save_mini_settings({"start_with_windows": True})
                print("[+] Registered ThistleMini to start on Windows power up.")
            except Exception as exc:
                print(f"[-] Warning: Could not register ThistleMini startup: {exc}")

    print("\n==========================================")
    print("   ZenoThistle Installed Successfully!    ")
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
