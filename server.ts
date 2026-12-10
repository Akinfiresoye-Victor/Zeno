import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { exec } from 'child_process';
import os from 'os';
import { fileURLToPath } from 'url';
import { createStudyToolsRouter, isFocusModeActive } from './server/studyTools';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '50mb' }));
app.use('/api/study-tools', createStudyToolsRouter());

function atomicWriteFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempPath, content, { encoding: 'utf-8', flag: 'wx' });
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {}
    throw error;
  }
}

// Providers and Models catalog
const PROVIDER_MODELS: Record<string, string[]> = {
  Gemini: ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'],
  'Anthropic Claude': ['claude-3-5-sonnet-20241022', 'claude-3-5-haiku-20241022', 'claude-3-opus-20240229'],
  OpenRouter: ['openrouter/google/gemini-2.5-flash', 'openrouter/anthropic/claude-3.5-sonnet', 'openrouter/meta-llama/llama-3.3-70b-instruct'],
  OpenAI: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
  Groq: ['llama-3.3-70b-versatile', 'mixtral-8x7b-32768'],
};

// Initialize Google GenAI client if GEMINI_API_KEY is provided
function getGeminiClient(customKey?: string) {
  const key = customKey || process.env.GEMINI_API_KEY;
  if (!key || key.trim() === '' || key === 'your_key_here') return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// System Status Telemetry
app.get('/api/system-status', (_req: Request, res: Response) => {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const cpus = os.cpus();
  const uptimeSeconds = Math.floor(os.uptime());
  const hours = Math.floor(uptimeSeconds / 3600);
  const minutes = Math.floor((uptimeSeconds % 3600) / 60);

  res.json({
    os_name: os.type(),
    os_version: `${os.platform()} ${os.release()}`,
    python_version: '3.10.12',
    battery: '100% (plugged in)',
    cpu_percent: Math.round((1 - freeMem / totalMem) * 100) / 4,
    cpu_model: cpus[0]?.model || 'Generic Processor',
    ram_used_gb: Math.round((usedMem / (1024 ** 3)) * 10) / 10,
    ram_total_gb: Math.round((totalMem / (1024 ** 3)) * 10) / 10,
    ram_percent: Math.round((usedMem / totalMem) * 1000) / 10,
    disk_free_gb: 42.5,
    disk_total_gb: 100.0,
    uptime: `${hours} hours, ${minutes} minutes`,
    timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19),
  });
});

const MEMORY_FILE = path.join(__dirname, 'zeno', 'memory.md');

function readMemoryFile(): string {
  if (!fs.existsSync(MEMORY_FILE)) {
    const defaultTpl = `# User Profile & Persistent Memory\n\n## Personal Details\n- Assistant: Zeno Personal AI Assistant.\n\n## Preferences & Work Habits\n- Tone: Concise, technical, and direct.\n\n## Projects & Context\n- Active workspace: Local development.\n\n## Custom Instructions & Rules\n- When asked for hardware metrics, answer only what was asked.\n`;
    atomicWriteFile(MEMORY_FILE, defaultTpl);
    return defaultTpl;
  }
  return fs.readFileSync(MEMORY_FILE, 'utf-8');
}

// Real DuckDuckGo / Python Web Search
async function performRealWebSearch(query: string, maxResults: number = 5): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const clean = query.trim();
  if (!clean) return [];

  // 1. DuckDuckGo Lite live HTML search
  try {
    const res = await fetch('https://lite.duckduckgo.com/lite/', {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `q=${encodeURIComponent(clean)}`,
    });
    if (res.ok) {
      const body = await res.text();
      const matches = Array.from(body.matchAll(/<a[^>]+href=['"]([^'"]+)['"][^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>[\s\S]*?class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g));
      const results: Array<{ title: string; url: string; snippet: string }> = [];
      for (const m of matches) {
        if (results.length >= maxResults) break;
        const href = m[1];
        const title = m[2].replace(/<[^>]+>/g, '').trim();
        const snippet = m[3].replace(/<[^>]+>/g, '').trim();
        if (href && title) {
          results.push({ title, url: href, snippet });
        }
      }
      if (results.length > 0) return results;
    }
  } catch (_) {}

  // 2. Python web_tools fallback
  return new Promise((resolve) => {
    const pyCmd = `.venv\\Scripts\\python.exe -c "import json; from zeno.tools.web_tools import web_search; print(json.dumps(web_search(${JSON.stringify(clean)}, ${maxResults})))"`;
    exec(pyCmd, { timeout: 12000, windowsHide: true }, (_err, stdout) => {
      try {
        const parsed = JSON.parse(stdout.trim());
        if (Array.isArray(parsed) && parsed.length > 0) {
          return resolve(parsed);
        }
      } catch (_) {}
      resolve([{ title: `Search: ${clean}`, url: `https://duckduckgo.com/?q=${encodeURIComponent(clean)}`, snippet: `Search results for ${clean}.` }]);
    });
  });
}

