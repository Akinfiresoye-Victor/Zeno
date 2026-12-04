# Zeno Desktop AI Assistant -- Bug Report (BUGS.md)

Audit of the current codebase at `c:\Users\User\Desktop\Applications\zeno-ai-assistant`.
Covers Python backend (`zeno/`), engine (`zeno/engine/`), safety (`zeno/safety/`),
tools (`zeno/tools/`), and the React/TypeScript frontend (`src/`).
Commit: 506ca73.

---

## Summary Table

| ID | Title | File and Line | Severity |
|:---|:---|:---|:---|
| BUG-01 | Three-agent separation not enforced -- single ZenoAgent does all roles | `zeno/agent.py:65`, `zeno/engine/api_handlers.py:162` | Critical |
| BUG-02 | No AUTO/MANUAL state machine -- retry turns run into click-every-step mode | `src/App.tsx:218-283`, `src/pages/AgentWorkspacePage.tsx` | Critical |
| BUG-03 | Console windows pop for every subprocess on Windows (5 call sites) | `zeno/tools/dev_tools.py:180,375,553,628`, `zeno/tools/python_tools.py:57` | Critical |
| BUG-04 | No in-app terminal -- commands invisible, output not streamed | `zeno/tools/dev_tools.py`, `zeno/engine/api_handlers.py`, `src/pages/JobsPage.tsx` | Critical |
| BUG-05 | Screenshots capture foreground window, not a named target | `zeno/tools/screen_tools.py:133-203` | Critical |
| BUG-06 | No Gladiolus agent -- steps get verified without any test | `zeno/engine/api_handlers.py:311-318`, `zeno/engine/checklist.py:236-331` | Critical |
| BUG-07 | Bud can mark a step verified without Gladiolus passing | `zeno/engine/api_handlers.py:311-318` | Critical |
| BUG-08 | Memory synthesis pastes raw input -- no extraction, no diff, no approval | `zeno/memory.py:118-221`, `zeno/desktop_api.py:503-513` | High |
| BUG-09 | Orchid audit rows say "Verified safe action" with no command or rule | `zeno/safety/observer.py:287-295` | High |
| BUG-10 | Jobs tab always empty (0) -- shell_run bypasses job tracker | `zeno/tools/dev_tools.py:180-205`, `zeno/safety/worker.py:33-58` | High |
| BUG-11 | server_start uses subprocess.Popen without CREATE_NO_WINDOW | `zeno/tools/dev_tools.py:375-391` | High |
| BUG-12 | sandbox_run uses subprocess.run without CREATE_NO_WINDOW | `zeno/tools/dev_tools.py:553-560` | High |
| BUG-13 | pip_install uses subprocess.run without CREATE_NO_WINDOW | `zeno/tools/dev_tools.py:628-635` | High |
| BUG-14 | Command allowlist blocks node, npm, Django runserver, python -c | `zeno/safety/command_guard.py:18-31` | High |
| BUG-15 | Stop Agent does not kill child processes -- sets a flag only | `zeno/desktop_api.py:238-243`, `zeno/agent.py:97-101` | High |
| BUG-16 | Frontend uses "completed" status, engine uses "verified" -- progress breaks | `src/App.tsx:220,253`, `zeno/engine/checklist.py:22-25` | High |
| BUG-17 | No PLAN to BUILD to EDIT mode state machine per run | `zeno/engine/storage.py:54-75`, `src/pages/AgentWorkspacePage.tsx` | High |
| BUG-18 | No Basic/Expert thinking selector in chat | `src/pages/AssistantPage.tsx` | Medium |
| BUG-19 | Chats and agent actions not saved -- lost on app restart | `zeno/engine/storage.py:178-190`, `src/pages/AssistantPage.tsx` | High |
| BUG-20 | "Is it actually complete?" checks missing -- no entry point, compile, smoke-test gates | `zeno/engine/checklist.py`, `zeno/engine/api_handlers.py` | Critical |
| BUG-21 | No memory_read, memory_write, memory_edit tools for chat agent | `zeno/tools/memory_tools.py` | Medium |
| BUG-22 | Memory synthesis saves immediately without diff or approval step | `zeno/memory.py:163-166,185-188` | High |
| BUG-23 | Memory synthesis has no secret-detection guard | `zeno/memory.py:118-221` | High |
| BUG-24 | Periodic memory extraction not implemented | `zeno/memory.py` | Medium |
| BUG-25 | Orchid tab rows not expandable -- no command, rule, exit code detail | `src/pages/OrchidPage.tsx` | Medium |
| BUG-26 | No Gladiolus tab -- no test dashboard, bug tracker, or coverage | `src/pages/` (file absent) | High |
| BUG-27 | App window minimum size 1000x650, spec requires 720x520 | `zeno/settings.py:12-13` | Low |
| BUG-28 | No draggable splitters or saved panel sizes | `src/App.tsx`, `src/pages/AgentWorkspacePage.tsx` | Medium |
| BUG-29 | No copy button on code blocks in chat | `src/pages/AssistantPage.tsx` | Low |
| BUG-30 | Chat "+" menu has no "Include agent" toggle | `src/pages/AssistantPage.tsx` | Medium |
| BUG-31 | audit_action_with_observer called with wrong parameter names in agent.py | `zeno/agent.py:470-474`, `zeno/safety/observer.py:218-225` | High |
| BUG-32 | synthesize_memory_with_ai uses Any type without importing it | `zeno/memory.py:118` | Medium |
| BUG-33 | Frontend model list contains fake Gemini model names | `src/App.tsx:24-27` | Medium |
| BUG-34 | handleJumpBack resets all steps from target index, ignores dependency graph | `src/App.tsx:423-427` | Medium |
| BUG-35 | Agent run loop continues past failed step silently | `src/App.tsx:282-283` | High |

