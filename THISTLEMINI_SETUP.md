# ThistleMini Setup & Usage Guide

ThistleMini is a lightweight, always-running background sidekick for **ZenoThistle**. It lives in the Windows system tray, summons a command bar via global hotkeys, runs short errands autonomously under **Zeno Orchid** safety rules, and includes the **Thistle** pixel mascot.

---

## 1. Prerequisites

- **Windows 10/11** (primary target; macOS/Linux have fallbacks without Windows global hotkeys).
- **Python 3.11+** (the repo's `.venv` uses Python 3.14).
- **Node.js & npm** (to build the `mini.html` frontend bundle).

---

## 2. Installation & Build

From the repository root (`zeno-ai-assistant`):

1. **Install Python dependencies** (includes `pystray`, `watchdog`, `Pillow`, `pywebview`, `pyperclip`, `mss`, `psutil`):
   ```powershell
   .venv\Scripts\python.exe -m pip install -r requirements.txt
   ```

2. **Install Node dependencies & build the frontend** (generates `dist/mini.html` and `dist/assets/`):
   ```powershell
   npm install
   npm run build
   ```

3. **Verify everything works**:
   ```powershell
   .venv\Scripts\python.exe -m zeno.mini --selftest
   .venv\Scripts\python.exe -m unittest test_mini.py test_zeno.py
   ```

---

## 3. Configure AI Provider (API Key or Local Ollama)

ThistleMini reads the same `zeno/.env` file as ZenoThistle:

- **Cloud (Fast / Smart mode)**: Set `GEMINI_API_KEY` in `zeno/.env`.
  - **Fast** (default): uses `gemini-3.5-flash-lite` and escalates to `gemini-3.8-flash` only if needed.
  - **Smart**: uses `gemini-3.8-flash`.
- **Local-only (Ollama)**:
  1. Start [Ollama](https://ollama.com/) locally (default URL `http://localhost:11434`) and pull a model (e.g., `ollama pull llama3.2`).
  2. Open ThistleMini **Settings -> General -> Model Routing -> Local-only**.
  3. In Local-only mode, nothing is ever sent to a remote provider. (If no `GEMINI_API_KEY` is configured, ThistleMini automatically falls back to local Ollama.)

---

## 4. Running ThistleMini

- **Background tray mode (recommended)**:
  Double-click `run_thistlemini.bat` or run:
  ```powershell
  .venv\Scripts\python.exe -m zeno.mini --minimized
  ```
- **Start and show the command bar immediately**:
  ```powershell
  .venv\Scripts\python.exe -m zeno.mini
  ```
- **Single-instance behavior**: Launching a second copy automatically brings up the running Command Bar and exits.
- **Start with Windows**: Enable **Start with Windows (HKCU Run)** in **Settings -> General** (no admin rights required).

---

## 5. Default Hotkeys & Controls

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+Alt+Space` | Summon / focus the Command Bar |
| `Ctrl+Alt+Enter` | Capture selected text and run it as an errand |
| `Ctrl+Alt+Shift+X` | **Panic Stop** — cancel all errands, pause Mini, switch to `Ask` mode |
| `Enter` | Submit errand and hide the bar (fire-and-forget) |
| `Ctrl+Enter` | Submit errand and keep the bar open |
| `Esc` | Hide the bar |

All hotkeys can be rebound in **Settings -> Hotkeys** using the key-capture button. If a combo is already taken by another app, ThistleMini warns you and offers alternatives.

---

## 6. Slash Commands

- `/note <text>` — Save a quick note locally (instant, zero LLM tokens).
- `/remind in 15m <text>` or `/remind at 14:30 <text>` — Set a local reminder (instant, zero LLM tokens).
- `/clip json` — Pretty-print JSON in the clipboard (instant, zero LLM tokens).
- `/summarize`, `/explain`, `/fix`, `/find`, `/run`, `/git`, `/search`, `/draft` — Fast-routed errands with minimal tool packs.

---

## 7. Safety, Autonomy & Context Privacy

- **Autonomy levels** (Tray menu or **Settings -> Safety**):
  - **Ask**: Confirm every tool action.
  - **Assist** (default): Read-only tools run freely; writes, commands, and downloads show an inline **Allow / Deny / Always allow folder** card and tray notification.
  - **Auto**: Runs automatically except actions blocked by **Zeno Orchid**.
- **Context toggles** (**Settings -> Safety**): Individually toggle selected text, clipboard, active window title/process, workspace guess, and active screen screenshot (off by default).

---

## 8. Autonomous Routines (Off by Default)

1. Open **Settings -> Routines**.
2. Enable **Enable Autonomous Routines (Kill Switch)** to allow routines to run.
3. Five templates are pre-seeded (disabled by default): **Morning Brief**, **Downloads Summarizer**, **Clipboard Error Helper**, **End-of-Day Recap**, and **Reminder Inbox**.
4. You can also create custom `schedule`, `file`, `clipboard`, `app_focus`, or `idle` routines and test-run them with the Play button.

---

## 9. Thistle Mascot & Desktop Buddy

Configure the mascot in **Settings -> Mascot**:
- **Command Bar Mascot**: Enable/disable, toggle speech bubbles, chatter level (`silent` / `occasional` / `chatty`), activity level (`calm` / `normal` / `playful`).
- **Tray Icon Style**: Switch between **ZT Logo + status dot** and **Thistle Face**.
- **Wardrobe**: Customize bloom, stem, eyes, outfits, presets, or **Copy/Paste outfit code** (JSON) to sync your outfit with ZenoThistle.
- **Desktop Buddy** (off by default, uses extra RAM): Spawns a `240x240` transparent desktop companion at the bottom-right that auto-hides during fullscreen apps, Pause, Focus mode, Lite mode, or battery saver.

---

## 10. Packaging as a Standalone Windows App (Optional)

To bundle ThistleMini into `dist/ThistleMini/` using PyInstaller:
```powershell
npm run build
.venv\Scripts\python.exe build_desktop.py --mini
```

---

## 11. Data & Logs Location

All ThistleMini state is stored separately from ZenoThistle's main databases under:
- `%APPDATA%\ZenoThistle\mini\mini_settings.json` — Settings & mascot outfit
- `%APPDATA%\ZenoThistle\mini\mini.db` — Errands, routines, notes, reminders, token-diet stats
- `%APPDATA%\ZenoThistle\mini\mini_handoff.json` & `mini_inbox.md` — Handoff records for **Open in ZenoThistle**
- `%APPDATA%\ZenoThistle\mini\logs\thistlemini.log` — Rotating logs (secrets redacted)
