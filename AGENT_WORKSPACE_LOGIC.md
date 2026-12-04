# Zeno Agent Workspace: Architecture & Execution Logic

The **Agent Workspace** is Zeno's autonomous project execution system. Unlike the conversational **Assistant Chat**, the Agent Workspace operates inside an isolated sandbox on disk, driven by a Python-enforced multi-agent triad, state machine, and cryptographic verification gating.

---

## 1. High-Level Architectural Model

```
                    +------------------------------------+
                    |       User Prompt / Goal           |
                    +-----------------+------------------+
                                      |
                                      v
     [Orchid Mentality Classifier: Basic | Medium | Expert]
                                      |
                                      v
       [ProjectWorkspace: ~/Documents/ZenoWorkspace/<project-name>]
                     - 2-4 words, max 32 chars
                     - Sandboxed filesystem boundary
                     - Auto-provisioned .venv
                                      |
                                      v
                        [Checklist Task Engine]
                      (Single Source of Truth: checklist.json)
                                      |
        +-----------------------------+-----------------------------+
        |                                                           |
        v                                                           v
+------------------+       +-------------------+       +-----------------------+
|    ZENO BUD      |       |    ZENO ORCHID    |       |     ZENO GLADIOLUS    |
|   (The Builder)  |       |   (The Guard)     |       |      (The Tester)     |
|------------------|       |-------------------|       |-----------------------|
| - Writes code    | <---> | - Audits tools    |       | - Gated verification  |
| - Edits files    |       | - Sandboxing rule | <---> | - Syntax & bytecode   |
| - Cannot verify  |       | - Translates bugs |       | - HTTP health checks  |
| - Fixes bugs     |       |   into instructions|       | - Smoke tests         |
|                  |       | - Never writes code|      | - Signs tokens (HMAC) |
+------------------+       +-------------------+       +-----------------------+
```

---

## 2. Core Operational Components

### A. Project Sandboxing (`zeno/engine/workspace.py`)
* **Folder Naming**: 2–4 lowercase hyphenated words, max 32 characters (e.g., `car-dash-tkinter`, `django-core-api`). Collision detection appends a 4-character hex hash if duplicate (`name-a1b2`).
* **Strict Containment Boundary**: All file writes, reads, and subprocess executions are locked to `~/Documents/ZenoWorkspace/<project_name>`. Attempts to write outside raise a `PermissionError` or trigger an immediate **Orchid Veto**.
* **Isolated Virtual Environment (`.venv`)**: Automatically creates an isolated `.venv` per project. Resolves direct executable paths (`.venv/Scripts/python.exe` on Windows) to avoid brittle shell activations.

### B. Dynamic Mentality Classification (`zeno/safety/observer.py`)
Tasks are classified by complexity, controlling verification depth and step counts:
* **Basic (2–3 steps)**: Focused on speed and proactive generation (e.g., simple scripts, Tkinter GUIs). Light placeholder checks on intermediate steps.
* **Medium (3–5 steps)**: Balanced workflow (e.g., REST APIs, SQLite tools). Full gate verification on each step.
* **Expert (5+ steps)**: Deep scrutiny (e.g., compilers, 3D graphics, distributed systems). Exhaustive multi-gate checks.

### C. Triad Agent Roles & Hard Contracts (`zeno/agents/`)

| Agent | Module | Role & Permissions | Prohibitions / Constraints |
| :--- | :--- | :--- | :--- |
| **Zeno Bud** | `bud.py` | Implementation agent: creates files, writes code, edits components, runs fixes. | **Forbidden from verifying**: Raises `PermissionError` if Bud tries to mark a step verified or project complete. |
| **Zeno Orchid** | `orchid.py` | Safety & supervisor agent: intercepts every tool call, verifies paths stay in the workspace sandbox, translates Gladiolus bug reports into `FixInstruction` objects. | **Forbidden from writing project code**: Cannot invoke `write_file` or `append_file` on project assets. |
| **Zeno Gladiolus** | `gladiolus.py` | Automated QA tester: executes multi-gate inspections and generates cryptographic verification tokens. | **Never writes source code**: Exclusively tests, inspects syntax, and issues bug reports. |

### D. Multi-Gate Step Verification (`gladiolus.py` & `checklist.py`)