---

## Detailed Bug Descriptions

### BUG-01: Three-Agent Separation Not Enforced in Python

**File:** `zeno/agent.py:65`, `zeno/engine/api_handlers.py:162-236`

**What the user sees:** There is no Zeno Bud, Zeno Orchid, or Zeno Gladiolus as separate Python
entities. A single `ZenoAgent` class does all work. The UI header shows no live per-agent status.

**Why it happens:** The spec requires three distinct Python classes with enforced role separation:
Bud (builds, never marks steps complete), Orchid (audits, does not write project code), Gladiolus
(tests only, cannot write source files). Currently `ZenoAgent` in `agent.py` handles all roles.
`_execute_agent_for_step` in `api_handlers.py` constructs a single `ZenoAgent` labeled "Bud"
only through a system prompt suffix -- not a class boundary.

**How to reproduce:** Inspect `zeno/agent.py` -- no `BudAgent`, `OrchidAgent`, or `GladiolusAgent`
class. Run any task and observe no per-agent status labels in the UI header.

---

### BUG-02: No AUTO/MANUAL State Machine -- Retry Breaks AUTO Mode

**File:** `src/App.tsx:218-283`, `src/pages/AgentWorkspacePage.tsx`

**What the user sees:** No AUTO/MANUAL toggle exists. In `handleStartNewRun`, all steps run
automatically via a `for` loop. If a step fails and the user clicks Retry, `handleExecuteNextStep`
runs only that one step and then stops. Remaining steps do not continue automatically. This
turns the run into click-every-step mode after any failure.

**Why it happens:** The AUTO/MANUAL flag and retry-then-continue logic are not implemented. Run
state lives entirely in JS `useState`, not a Python state machine. Switching modes mid-run is not
possible.

**How to reproduce:** Start a 5-step run. Let step 2 fail. Click Retry. Step 2 retries, then the
loop halts. Steps 3-5 do not continue automatically.

---

### BUG-03: Console Windows Pop Up on Windows for Every Subprocess

