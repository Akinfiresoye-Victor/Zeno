"""
Root launcher for Zeno Desktop AI Assistant.
Forwards execution to zeno.main:main().
"""

import os
import subprocess
import sys
import warnings
from pathlib import Path

os.environ.setdefault("PYTHONUTF8", "1")
os.environ.setdefault("PYTHONIOENCODING", "utf-8")

# Set AppUserModelID on Windows immediately before any windows are created
if sys.platform == "win32":
    try:
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("zeno.ai.desktop.assistant.1.0")
    except Exception:
        pass

# Suppress verbose Google GenAI AFC recommendations and warnings
warnings.filterwarnings("ignore", message=".*automatic function calling.*")
warnings.filterwarnings("ignore", message=".*AFC.*")

# Add project root and zeno directory to sys.path
BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))
if str(BASE_DIR / "zeno") not in sys.path:
    sys.path.insert(0, str(BASE_DIR / "zeno"))

if __name__ == "__main__":
    venv_python = BASE_DIR / ".venv" / "Scripts" / "python.exe"
    # If invoked with system Python, run with virtualenv Python synchronously and wait
    if sys.prefix == sys.base_prefix and venv_python.is_file():
        try:
            code = subprocess.call([str(venv_python), "-X", "utf8", str(Path(__file__).resolve()), *sys.argv[1:]])
            sys.exit(code)
        except KeyboardInterrupt:
            sys.exit(0)

from zeno.main import main

if __name__ == "__main__":
    main()