A step **cannot** be marked as `verified` by the LLM saying "it works." Gladiolus evaluates the required files and acceptance tests, then applies these gates:
1. **Gate 1 - Exit Codes**: All shell commands executed during the step must have an exit code of `0`.
2. **Gate 2 - File Presence & Non-Zero Size**: Required step artifacts must exist and have `size > 0` bytes.
3. **Gate 3 - Bytecode Compilation**: The unit's `.py` files are compiled with `py_compile.compile(..., doraise=True)`; the full project is checked at final integration.
4. **Gate 4 - Anti-Placeholder Audit**: The unit's changed files are scanned for fake implementations (`TODO: implement`, `# placeholder`, `pass` stubs, `raise NotImplementedError`); the full project is checked at final integration.
5. **Gate 5 - HTTP Health Verification**: For server tasks, sends HTTP GET requests to `http://127.0.0.1:<port>` expecting `2xx/3xx/4xx` status.
6. **Gate 6 - Automated Smoke Testing**: Executes designated smoke test scripts in background subprocesses (`CREATE_NO_WINDOW` on Windows).
7. **Gate 7 - Acceptance Tests**: Every declared unit test must exist and pass; missing tests are verification failures.
8. **Gate 8 - Regression Tests**: The full suite runs once during final integration; each unit still runs its assigned acceptance tests.
9. **Gate 9 - Contract & Layer Checks**: Confirms declared interfaces exist and logic modules do not import GUI libraries.
10. **Gate 10 - Runnable Invariant**: Runs the blueprint self-test when configured.
11. **Gate 11 - Visual Evidence**: Captures evidence for visual playbooks.

If all gates pass, Gladiolus mints an HMAC-SHA256 **`VerificationToken`**. The Checklist Engine rejects any step completion without this token.
At project completion, Gladiolus also generates and executes a test for each declared user journey. The project is not marked complete unless integration tests, journey tests, and the final requirement-coverage audit all pass.

---

## 3. Feedback Loop & Revision Handling

When a test gate fails:
```
  [Gladiolus QA Failure]
            │
            ▼
       [BugReport] (severity, stack trace, reproduction steps)
            │
            ▼
     [Orchid Analysis] ──► Converts BugReport into [FixInstruction]
                                 │
                                 ▼
                          [Bud Re-Prompt]
                 - Fix directives injected into Bud's context
                 - Re-generates only target code
                                 │
                                 ▼
                      [Gladiolus Re-Audit]
```

* **Step Invalidation (`jump_back_for_revision`)**: If an earlier step requires revision (e.g., Step 1 schema change while working on Step 3), the engine marks Step 1 as `needs_revision`, walks the dependency graph, and invalidates only downstream dependent steps while preserving unrelated work.
* **Dependency Gate**: A unit cannot run until every prerequisite unit has passed verification, even if a caller requests it directly.
* **Verification Repair**: Failed verification is returned to Bud as a targeted repair directive. The UI retries a resumable unit up to 5 times before pausing for intervention. Only classified transient network/provider failures receive network backoff; other exceptions are surfaced and left resumable without being misreported as network faults. Full regression discovery runs at final integration rather than after every unit; each unit still runs its own acceptance tests and static gates.
* **Targeted Retry & Self-Healing**: Failed steps expose a direct retry action. If a regression trace points to a completed prerequisite, only that unit and its transitive dependents are reopened and re-verified in dependency order. Repeated failure signatures persist across attempts and advance the escalation ladder to prevent identical repair loops. Operators can also jump back from a completed step; the V2 plan and checklist are both updated.
* **Retry Limits**: Work units allow up to 5 automatic attempts by default. Unexpected execution exceptions are logged, recorded against the affected unit, and returned as explicit resumable failures until the limit is reached. An explicit operator retry restarts the retry budget for that blocked step.
* **Cost and latency controls**: Builder context is capped at an estimated 8,000 tokens, the builder receives only task-relevant tool schemas, relevant unit tests replace project-wide test context, and Basic tasks rely on deterministic QA gates instead of a separate per-unit semantic-review model call. Orchid schema correction and provider retries are bounded, the Gemini client is reused through a run, and Git-backed snapshots avoid redundant ZIP archives.
* **Run History**: Deleting an Agent Run stops its supervised jobs and asks whether to keep its project files or delete the task's project folder. Folder deletion is limited to direct child folders of the configured Agent Workspace.

---

## 4. Job & Server Supervision (`zeno/engine/jobs.py`)

* **Windowless Execution**: Agent commands, tests, package operations, virtual-environment setup, and allowlisted Windows app launches use `CREATE_NO_WINDOW` and `SW_HIDE`, preventing intrusive command windows.
* **Process Tree Termination**: Kills entire process trees cleanly using `taskkill /PID <pid> /T /F` (with `psutil` recursive kill fallback), ensuring no orphan servers hold open socket ports.
* **Visual Verification**: Uses `mss` and `Pillow` to take window screenshots for GUI applications (e.g., Tkinter, Pygame) and stores them in the step evidence log.

---

## 5. Storage & State Persistence (`zeno/engine/storage.py`)

* **Separation of Concerns**: Conversational chat history lives in `zeno/assistant_chats.json`, while workspace states and queues reside in `zeno/agent_runs.json`.
* **Atomic State Updates**: Checklists, conversations, agent runs, permissions, memory, and settings are written via temporary files and atomically replaced, preventing partially-written state on abrupt termination.
* **Read-Only Inspector**: The conversational Assistant can inspect agent workspace states and progress without mutating running tasks.