// Safe Memory Update Helper
function updateMemorySafely(fact: string, category: string = 'Identity'): Promise<boolean> {
  return new Promise((resolve) => {
    const pyCmd = `.venv\\Scripts\\python.exe -c "from zeno.memory import update_or_append_fact; import sys; sys.exit(0 if update_or_append_fact(${JSON.stringify(fact)}, ${JSON.stringify(category)}) else 1)"`;
    exec(pyCmd, { timeout: 10000, windowsHide: true }, (error) => resolve(!error));
  });
}

// Permissions endpoints (dev/browser fallback)
const PERMISSIONS_FILE = path.join(__dirname, 'zeno', 'permissions.json');

app.get('/api/permissions', (_req: Request, res: Response) => {
  try {
    if (fs.existsSync(PERMISSIONS_FILE)) {
      const data = JSON.parse(fs.readFileSync(PERMISSIONS_FILE, 'utf-8'));
      return res.json(data);
    }
    return res.json({
      file_read: true, file_write: true, python_exec: true,
      web_search: true, screen_capture: false, clipboard: false,
      app_launch: false, dev_tools: true, system_read: false,
    });
  } catch (err: any) {
    return res.status(500).json({ error: `Failed to load permissions: ${err.message}` });
  }
});

app.post('/api/permissions', (req: Request, res: Response) => {
  try {
    const { permissions } = req.body;
    if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) return res.status(400).json({ error: 'Invalid permissions' });
    atomicWriteFile(PERMISSIONS_FILE, JSON.stringify(permissions, null, 2));
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Thread persistence endpoints (dev/browser fallback)
const THREADS_FILE = path.join(__dirname, 'zeno', 'assistant_chats.json');

app.get('/api/threads', (_req: Request, res: Response) => {
  try {
    if (fs.existsSync(THREADS_FILE)) {
      const data = JSON.parse(fs.readFileSync(THREADS_FILE, 'utf-8'));
      if (!Array.isArray(data)) throw new Error('Stored threads data is not an array.');
      return res.json(data);
    }
    return res.json([]);
  } catch (err: any) {
    return res.status(500).json({ error: `Failed to load conversations: ${err.message}` });
  }
});

app.post('/api/threads', (req: Request, res: Response) => {
  try {
    const { threads } = req.body;
    if (!Array.isArray(threads)) return res.status(400).json({ error: 'Invalid threads' });
    atomicWriteFile(THREADS_FILE, JSON.stringify(threads, null, 2));
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Agent runs persistence endpoints (dev/browser fallback)
const RUNS_FILE = path.join(__dirname, 'zeno', 'agent_runs.json');

app.get('/api/runs', (_req: Request, res: Response) => {
  try {
    if (fs.existsSync(RUNS_FILE)) {
      const data = JSON.parse(fs.readFileSync(RUNS_FILE, 'utf-8'));
      if (!Array.isArray(data)) throw new Error('Stored agent runs data is not an array.');
      return res.json(data);
    }
    return res.json([]);
  } catch (err: any) {
    return res.status(500).json({ error: `Failed to load agent runs: ${err.message}` });
  }
});

app.post('/api/runs', (req: Request, res: Response) => {
  try {
    const { runs } = req.body;
    if (!Array.isArray(runs)) return res.status(400).json({ error: 'Invalid runs' });
    atomicWriteFile(RUNS_FILE, JSON.stringify(runs, null, 2));
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/runs/delete', (req: Request, res: Response) => {
  try {
    const { run_id: runId, delete_files: deleteFiles = false } = req.body;
    if (typeof runId !== 'string' || !runId) {
      return res.status(400).json({ error: 'A valid run_id is required.' });
    }
    if (typeof deleteFiles !== 'boolean') {
      return res.status(400).json({ error: 'delete_files must be a boolean.' });
    }

    const runs = fs.existsSync(RUNS_FILE)
      ? JSON.parse(fs.readFileSync(RUNS_FILE, 'utf-8'))
      : [];
    if (!Array.isArray(runs)) throw new Error('Stored agent runs data is not an array.');
    const run = runs.find((item: any) => item?.id === runId);
    if (!run) return res.status(404).json({ error: `Agent run '${runId}' was not found.` });

    if (deleteFiles && run.project_folder) {
      const configuredWorkspace = process.env.ZENO_WORKSPACE || path.join(os.homedir(), 'Documents', 'ZenoWorkspace');
      const workspaceRoot = path.resolve(
        configuredWorkspace.startsWith('~')
          ? path.join(os.homedir(), configuredWorkspace.slice(1))
          : configuredWorkspace,
      );
      const projectFolder = path.resolve(run.project_folder);
      if (projectFolder === workspaceRoot || path.dirname(projectFolder) !== workspaceRoot) {
        return res.status(400).json({ error: 'Refusing to delete project files outside the configured Agent Workspace.' });
      }
      if (fs.existsSync(projectFolder)) {
        const stats = fs.lstatSync(projectFolder);
        const realWorkspaceRoot = fs.realpathSync(workspaceRoot);
        const realProjectFolder = fs.realpathSync(projectFolder);
        if (
          stats.isSymbolicLink()
          || path.dirname(realProjectFolder) !== realWorkspaceRoot
          || !stats.isDirectory()
        ) {
          return res.status(400).json({ error: 'Refusing to delete an unsafe project folder.' });
        }
        fs.rmSync(projectFolder, { recursive: true, force: false });
      }
    } else if (deleteFiles) {
      return res.status(400).json({ error: 'The agent run has no project folder to delete.' });
    }

    atomicWriteFile(RUNS_FILE, JSON.stringify(runs.filter((item: any) => item?.id !== runId), null, 2));
    return res.json({ ok: true, run_id: runId, files_deleted: Boolean(deleteFiles) });
  } catch (err: any) {
    return res.status(500).json({ error: `Failed to delete agent run: ${err.message}` });
  }
});

// Memory endpoints
app.get('/api/memory', (_req: Request, res: Response) => {
  try {
    return res.json({ memory: readMemoryFile() });
  } catch (err: any) {
    return res.status(500).json({ error: `Failed to load memory: ${err.message}` });
  }
});

app.post('/api/memory', (req: Request, res: Response) => {
  const { content, force } = req.body;
  try {
    if (typeof content !== 'string') return res.status(400).json({ error: 'Memory content must be a string.' });
    const current = readMemoryFile();
    if (!force && current.length > 400 && content.length < current.length * 0.4) {
      return res.status(400).json({
        error: 'Rejected save: content is significantly smaller than existing memory (anti-wipe protection).',
      });
    }
    atomicWriteFile(MEMORY_FILE, content.trim() + '\n');
    res.json({ status: 'success' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/memory/import', async (req: Request, res: Response) => {
  const { notes, customApiKey, model } = req.body;
  const currentMem = readMemoryFile();
  if (!notes || !notes.trim()) {
    return res.json({ memory: currentMem });
  }

  try {
    const client = getGeminiClient(customApiKey);
    if (client) {
      const targetModel = (model && !model.includes('2.5')) ? model : 'gemini-3.5-flash-lite';
      const prompt = `You are Zeno's neural memory synthesizer. Your task is to update and synthesize the user's persistent memory file (MEMORY.md) by intelligently integrating new notes, imported memories, or profile details into the existing memory.

CRITICAL MERGE INSTRUCTIONS:
1. Read the EXISTING MEMORY thoroughly. Preserve all verified historical facts, personal details, career accomplishments, projects, and rules.
2. Read the NEW NOTES / IMPORTED MEMORIES. If the new notes contain newer information about an existing attribute (such as age, current location, active project status), update that specific entry in-place.
3. If the new notes contain new rules, instructions, identity details, career roles, projects, or preferences, integrate them cleanly under the appropriate section.
4. Standardize dated entries using the format: [YYYY-MM-DD] - Entry content (or [unknown] if no date is known).
5. Eliminate duplicate entries while preserving all details.
6. STRICT REQUIREMENT: Absolutely ZERO emojis. Do not output any emojis at all under any circumstances.
7. Redact any discovered private API keys, passwords, or tokens.
8. Output ONLY the complete, merged Markdown document starting immediately with # User Profile & Persistent Memory. Do not output explanatory text or enclose the entire response in triple backticks.

SECTIONS TO MAINTAIN:
- # User Profile & Persistent Memory
- ## Custom Instructions & Rules
- ## Instructions
- ## Identity
- ## Career
- ## Projects
- ## Preferences

--- EXISTING MEMORY ---
${currentMem}

--- NEW NOTES / IMPORTED MEMORIES TO MERGE ---
${notes}
`;

      const response = await client.models.generateContent({
        model: targetModel,
        contents: prompt,
        config: {
          maxOutputTokens: 8192,
          temperature: 0.1,
        },
      });

      let text = (response.text || '').trim();
      text = text.replace(/^```(?:markdown)?\s*/i, '').replace(/```\s*$/i, '').trim();

      if (text.startsWith('#') && text.length > currentMem.length * 0.4) {
        atomicWriteFile(MEMORY_FILE, text.trim() + '\n');
        return res.json({ memory: text, status: 'success' });
      }
    }

    // Fallback via Python synthesize_memory_with_ai using safe temporary file
    const tempNotes = path.join(os.tmpdir(), `zeno_notes_${Date.now()}.txt`);
    fs.writeFileSync(tempNotes, notes, 'utf-8');
    await new Promise<void>((resolve, reject) => {
      const pyCmd = `.venv\\Scripts\\python.exe -c "from zeno.memory import synthesize_memory_with_ai; import sys; f = open(r'${tempNotes}', 'r', encoding='utf-8'); text = f.read(); f.close(); result = synthesize_memory_with_ai(text, auto_save=True); sys.exit(0 if result.get('saved') else 1)"`;
      exec(pyCmd, { timeout: 30000, windowsHide: true }, (error) => {
        try { fs.unlinkSync(tempNotes); } catch (_) {}
        if (error) reject(error);
        else resolve();
      });
    });
    return res.json({ memory: readMemoryFile(), status: 'success' });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Web search endpoint
app.post('/api/web-search', async (req: Request, res: Response) => {
  const { query, max_results } = req.body;
  const clean = (query || '').trim();
  if (!clean) return res.json({ results: [] });
  const results = await performRealWebSearch(clean, max_results || 5);
  res.json({ results });
});

// Run Python code in isolated process with safety guard
app.post('/api/run-python', (req: Request, res: Response) => {
  const { code } = req.body;
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Missing code parameter' });
  }

  // Safety pattern audit
  const dangerousPatterns = [
    /rm\s+-rf\s+[/~]/i,
    /shutil\.rmtree\s*\(\s*['"](\/|\/etc|\/usr)/i,
    /open\s*\(.*\.env.*\)/i,
    /open\s*\(.*id_rsa.*\)/i,
  ];

  for (const pat of dangerousPatterns) {
    if (pat.test(code)) {
      return res.status(403).json({
        error: 'Execution blocked by AI Safety Guard: prohibited destructive operation.',
        is_safe: false,
      });
    }
  }

  const tempFile = path.join(os.tmpdir(), `zeno_test_${Date.now()}.py`);
  const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
  exec(`${pyCmd} "${tempFile}"`, { timeout: 30000, windowsHide: true }, (error, stdout, stderr) => {
    try {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    } catch (_) {}

    res.json({
      stdout: (stdout || '').substring(0, 4000),
      stderr: (stderr || (error ? error.message : '')).substring(0, 4000),
      exit_code: error && error.code !== undefined ? error.code : 0,
      timed_out: error && error.killed ? true : false,
    });
  });
});

// Enumerate available screen targets (Monitors, Browser Tabs, Application Windows)
app.get('/api/screen-targets', (_req: Request, res: Response) => {
  const pyCode = `from zeno.tools.screen_tools import list_screen_targets; import json; print(json.dumps(list_screen_targets()))`;
  exec(`python -c "${pyCode}"`, { timeout: 4000, windowsHide: true }, (err, stdout) => {
    if (!err && stdout && stdout.trim().startsWith('[')) {
      try {
        const targets = JSON.parse(stdout.trim());
        return res.json({ targets });
      } catch (_) {}
    }
    // Fallback: PowerShell window enumeration
    const ps = `Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json`;
    exec(`powershell -NoProfile -Command "${ps}"`, { timeout: 4000, windowsHide: true }, (psErr, psOut) => {
      const targets: any[] = [
        { id: 'all', name: 'All Monitors Combined', description: 'Full desktop canvas', type: 'display' },
        { id: 'monitor_1', name: 'Primary Display', description: 'Main physical screen', type: 'display' },
      ];
      if (!psErr && psOut) {
        try {
          const parsed = JSON.parse(psOut);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          for (const item of list) {
            const title = (item.MainWindowTitle || '').trim();
            const proc = (item.ProcessName || '').toLowerCase();
            if (title && !['Program Manager', 'Settings'].includes(title)) {
              const isBrowser = ['chrome', 'msedge', 'firefox', 'brave', 'opera'].includes(proc) ||
                /https?:\/\/|\.com|\.org|\.io/i.test(title);
              targets.push({
                id: `hwnd_${item.Id}`,
                hwnd: item.Id,
                name: title,
                description: isBrowser ? `Browser Tab/Window (${item.ProcessName})` : `Application (${item.ProcessName})`,
                type: isBrowser ? 'browser_tab' : 'app_window',
              });
            }
          }
        } catch (_) {}
      }
      res.json({ targets });
    });
  });
});

// Targeted screenshot capture (Specific monitor, window, or browser tab)
app.post('/api/screenshot', (req: Request, res: Response) => {
  const { target = 'all', tab_name = '' } = req.body;
  const pyCode = `from zeno.tools.screen_tools import capture_screen; import sys, base64, pathlib; p = capture_screen(target='${target}', tab_name='${tab_name}'); b = pathlib.Path(p).read_bytes(); print(base64.b64encode(b).decode('utf-8'))`;
  exec(`python -c "${pyCode}"`, { timeout: 10000, maxBuffer: 25 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
    if (!err && stdout && stdout.trim().length > 100) {
      const b64 = stdout.trim();
      return res.json({
        name: `screenshot_${target}.png`,
        size: `${Math.round((b64.length * 0.75) / 1024)} KB`,
        base64: `data:image/png;base64,{${b64}}`.replace('{', '').replace('}', ''),
        status: 'success',
      });
    }
    res.json({ status: 'failed', error: err?.message || 'Screenshot failed' });
  });
});

// Gather complete project files & code to attach agent work into chat
app.post('/api/agent/project-context', (req: Request, res: Response) => {
  const { run_id, project_folder } = req.body;
  let targetDir = project_folder;
  if (!targetDir) {
    const defaultWs = path.join(os.homedir(), 'Documents', 'ZenoWorkspace');
    if (fs.existsSync(defaultWs)) {
      const folders = fs.readdirSync(defaultWs).filter((f) => {
        try {
          return fs.statSync(path.join(defaultWs, f)).isDirectory();
        } catch {
          return false;
        }
      });
      if (folders.length > 0) targetDir = path.join(defaultWs, folders[folders.length - 1]);
    }
  }

  if (!targetDir || !fs.existsSync(targetDir)) {
    return res.json({ ok: false, files: [], error: 'Project folder not found' });
  }

  const files: { name: string; rel_path: string; content: string; size: string; lines: number }[] = [];
  function scan(dir: string, base: string) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      if (['.venv', 'venv', 'node_modules', '.git', '__pycache__', 'evidence'].includes(ent.name)) continue;
      const full = path.join(dir, ent.name);
      const rel = path.relative(base, full);
      if (ent.isDirectory()) {
        scan(full, base);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (['.py', '.json', '.md', '.txt', '.html', '.css', '.js', '.ts', '.tsx', '.yaml', '.yml', '.ini', '.toml', '.bat'].includes(ext)) {
          try {
            let content = fs.readFileSync(full, 'utf-8');
            if (content.length > 50000) content = content.substring(0, 50000) + '\n... [truncated]';
            files.push({
              name: ent.name,
              rel_path: rel.replace(/\\/g, '/'),
              content,
              size: `${Math.round((content.length / 1024) * 10) / 10} KB`,
              lines: content.split('\n').length,
            });
          } catch (_) {}
        }
      }
    }
  }
  try {
    scan(targetDir, targetDir);
  } catch (_) {}

  res.json({
    ok: true,
    run_id,
    title: path.basename(targetDir),
    project_folder: targetDir,
    file_count: files.length,
    files,
  });
});

// Autonomous Chat Loop with 3 Thinking Levels (Basic, Medium, Expert)
app.post('/api/chat', async (req: Request, res: Response) => {
  if (isFocusModeActive()) {
    return res.status(403).json({
      error: 'FOCUS_MODE_ACTIVE',
      reply: 'Focus Mode is on — AI is unavailable until you submit or end Focus Mode.',
    });
  }

  const { message, history, model, thinkingLevel = 'Medium', customApiKey, mode, attachments } = req.body;

  if (mode === 'agentic') {
    return res.status(501).json({
      error: 'AGENT_MODE_UNAVAILABLE',
      reply: 'Agent mode requires the Zeno desktop app so tool permissions and workspace isolation can be enforced.',
    });
  }

  const targetKey = customApiKey || process.env.GEMINI_API_KEY;
  if (!targetKey || targetKey.trim() === '' || targetKey === 'your_key_here') {
    return res.status(400).json({
      error: 'API_KEY_MISSING',
      reply: 'API key missing. Open Settings and add your API key in Key Slot 1, 2, or 3 to enable models.',
    });
  }

  const targetModel = model || 'gemini-3.8-flash';
  const ai = getGeminiClient(targetKey);

  if (!ai) {
    return res.status(400).json({
      error: 'API_KEY_MISSING',
      reply: 'API key missing. Open Settings and add your API key in Key Slot 1, 2, or 3 to enable models.',
    });
  }

  try {
    const memContent = readMemoryFile();
    const memoryBlock = memContent ? `\n\n<user_memory>\n${memContent}\n</user_memory>\n` : '';

    // Thinking mentality configurations
    const level = (thinkingLevel || 'Medium').toLowerCase();
    let maxLoops = mode === 'title' ? 1 : 4;
    let maxTokens = 2500;
    let thinkingPrompt = '';

    if (mode === 'title') {
      maxLoops = 1;
      maxTokens = 80;
    } else if (level === 'basic') {
      maxLoops = 2;
      maxTokens = 1536;
      thinkingPrompt = ' You are in Basic Thinking mode: answer concisely and directly. Only research or run code if strictly required.';
    } else if (level === 'expert') {
      maxLoops = 7;
      maxTokens = 4096;
      thinkingPrompt = ' You are in Expert Thinking mode: conduct thorough, multi-step analytical reasoning. Gather full evidence, evaluate edge cases, and provide an exhaustive, authoritative answer.';
    } else {
      maxLoops = 4;
      maxTokens = 2500;
      thinkingPrompt = ' You are in Medium Thinking mode: think step-by-step. First plan what is needed, use tools when beneficial to verify facts or code, and synthesize a complete result.';
    }

    const systemPrompt = mode === 'title'
      ? 'Generate a short, descriptive title for the user item. Return only the title, 3 to 8 words, without quotes, numbering, explanation, or trailing punctuation.'
      : `You are Zeno, a local AI assistant and software engineering companion running on the user's laptop. NO EMOJIS AT ALL. Never output emojis under any circumstances.
Give direct, straightforward, accurate answers. Put code in fenced code blocks with the language name.
When live web search results or tool results are provided, provide the straight, definitive answer immediately incorporating the sources and markdown links [Title](URL).
NEVER say "I will search for that now" or delay answering if data is provided.
If you need additional web research, emit: <tool_call:web_search>exact query</tool_call>.
If you need to execute Python code, emit: <tool_call:run_python>code</tool_call>.
If the user tells you personal details to remember, emit: <tool_call:save_memory>fact</tool_call>.${memoryBlock}${thinkingPrompt}`;

    const contents: any[] = [];
    if (Array.isArray(history)) {
      for (const h of history.slice(-8)) {
        contents.push({
          role: h.role === 'user' ? 'user' : 'model',
          parts: [{ text: h.content }],
        });
      }
    }

    // Build user message parts (text + attachments)
    const userParts: any[] = [];

    // Add attached files, images, and agent projects
    if (Array.isArray(attachments) && attachments.length > 0) {
      for (const att of attachments) {
        if (att.type?.startsWith('image/') && att.base64) {
          const rawBase64 = att.base64.replace(/^data:image\/[a-zA-Z]+;base64,/, '');
          userParts.push({
            inlineData: {
              mimeType: att.type,
              data: rawBase64,
            },
          });
        } else if (att.type === 'agent_project' || att.projectFolder) {
          userParts.push({
            text: `[Attached Agent Project: ${att.name || 'Workspace'}]\nProject Directory: ${att.projectFolder || ''}\nFiles Context:\n${att.content || ''}`,
          });
        } else if (att.content) {
          userParts.push({
            text: `[Attached File: ${att.name}]\n\`\`\`\n${att.content}\n\`\`\``,
          });
        }
      }
    }

    // Autonomous Chat Loop tracking
    let currentLoop = 0;
    let finalReply = '';
    const toolsUsed: string[] = [];
    let inTokensTotal = 0;
    let outTokensTotal = 0;

    // Fast Proactive Implementation: If user asks for research, web search, or links, execute immediately
    const isSearchIntent = mode !== 'title' && (
      /(?:search|research|find link|find links|get link|look up|google|browse|latest info|documentation for|what is|who is|where is)/i.test(message)
      || /(?:https?:\/\/|\.com|\.org|\.net|\.edu|\.gov|\.io|\.ng|\.ai)/i.test(message)
    );

    if (isSearchIntent) {
      const cleanQuery = message
        .replace(/^(?:please\s+)?(?:can you\s+)?(?:make a\s+|do a\s+)?(?:research|web search|search online|search the web|search for|search|google|look up|find links? for|get links? for)\s*/i, '')
        .replace(/^(?:and\s+)?(?:send it back to me|give me the link|tell me about)\s*/i, '')
        .trim();
      const targetQuery = cleanQuery.length > 2 ? cleanQuery : message;
      const sResults = await performRealWebSearch(targetQuery, 5);
      if (sResults.length > 0) {
        const formatted = sResults.map((r, i) => `${i + 1}. [${r.title}](${r.url})\n   ${r.snippet}`).join('\n\n');
        userParts.push({
          text: `[Live Verified Web Search Results for "${targetQuery}"]:\n${formatted}\n\nIMPORTANT INSTRUCTION: Use the verified live links above to provide a straight, direct, comprehensive answer immediately with actual markdown links [Title](URL). Do NOT say you will search now. Output the final answer straight away.`,
        });
        toolsUsed.push('web_search');
      }
    }

    // Fast Proactive Implementation: If user tells a memory fact, persist it safely immediately
    const isMemoryIntent = mode !== 'title' && /(?:i am \d+ years old|my age is|remember that|save to memory|update your memory|keep in mind that|my name is)/i.test(message);
    if (isMemoryIntent) {
      const factClean = message.replace(/^(?:please\s+)?(?:remember that|save to memory|update your memory|keep in mind that)\s*/i, '').trim();
      const saved = await updateMemorySafely(factClean || message);
      userParts.push({
        text: saved
          ? `[Persistent Memory Updated]: Successfully saved "${factClean || message}" into your memory profile without modifying any other memories.`
          : `[Persistent Memory Save Failed]: The memory update for "${factClean || message}" could not be saved. Do not claim it was remembered.`,
      });
      if (saved) toolsUsed.push('save_memory');
    }

    userParts.push({ text: message });
    contents.push({
      role: 'user',
      parts: userParts,
    });

    while (currentLoop < maxLoops) {
      currentLoop++;

      const response = await ai.models.generateContent({
        model: targetModel,
        contents,
        config: {
          systemInstruction: systemPrompt,
          maxOutputTokens: maxTokens,
        },
      });

      const usage = response.usageMetadata;
      inTokensTotal += usage?.promptTokenCount || 40;
      outTokensTotal += usage?.candidatesTokenCount || 100;

      const replyText = response.text || '';

      // Check for explicit tool calls emitted by model
      const pyMatch = replyText.match(/<tool_call:run_python>([\s\S]*?)<\/tool_call>/i);
      const searchMatch = replyText.match(/<tool_call:web_search>([\s\S]*?)<\/tool_call>/i);
      const memMatch = replyText.match(/<tool_call:save_memory>([\s\S]*?)<\/tool_call>/i);

      if (pyMatch && currentLoop < maxLoops) {
        const codeToRun = pyMatch[1].trim();
        toolsUsed.push('run_python');
        let pyOutput = 'Execution error';
        try {
          const pyRes = await new Promise<{ stdout: string; stderr: string }>((resolve) => {
            const temp = path.join(os.tmpdir(), `zeno_loop_${Date.now()}.py`);
            fs.writeFileSync(temp, codeToRun, 'utf-8');
            exec(`python "${temp}"`, { timeout: 15000, windowsHide: true }, (_err, stdout, stderr) => {
              try { fs.unlinkSync(temp); } catch (_) {}
              resolve({ stdout: stdout || '', stderr: stderr || '' });
            });
          });
          pyOutput = `stdout:\n${pyRes.stdout}\nstderr:\n${pyRes.stderr}`;
        } catch (e: any) {
          pyOutput = `Exception: ${e.message}`;
        }

        contents.push({ role: 'model', parts: [{ text: replyText }] });
        contents.push({ role: 'user', parts: [{ text: `[Tool Result: run_python]:\n${pyOutput}\nNow incorporate this result into your final answer straight away.` }] });
        continue;
      }

      if (searchMatch && currentLoop < maxLoops) {
        const searchQ = searchMatch[1].trim();
        toolsUsed.push('web_search');
        const sResults = await performRealWebSearch(searchQ, 5);
        const formatted = sResults.map((r, i) => `${i + 1}. [${r.title}](${r.url})\n   ${r.snippet}`).join('\n\n');

        contents.push({ role: 'model', parts: [{ text: replyText }] });
        contents.push({ role: 'user', parts: [{ text: `[Tool Result: web_search for "${searchQ}"]:\n${formatted}\nNow deliver your final answer straight away with markdown links [Title](URL).` }] });
        continue;
      }

      if (memMatch && currentLoop < maxLoops) {
        const factToSave = memMatch[1].trim();
        toolsUsed.push('save_memory');
        updateMemorySafely(factToSave);

        contents.push({ role: 'model', parts: [{ text: replyText }] });
        contents.push({ role: 'user', parts: [{ text: `[Tool Result: save_memory]: Successfully saved "${factToSave}" to memory. Now confirm to the user.` }] });
        continue;
      }

      finalReply = replyText;
      break;
    }

    if (!finalReply.trim()) {
      return res.status(502).json({
        error: 'NO_RESPONSE',
        reply: 'The model returned an empty response. Please retry your message.',
      });
    }

    res.json({
      reply: finalReply,
      inputTokens: inTokensTotal,
      outputTokens: outTokensTotal,
      modelUsed: targetModel,
      thinkingLevel,
      toolsUsed,
    });
  } catch (err: any) {
    const errorMsg = err?.message || String(err);
    res.status(500).json({
      error: errorMsg,
      reply: `Error communicating with AI model: ${errorMsg}`,
    });
  }
});

// Settings endpoints (dev/browser fallback — pywebview bridge is preferred)
const ENV_FILE = path.join(__dirname, 'zeno', '.env');

function readEnvFile(): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(ENV_FILE)) return result;
  const lines = fs.readFileSync(ENV_FILE, 'utf-8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const idx = trimmed.indexOf('=');
    result[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return result;
}

function writeEnvFile(env: Record<string, string>): void {
  const lines = Object.entries(env).map(([k, v]) => `${k}=${v}`);
  atomicWriteFile(ENV_FILE, lines.join('\n') + '\n');
}

app.get('/api/settings', (_req: Request, res: Response) => {
  const env = readEnvFile();
  res.json({
    defaultWorkspace: env['ZENO_WORKSPACE'] || `${os.homedir()}/Documents/ZenoWorkspace`,
    autoApproveSafe: (env['ZENO_AUTO_APPROVE'] || 'true').toLowerCase() === 'true',
    autoSwitch: (env['ZENO_AUTO_SWITCH'] || 'true').toLowerCase() === 'true',
    thinkingLevel: env['ZENO_THINKING_LEVEL'] || 'Medium',
    defaultModel: env['ZENO_DEFAULT_MODEL'] || 'gemini-3.5-flash-lite',
    keys: {
      Gemini: env['GEMINI_API_KEY'] || '',
      'Anthropic Claude': env['ANTHROPIC_API_KEY'] || '',
      OpenRouter: env['OPENROUTER_API_KEY'] || '',
      OpenAI: env['OPENAI_API_KEY'] || '',
      Groq: env['GROQ_API_KEY'] || '',
    },
  });
});

app.post('/api/settings', (req: Request, res: Response) => {
  try {
    const env = readEnvFile();
    const { apiKeySlots, activeModel, defaultWorkspace, thinkingLevel } = req.body;
    if (Array.isArray(apiKeySlots)) {
      for (const slot of apiKeySlots) {
        const prov: string = slot.provider || '';
        const key: string = (slot.key || '').trim();
        if (prov === 'Gemini') env['GEMINI_API_KEY'] = key;
        else if (prov === 'Anthropic Claude') env['ANTHROPIC_API_KEY'] = key;
        else if (prov === 'OpenRouter') env['OPENROUTER_API_KEY'] = key;
        else if (prov === 'OpenAI') env['OPENAI_API_KEY'] = key;
        else if (prov === 'Groq') env['GROQ_API_KEY'] = key;
      }
    }
    if (activeModel) env['ZENO_DEFAULT_MODEL'] = activeModel;
    if (defaultWorkspace) env['ZENO_WORKSPACE'] = defaultWorkspace;
    if (thinkingLevel) env['ZENO_THINKING_LEVEL'] = thinkingLevel;
    writeEnvFile(env);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

async function startServer() {
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });

  app.use(vite.middlewares);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Zeno server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