**File:** `zeno/tools/dev_tools.py:180,375,553,628`, `zeno/tools/python_tools.py:57`

**What the user sees:** Every time the agent runs a shell command, installs a package, or runs
Python code, a black cmd.exe window flashes on screen. During a multi-step build this happens
dozens of times.

**Why it happens:** Every `subprocess.run` and `subprocess.Popen` call is missing:
- `creationflags=subprocess.CREATE_NO_WINDOW`
- A `STARTUPINFO` with `dwFlags=STARTF_USESHOWWINDOW` and `wShowWindow=0`

Affected call sites:
- `dev_tools.py:180` -- `shell_run` -> `subprocess.run` without hidden flags
- `dev_tools.py:375` -- `server_start` -> `subprocess.Popen` without hidden flags
- `dev_tools.py:553` -- `sandbox_run` -> `subprocess.run` without hidden flags
- `dev_tools.py:628` -- `pip_install` -> `subprocess.run` without hidden flags
- `python_tools.py:57` -- `run_python` -> `subprocess.run` without hidden flags

**How to reproduce:** On Windows, start any agent task that calls `shell_run` or `pip_install`.
Console windows flash on screen.

---

### BUG-04: No In-App Terminal -- Agent Output Not Streamed Live

**File:** `zeno/tools/dev_tools.py`, `zeno/engine/api_handlers.py`, `src/pages/JobsPage.tsx`

**What the user sees:** There is no in-app terminal panel. `JobsPage.tsx` is completely empty.
No live command output, no agent-labeled tabs (bud/gladiolus/server), no exit codes or timestamps.

**Why it happens:** The spec requires a built-in terminal with ConPTY or piped processes streamed
to the panel. `shell_run` uses synchronous `subprocess.run` with output captured only after the
process exits. No live streaming is wired to any UI component.

**How to reproduce:** Start any agent task. Navigate to Jobs page -- nothing appears. No terminal
panel exists anywhere in the UI.

---

### BUG-05: Screenshots Capture Foreground Window, Not a Named Target

**File:** `zeno/tools/screen_tools.py:133-203`

