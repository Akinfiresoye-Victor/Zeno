# ZenoThistle

> **The Brain behind ZenoBud** — a local-first desktop AI assistant and orchestrator for your custom sub-agents (**ZenoBuds**). Short name: **Thistle**.

---

## 1. Overview & Architecture

**ZenoThistle** (referred to as **Thistle** across the chat interface) is a local-first desktop AI assistant and autonomous agentic workspace. It runs inside a native desktop window powered by `pywebview` with a bi-directional Python `js_api` bridge (`ZenoDesktopApi`), pairing React + TypeScript + Tailwind CSS on the frontend with a modular Python runtime, safety engine, and multi-provider model routing on the backend.

```text
+-----------------------------------------------------------------------------------+
|                                  USER INTERFACE                                   |
|                Native Desktop Window (pywebview / Edge WebView2)                  |
|                                                                                   |
|   [Chat (Thistle)]  |  [Files]  |  [Tools]  |  [Memory]  |  [Settings & Themes]   |
+-----------------------------------------------------------------------------------+
                                         |
                             pywebview js_api Bridge
                            (zeno/desktop_api.py)
                                         |
                                         v
+-----------------------------------------------------------------------------------+
|                         ZENOTHISTLE & ZENOBUD ENGINE                              |
|                                                                                   |
|  +-------------------------------------+   +------------------------------------+ |
|  |       THISTLE / ZENOBUD CORE        |   |        ORCHID SAFETY ENGINE        | |
|  |         (zeno/agent.py)             |   |          (zeno/safety/)            | |
|  | - Multi-provider model routing      |   | - Observer milestone planning      | |
|  | - ZenoBud sub-agent orchestration   |<--| - Command guard & AST audit        | |
|  | - Tool router & zai-tools bridge    |   | - Path containment validator       | |
|  | - Memory lobe synthesis             |   | - SQLite safety.db & approvals     | |
|  +-------------------------------------+   +------------------------------------+ |
+-----------------------------------------------------------------------------------+
                                         |
                                         v
+-----------------------------------------------------------------------------------+
|                        LOCAL TOOLING & SYSTEM RUNTIME                             |
|  - Dev & Python: shell_run, run_tests, git_status/diff/commit, db_query, run_py   |
|  - Files & Viewer: read/write/edit/search, PDF/DOCX/CSV/Code/Image/Archive view   |
|  - Screen & Apps: display/window/browser-tab capture, clipboard, app_launch       |
|  - Web & Docs: web_search, fetch_page, document generation, downloads             |
|  - Engine: job supervisor (jobs.py), storage (storage.py), workspace rules        |
+-----------------------------------------------------------------------------------+
```

---

## 2. Interface & Core Features

### Navigation Views
- **Chat (`src/pages/AssistantPage.tsx`)**:
  - Conversational workspace with **Thistle**, featuring an animated startup welcome hero, persistent thread history (`assistant_chats.json`), and automatic context compaction.
  - Inline `*` tool attachment menu, file uploads, and **Tools on/off** toggle.
  - **Screen & Browser Tab Capture (`ScreenshotTargetModal.tsx`)**: Lists physical displays, application windows, and open browser tabs (detected by both window title and browser executable) for visual context in chat.
- **Files (`src/pages/FilesPage.tsx`)**:
  - Browse and manage files in your active workspace with lazy-loaded previews (`FileViewerModal.tsx`) supporting code, Markdown, PDF, DOCX, spreadsheets, images, media, and archives.
- **Study (`src/pages/StudyPage.tsx`)**:
  - One- or two-pane reading workspace with a resizable, collapsible resource rail: it lists folder contents only after opening a folder, otherwise showing recent files. Study chat can use live web research, cite clickable sources, and accept image, PDF, DOCX, and text attachments, including captured screenshots. Enter Study Mode expands the workspace, hides app navigation and the study description, and silences desktop notifications.
- **Projects (`src/pages/ProjectsPage.tsx`)**:
  - Organize shared project sources and chat with their indexed context. Project databases and files are stored in the per-user application data directory so they survive app updates.
- **Tools (`src/pages/ToolsPage.tsx`)**:
  - Inspect available local tools across system, dev, file, web, screen, clipboard, memory, and `zai-tools` (`zai_bridge.py`).
- **Memory (`src/pages/MemoryPage.tsx`)**:
  - Persistent lobe-based memory (`zeno/memory_lobes/` & `zeno/memory.py`) that Thistle automatically synthesizes and updates in the background as you chat.
- **Settings (`src/pages/SettingsPage.tsx`)**:
  - **API Providers**: Configure keys for Gemini, Anthropic Claude, OpenRouter, OpenAI, and Groq.
  - **Workspace Folder**: Set the active project directory where Thistle creates and edits files.
  - **Six Themes**: Switch between **Dark**, **Light**, **Grey**, **Abyss**, **Forest**, and **Violet** (synced with the native Windows titlebar via `apply_windows_titlebar_theme`).
  - **Enable ZenoThistle Lite**: Performance mode (`src/ui/lite.ts`) that disables UI animations and transitions, skips the splash delay, reduces background telemetry polling from 15s to 60s, and runs `gc.collect()` in Python to lower RAM usage.
  - **Permissions**: Granular toggles (`zeno/permissions.py`) for file read/write, isolated Python execution, web search, process diagnostics, screen capture, clipboard, and app launching.

