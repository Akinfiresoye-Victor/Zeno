@echo off
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\pythonw.exe" (
    start "" ".venv\Scripts\pythonw.exe" -m zeno.mini --minimized %*
) else (
    start "" pythonw -m zeno.mini --minimized %*
)