**What the user sees:** When the agent screenshots a GUI app, it captures whatever window is in
front (often Zeno itself or the user's desktop). The captured image shows the wrong thing.

**Why it happens:** `capture_screen(target="browser_tab")` at lines 189-196 takes the primary
monitor region regardless of what is visible. The spec requires explicit source types: `terminal`
(render the in-app buffer), `web` (headless browser), `app_window` (capture by PID/HWND), and
`file` (render code to image). None of these are implemented. The only correct path is `target`
starting with `hwnd_`, but agents never know the HWND of the process they launched.

**How to reproduce:** Ask the agent to screenshot the game window while Zeno is in the foreground.
The screenshot shows Zeno, not the game.

---

### BUG-06: No Gladiolus Agent -- Steps Verified Without Any Test

**File:** `zeno/engine/api_handlers.py:311-318`, `zeno/engine/checklist.py:236-331`

**What the user sees:** Steps are marked verified after the agent responds, without any actual
testing. No test files are written, no pytest runs, no smoke tests, no bug reports to Orchid.

**Why it happens:** `verify_step` in `api_handlers.py:314-318` is called with
`command_exit_codes=[0]` (hardcoded to pass) and `test_results=None`. The `zeno/agents/`
directory was deleted by `git clean`. There is no `GladiolusAgent` class, no test runner
invocation, no bug report JSON, no `TEST_REPORT.md` generation.

**How to reproduce:** Run any agent task. Every step turns green without a single test written or run.

---

### BUG-07: Bud Can Mark Step Verified Without Gladiolus Pass

**File:** `zeno/engine/api_handlers.py:311-318`

**What the user sees:** Steps are verified purely based on the agent response text. No Gladiolus
test result record is ever required.

**Why it happens:** At line 313, `command_codes = [0] if server_checked else [1]`.
`server_checked` starts `True` and only becomes `False` if a server health-check fails.
`verify_step` accepts `test_results=None` (no tests required). Python never blocks verification
because of missing Gladiolus evidence. There is no `gladiolus_pass_required` flag on
`ChecklistStep`.

**How to reproduce:** Complete any step. The Python engine marks it verified with `test_results=None`.

---

### BUG-08: Memory Synthesis Pastes Raw Input

**File:** `zeno/memory.py:118-221`, `zeno/desktop_api.py:503-513`

**What the user sees:** When the user pastes a wall of text and clicks "Save & Synthesize", the
raw text is appended verbatim under "Imported Memories" or "Imported Notes".

**Why it happens:** `synthesize_memory_with_ai` calls the AI with a synthesis prompt, but if the
AI response does not start with `#` (line 186), the fallback at lines 160-166 or 215-220 directly
joins all input lines as bullet points and saves them. Even when the AI responds correctly,
`save_memory` is called immediately at line 187 without showing a diff or asking for approval.

**How to reproduce:** Paste a 500-word paragraph into the memory import box and click Synthesize.
Examine `memory.md` -- the raw text appears verbatim.

---

### BUG-09: Orchid Audit Rows Show "Verified safe action" With No Details

**File:** `zeno/safety/observer.py:287-295`

**What the user sees:** Every allowed action in the Orchid tab shows only a verdict message.
No actual command, working directory, exit code, or files changed.

**Why it happens:** `record_observer_dialogue` is called with a plain English `message` string.
The database stores only `message`, `action_proposed`, and `guard_verdict`. `OrchidPage.tsx`
renders `dlg.message` only. No structured record of exact command, working dir, duration,
exit code, output excerpt, or files changed exists in the schema.

**How to reproduce:** Run any shell command via the agent. Open Orchid tab. The row shows
"Verified safe action" without the actual command.

---

### BUG-10: Jobs Tab Always Shows (0) -- shell_run Bypasses Job Tracker

**File:** `zeno/tools/dev_tools.py:180-205`, `zeno/safety/worker.py:33-58`

**What the user sees:** Jobs tab always shows `Jobs (0)` even when the agent is running shell
commands.

**Why it happens:** `shell_run`, `run_tests`, and `lint_run` use synchronous `subprocess.run`
directly and never call `submit_background_job`. The `_active_servers` dict in `dev_tools.py`
is a local dict never connected to the job tracker. The frontend calls `api.agent.getJobs`
which reads only from SQLite jobs inserted via `submit_background_job`.

**How to reproduce:** Start an agent task with multiple shell commands. Click Jobs tab. Shows (0).

---

### BUG-11: server_start Launches subprocess.Popen Without CREATE_NO_WINDOW

**File:** `zeno/tools/dev_tools.py:375-391`

**What the user sees:** When the agent starts a dev server, a visible console window appears and
stays open for the duration.

**Why it happens:** `subprocess.Popen(cmd_args, cwd=..., stdout=log_fp, stderr=STDOUT, shell=False)`
at line 375 has no `creationflags=CREATE_NO_WINDOW` and no hidden `STARTUPINFO`.

**How to reproduce:** Ask the agent to start a Django or Flask server. A console window opens.

---

### BUG-12: sandbox_run Launches Subprocess Without CREATE_NO_WINDOW

**File:** `zeno/tools/dev_tools.py:553-560`

**What the user sees:** Sandboxed Python execution pops a console window.

**Why it happens:** `subprocess.run` at line 553 has no hidden window flags.

---

### BUG-13: pip_install Runs Without CREATE_NO_WINDOW

**File:** `zeno/tools/dev_tools.py:628-635`

**What the user sees:** Package installation shows a console window with pip output.

**Why it happens:** `subprocess.run([str(venv_pip), "install", package_name], ...)` at line 628
has no hidden window flags.

---

### BUG-14: Command Allowlist Blocks Node, npm, Django runserver, Python Inline Code

**File:** `zeno/safety/command_guard.py:18-31`

**What the user sees:** Agent tasks fail with "Executable not allowed" for `node`, `npm`, `npx`,
`django-admin`, and any Python command containing parentheses (such as `python -c "print(1)"`).

**Why it happens:**
- `DEFAULT_ALLOWLIST` at lines 18-27 contains only 8 binaries: `git, python, pip, pytest, ruff,
  mypy, pip-audit, bandit`. `node, npm, npx, flask, uvicorn, gunicorn, django-admin, coverage`
  are all absent.
- `FORBIDDEN_SHELL_TOKENS` at line 31 includes open-paren `(` and close-paren `)`. Commands like
  `python -c "print(1+1)"` are rejected because they contain a paren.

**How to reproduce:** Ask agent to run `npm install`. Gets rejected by allowlist.
Ask agent to run `python -c "print(1+1)"`. Rejected for containing paren character.

---

### BUG-15: Stop Agent Does Not Kill Child Processes

**File:** `zeno/desktop_api.py:238-243`, `zeno/agent.py:97-101`

**What the user sees:** Clicking "Stop Agent" updates the UI, but the Python process tree
continues running in Task Manager.

**Why it happens:** `abort_agent_task` at line 238 only sets `ZenoDesktopApi._agent_abort = True`.
This flag is not connected to `ZenoAgent._stop_event`. The `self._stop_event.is_set()` check
at `agent.py:280` is never triggered. No `psutil` process tree kill is performed.

**How to reproduce:** Start a task that runs a long `pip install`. Click Stop. The pip process
continues in Task Manager.

---

### BUG-16: Frontend Uses "completed" Status, Engine Uses "verified"

**File:** `src/App.tsx:220,253`, `zeno/engine/checklist.py:22-25`

**What the user sees:** After a step finishes, the fallback at `App.tsx:253` sets
`status: 'completed'`. But `StepStatus.VERIFIED = "verified"`. When the checklist refreshes from
disk, steps with status `"verified"` appear pending again because the frontend checks
`step.status === 'completed'` which never matches.

**Why it happens:** Frontend and engine use different string values for the success state.
The `ChecklistStep` TypeScript type does not align with the Python enum values.

**How to reproduce:** Run a step. On the next checklist refresh, the step appears pending again.

---

### BUG-17: No PLAN to BUILD to EDIT Mode State Machine

**File:** `zeno/engine/storage.py:54-75`, `src/pages/AgentWorkspacePage.tsx`

**What the user sees:** No visible mode label exists. After a run finishes, the input box is
gone or disabled. Follow-up messages start a brand new agent run in a new folder.

**Why it happens:** `AgentRunRecord` has no `mode` field. `handleStartNewRun` always calls
`api.agent.createRun` which creates a new project folder. No follow-up message routing exists.

**How to reproduce:** Finish an agent task. Type "now add a settings page". A new run starts in
a new folder, discarding the previous project.

---

### BUG-18: No Basic/Expert Thinking Selector in Chat

**File:** `src/pages/AssistantPage.tsx`

**What the user sees:** No Basic/Expert dropdown in chat. No iteration count, token usage,
or collapsible Steps section after each reply.

**Why it happens:** Not implemented. The backend `ZenoAgent` has `thinking_level` and `MAX_STEPS`
but the frontend never offers the toggle or shows loop details.

---

### BUG-19: Chats and Agent Actions Not Saved After App Restart

**File:** `zeno/engine/storage.py:178-190`, `src/pages/AssistantPage.tsx`

**What the user sees:** After restarting the app, all chat messages and agent run logs are gone.

**Why it happens:** `AssistantPage.tsx` stores messages only in React state and never calls the
backend to persist them. `AgentRunRecord.messages` is never populated by `api_handlers.py`.
`save_assistant_threads` is called when threads are created or deleted, but not after each turn.

**How to reproduce:** Chat for 5 messages. Close and reopen the app. Conversation is empty.

---

### BUG-20: "Is It Actually Complete?" Checks Missing

**File:** `zeno/engine/checklist.py`, `zeno/engine/api_handlers.py`

**What the user sees:** The agent can finish all steps and be marked complete even if no `main.py`
exists, imports are broken, or the project crashes on startup.

**Why it happens:** The Python engine does not perform any of the required completion checks:
1. Entry point existence (`main.py`, `app.py`, `manage.py`)
2. `py_compile` check on all `.py` files
3. Import graph validation (no missing, orphan, or circular imports)
4. Clean-room install (new venv + `requirements.txt` + smoke launch)
5. 5-second smoke test (launch, wait, check alive, no traceback)
6. `README.md` or `RUN.md` existence

**How to reproduce:** Build a project with no `main.py`. All steps complete. Run is marked completed.

---

### BUG-21: No memory_read, memory_write, memory_edit Tools for Chat Agent

**File:** `zeno/tools/memory_tools.py`

**What the user sees:** The assistant cannot update memory during a conversation. Telling it
"remember my name is Alex" does nothing to `memory.md`.

**Why it happens:** `memory_tools.py` exists but the agent system prompt does not instruct the
model to use memory write tools. No `memory_write` that appends a single fact, no `memory_edit`
that changes or removes a fact. No "Memory updated" chat chip with Undo button.

**How to reproduce:** Tell the assistant "remember my name is Alex". Check `memory.md` -- unchanged.

---

### BUG-22: Memory Synthesis Saves Immediately Without Diff or Approval

**File:** `zeno/memory.py:163-166,185-188`

**What the user sees:** Clicking "Save & Synthesize" immediately overwrites `memory.md` without
showing what will be added, changed, or removed.

**Why it happens:** `save_memory` is called directly at lines 165 or 187 inside
`synthesize_memory_with_ai`. No diff computation, no confirmation modal.

---

### BUG-23: Memory Synthesis Has No Secret-Detection Guard

**File:** `zeno/memory.py:118-221`

**What the user sees:** If memory contains an API key, password, or token pasted by accident,
it is silently stored and injected into every system prompt.

**Why it happens:** No regex or pattern matching for secrets exists in `synthesize_memory_with_ai`
or `save_memory`.

---

### BUG-24: Periodic Memory Extraction Not Implemented

**File:** `zeno/memory.py`

**What the user sees:** After 10 messages, Zeno does not propose new facts to add to memory.

**Why it happens:** No message counter or background extraction pass is implemented.

---

### BUG-25: Orchid Tab Rows Not Expandable

**File:** `src/pages/OrchidPage.tsx`

**What the user sees:** Orchid tab lists rows. Clicking a row does nothing. No expandable panel
shows exact command, which agent, working dir, time elapsed, exit code, output excerpt, or files
changed.

**Why it happens:** `OrchidPage.tsx` renders a flat list. The database stores `action_proposed`
and `guard_verdict` but the UI does not expose them. No filter by verdict type or search box.

---

### BUG-26: No Gladiolus Tab

**File:** `src/pages/` (`GladiolusPage.tsx` does not exist)

**What the user sees:** There is no Gladiolus tab anywhere in navigation with a test dashboard,
bug tracker, or coverage summary.

**Why it happens:** The file has not been created. No navigation entry for Gladiolus.

---

### BUG-27: App Window Minimum Size Is 1000x650, Spec Requires 720x520

**File:** `zeno/settings.py:12-13`

**What the user sees:** The app window cannot be resized below 1000 pixels wide or 650 pixels tall.

**Why it happens:** `MIN_WINDOW_WIDTH = 1000`, `MIN_WINDOW_HEIGHT = 650`.

---

### BUG-28: No Draggable Splitters or Saved Panel Sizes

**File:** `src/App.tsx`, `src/pages/AgentWorkspacePage.tsx`

**What the user sees:** Panel sizes are fixed. Reopening the app resets all panel widths.

**Why it happens:** No `ResizeObserver`, no `localStorage` save/restore of panel widths, no
draggable divider component between panels.

---

### BUG-29: No Copy Button on Code Blocks in Chat

**File:** `src/pages/AssistantPage.tsx`

**What the user sees:** Code blocks in chat have no copy icon. The user must manually select text.

**Why it happens:** Markdown rendering does not inject a copy button into `pre`/`code` blocks.

---

### BUG-30: Chat "+" Menu Has No "Include Agent" Toggle

**File:** `src/pages/AssistantPage.tsx`

**What the user sees:** The "+" button in chat offers file attach and screenshot. No "Include agent"
chip option for connecting the chat to an agent run context.

**Why it happens:** Not implemented. The `inspect_agent_run` Python endpoint exists but is never
called from the chat flow.

---

### BUG-31: audit_action_with_observer Called With Wrong Parameter Names

**File:** `zeno/agent.py:470-474`, `zeno/safety/observer.py:218-225`

**What the user sees:** Orchid audit silently degrades for tool calls from the assistant chat
because parameter names do not match the function signature.

**Why it happens:** `agent.py:470` calls the function with `action_type=tool_name` and
`action_payload=tool_args`, but `observer.py:218` declares `def audit_action_with_observer(tool_name: str = "", tool_args: ..., project_path: str = "", ...)`.
The `**kwargs` fallback at lines 233-237 catches these so it does not crash, but `context=`
is silently ignored and the path validation loop may miss checks.

---

### BUG-32: synthesize_memory_with_ai Uses Any Type Without Importing It

**File:** `zeno/memory.py:118`

**What the user sees:** A `NameError: name 'Any' is not defined` crash when
`synthesize_memory_with_ai` is called.

**Why it happens:** `from typing import Optional` at line 15 does not include `Any`.
The function signature `def synthesize_memory_with_ai(new_notes: Any, ...)` uses `Any`
without importing it.

---

### BUG-33: Frontend Lists Fake Gemini Model Names

**File:** `src/App.tsx:24-27`

**What the user sees:** Model dropdown shows `gemini-3.5-flash-lite`, `gemini-3.6-flash`,
`gemini-3.8-flash` -- none of these exist. Real models are `gemini-2.5-flash` and
`gemini-2.5-flash-lite`.

**Why it happens:** `PROVIDER_MODELS` in `App.tsx:24` contains invented version numbers.
The backend `settings.py:62-86` has the correct model list but the frontend maintains its
own hardcoded list that diverges.

---

### BUG-34: handleJumpBack Resets All Steps from Target Index, Ignores Dependency Graph

**File:** `src/App.tsx:423-427`

**What the user sees:** Jumping back to step 3 in a 10-step run marks steps 3-10 all pending,
even if steps 7-10 are independent of step 3. Work in independent steps is discarded.

**Why it happens:**
```ts
prev.map((s, idx) => (idx >= targetIdx ? { ...s, status: 'pending' } : s))
```
This is index-based, not dependency-aware. The Python `ChecklistEngine.jump_back_for_revision`
correctly invalidates only dependent steps, but the frontend ignores the `invalidated_steps`
list returned by the Python engine.

---

### BUG-35: Agent Run Loop Continues Past Failed Step Silently

**File:** `src/App.tsx:282-283`

**What the user sees:** If a step fails, the agent logs the error but continues to the next step.
Later steps that depend on the failed output also fail or produce wrong results silently.

**Why it happens:** The catch block at line 282 explicitly comments `// Continue to next step
instead of stopping entirely`. In AUTO mode, a failure should pause the run and trigger the
retry/Orchid flow, not silently skip to the next step.

---

*Audit completed: 2026-10-26. All bugs verified against current source at commit 506ca73.*