### Safety & Sub-Agent Architecture
- **ZenoBuds (Sub-Agents) & Observer (`zeno/agent.py`, `zeno/safety/observer.py`)**: Orchestrates multi-step tasks and sub-agent execution with scoped tool access and milestone planning.
- **Orchid Safety Rules (`zeno/safety/rules.py`, `command_guard.py`, `path_validator.py`)**: Blocks destructive commands (e.g., `rm -rf`, `format`) and writes to protected OS directories (`C:\Windows`, `C:\Program Files`), while logging actions to `safety.db`.

---

## 3. System Requirements

- **Python**: 3.10+ (3.11 or 3.12 recommended)
- **Node.js**: 18+ (with `npm`)
- **API Key**: At least one supported provider (Google Gemini, Anthropic Claude, OpenRouter, OpenAI, Groq) or local Ollama
- **Platform Webview Runtime**:
  - **Windows**: Microsoft Edge WebView2 (pre-installed on Windows 10/11)
  - **macOS**: System WebKit
  - **Linux**: `WebKit2GTK` (`sudo apt install libwebkit2gtk-4.1-0`)

---

## 4. Installation & Running

1. **Create and activate a Python virtual environment**:
   ```cmd
   python -m venv .venv
   .venv\Scripts\activate
   ```
   *(On macOS/Linux: `python3 -m venv .venv && source .venv/bin/activate`)*

2. **Install Python and frontend dependencies, then build the UI**:
   ```cmd
   pip install -r requirements.txt
   npm install --legacy-peer-deps
   npm run build
   ```

3. **Configure environment variables (optional if using Settings UI)**:
   ```cmd
   copy .env.example .env
   ```

4. **Launch ZenoThistle**:
   ```cmd
   python main.py
   ```
   *(On Windows, you can also use `run_zeno.bat` or `run_zeno_debug.bat`.)*

### Install or update the packaged Windows app

From the repository folder, run:

```powershell
python install.py
```

The installer first scans common user and system application folders, and checks the desktop shortcut. If it finds an existing app, it updates that folder and keeps its settings and local history. If no app is found, it opens the folder picker and asks about the shortcut and ThistleMini options. The new build is staged before the existing app is replaced. Close ZenoThistle and ThistleMini before running it. Use `--install-dir "D:\Apps\ZenoThistle"` to choose a specific location.

### ThistleMini

ThistleMini keeps only the current reply in its compact bar and clears it after two minutes. Errand history remains available in the main app under **ThistleMini → Errand History**. Recent direct chat context is held in memory for those same two minutes so brief follow-ups can refer to the prior result. Voice input can start when the bar is summoned; typing stops it, and replies are spoken only for spoken requests. These voice options can be changed in Mini settings. Natural-language alarms and reminders use the local reminder scheduler instead of agent tools. Use **Restart Mini** in the main app to gracefully reopen the tray app after updates.

---

## 5. Verification & Checks

- **Frontend typecheck & production build**:
  ```cmd
  npm run lint
  npm run build
  ```
- **Python unit tests**:
  ```cmd
  python -m unittest test_safety_and_dev_tools.py
  python -m unittest test_zeno.py
  ```

---

## 6. Project Layout

```text
zeno-ai-assistant/
|-- index.html                   # HTML shell, theme variables, and ZenoThistle splash
|-- main.py                      # Root desktop launcher -> zeno.main:main()
|-- package.json                 # Frontend scripts (lint, build, dev) and dependencies
|-- requirements.txt             # Python dependencies
|-- vite.config.ts               # Vite bundler configuration
|-- build_desktop.py             # PyInstaller standalone desktop packager
|-- test_safety_and_dev_tools.py # Safety, path validation, and dev tool tests
|-- test_zeno.py                 # Core desktop API and memory tests
|-- src/                         # React 19 + TypeScript + Tailwind v4 frontend
|   |-- App.tsx                  # Root layout, bridge init, telemetry, tab routing
|   |-- main.tsx                 # React mount, startup theme/lite restore, splash dismiss
|   |-- index.css                # Design tokens, 4 themes, Lite mode, markdown styles
|   |-- legacy-palette.css       # Tailwind v4 palette bridge
|   |-- components/              # Sidebar, Header, ScreenshotTargetModal, FileViewerModal
|   |-- pages/                   # AssistantPage, FilesPage, ToolsPage, MemoryPage, SettingsPage
|   |-- services/api.ts          # Frontend API & pywebview bridge client
|   |-- theme/tokens.ts          # Design token definitions
|   |-- types/index.ts           # Shared TypeScript interfaces
|   `-- ui/                      # theme.ts (4 themes) & lite.ts (ZenoThistle Lite)
`-- zeno/                        # Python backend package
    |-- main.py                  # pywebview window creation & Windows titlebar theming
    |-- desktop_api.py           # ZenoDesktopApi js_api bridge
    |-- agent.py                 # Agent loop & multi-provider routing
    |-- memory.py                # Persistent memory engine & lobe synthesis
    |-- permissions.py           # Permission state & enforcement
    |-- settings.py              # Global constants, workspace paths, model lists
    |-- engine/                  # jobs.py, storage.py, workspace.py
    |-- safety/                  # observer.py, rules.py, command_guard.py, path_validator.py,
    |                            # database.py, approvals.py, worker.py, worktree.py, notifications.py
    `-- tools/                   # dev_tools, file_tools, file_viewer, screen_tools, system_tools,
                                 # python_tools, web_tools, document_tools, memory_tools,
                                 # clipboard_tools, app_tools, process_tools, download_tools,
                                 # workspace_tools, router, zai_bridge
```

---

## 7. License

This project is licensed under the MIT License. See `LICENSE` for details.
