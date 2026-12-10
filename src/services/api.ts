/**
 * API Service Client for Zeno Desktop AI Assistant.
 * Seamlessly interfaces with pywebview desktop bridge (window.pywebview.api)
 * or falls back to the local HTTP Express backend (/api/...).
 */

import {
  AssistantThread,
  AttachedItem,
  WorkspaceFile,
  SystemTelemetry,
  ApiKeySlot,
  ScreenTarget,
  MemoryLobe,
  MemorySearchResult,
  ToolCatalogItem,
  OllamaScanResult,
  OllamaOptimizationProfile,
  OllamaModelInfo,
  OllamaSystemSpecs,
  OllamaInstallReadiness,
  OllamaInstallJobStatus,
} from '../types';
import type {
  AssessmentAttempt,
  AssessmentConfig,
  AssessmentPreset,
  Flashcard,
  FocusSession,
  MermaidDiagramType,
  SavedDiagram,
  ScratchpadNote,
  StudyStats,
  StudySummary,
  SummaryKind,
} from '../types/studyTools';

export { projectsApi } from './projectsApi';

declare global {
  interface Window {
    pywebview?: {
      api?: Record<string, (...args: any[]) => Promise<any>>;
    };
  }
}

async function callBridge(method: string, payload?: any): Promise<any> {
  if (typeof window !== 'undefined' && window.pywebview?.api?.[method]) {
    try {
      if (payload !== undefined) {
        return await window.pywebview.api[method](payload);
      }
      return await window.pywebview.api[method]();
    } catch (err) {
      console.error(`pywebview bridge error in ${method}:`, err);
      throw err;
    }
  }
  return null;
}

async function responseJson<T>(response: Response, operation: string): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || data.reply || `${operation} failed (HTTP ${response.status}).`);
  }
  return data as T;
}

function assertSaved(result: any, operation: string): void {
  if (result === false || result?.ok === false) {
    throw new Error(result?.error || `${operation} was not saved.`);
  }
}

const preconnectedModels = new Set<string>();
let timingOverlayEnabled = false;

export const api = {
  attachments: {
    async prepare(attachment: AttachedItem): Promise<{
      ok: boolean;
      token_estimate?: number;
      skipped?: boolean;
      error?: string;
      preparation_ms?: number;
    } | null> {
      const started = timingOverlayEnabled ? performance.now() : 0;
      const bridged = await callBridge('prepare_attachment', { attachment });
      if (bridged === null) return null;
      if (bridged.ok === false) throw new Error(bridged.error || 'Could not prepare attachment.');
      return timingOverlayEnabled
        ? { ...bridged, preparation_ms: performance.now() - started }
        : bridged;
    },

    async prepareFolder(path: string): Promise<{
      ok: boolean;
      session_id?: string;
      root?: string;
      files?: { relative_path: string; size: number; mtime: number }[];
      skipped?: string[];
      cap_message?: string;
      file_count?: number;
      total_bytes?: number;
      error?: string;
      preparation_ms?: number;
    }> {
      const started = timingOverlayEnabled ? performance.now() : 0;
      const bridged = await callBridge('prepare_attachment_folder', { path });
      if (bridged === null) throw new Error('Folder attachments are available only in the desktop app.');
      if (bridged.ok === false) throw new Error(bridged.error || 'Could not prepare the selected folder.');
      return timingOverlayEnabled
        ? { ...bridged, preparation_ms: performance.now() - started }
        : bridged;
    },
  },

  study: {
    async setImmersiveMode(enabled: boolean): Promise<void> {
      const bridged = await callBridge('set_study_mode', { enabled });
      if (bridged !== null) assertSaved(bridged, 'Changing Study Mode');
    },
  },

  // --------------------------------------------------------------------------
  // Assistant Chat & Inspection (Rule A)
  // --------------------------------------------------------------------------
  assistant: {
    async setTimingOverlayVisible(visible: boolean): Promise<void> {
      timingOverlayEnabled = visible;
      await callBridge('set_ultra_timing_overlay', { visible });
    },

    async preconnectProvider(model: string): Promise<void> {
      const key = model.trim().toLowerCase();
      if (!key || preconnectedModels.has(key)) return;
      preconnectedModels.add(key);
      try {
        await callBridge('preconnect_provider', { model });
      } catch (error) {
        preconnectedModels.delete(key);
        throw error;
      }
    },

    async getThreads(): Promise<AssistantThread[]> {
      const bridged = await callBridge('get_assistant_threads');
      if (bridged && Array.isArray(bridged)) return bridged;

      // Fallback to Express backend
      const res = await fetch('/api/threads');
      const data = await responseJson<AssistantThread[]>(res, 'Loading conversations');
      if (!Array.isArray(data)) throw new Error('Stored conversations have an invalid format.');
      return data;

    },

    async createThread(
      title: string = 'New Conversation',
      source: AssistantThread['source'] = 'assistant',
    ): Promise<AssistantThread> {
      const bridged = await callBridge('create_assistant_thread', { title, source });
      if (bridged && bridged.id) return bridged;

      const newThread: AssistantThread = {
        id: `thread-${Date.now()}`,
        title,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        messages: [],
        source,
      };
      // Persist via Express backend
      const existing = await api.assistant.getThreads();
      const updated = [newThread, ...existing];
      const response = await fetch('/api/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threads: updated }),
      });
      await responseJson(response, 'Creating conversation');
      return newThread;
    },

    async updateThread(threadId: string, thread: AssistantThread): Promise<AssistantThread> {
      const bridged = await callBridge('update_assistant_thread', { thread_id: threadId, thread });
      if (bridged !== null) {
        assertSaved(bridged, 'Updating conversation');
        if (!bridged.thread || typeof bridged.thread !== 'object') {
          throw new Error('Updating conversation returned no saved conversation.');
        }
        return bridged.thread as AssistantThread;
      }

      const existing = await api.assistant.getThreads();
      const index = existing.findIndex((item) => item.id === threadId);
      if (index < 0) throw new Error('Conversation not found.');
      const updatedThread = { ...existing[index], ...thread, id: threadId };
      const updated = existing.map((item, itemIndex) => itemIndex === index ? updatedThread : item);
      await api.assistant.saveThreads(updated);
      return updatedThread;
    },

    async compactConversation(payload: {
      messages: { role: string; content: string }[];
      model: string;
      customApiKey?: string;
    }): Promise<{ summary?: string; error?: string; warning?: string }> {
      const bridged = await callBridge('compact_conversation', payload);
      if (bridged === null) {
        throw new Error('Conversation compaction is unavailable outside the desktop app.');
      }
      if (bridged.error && !bridged.summary) {
        throw new Error(bridged.error);
      }
      return bridged;
    },

    async deleteThread(threadId: string): Promise<boolean> {
      const bridged = await callBridge('delete_assistant_thread', { thread_id: threadId });
      if (bridged !== null) {
        assertSaved(bridged, 'Deleting conversation');
        return bridged?.ok ?? true;
      }

      const existing = await api.assistant.getThreads();
      const filtered = existing.filter((t) => t.id !== threadId);
      const response = await fetch('/api/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threads: filtered }),
      });
      await responseJson(response, 'Deleting conversation');
      return true;
    },

    async saveThreads(threads: AssistantThread[]): Promise<void> {
      const nonEmpty = threads.filter((t) => Array.isArray(t.messages) && t.messages.length > 0);
      const bridged = await callBridge('save_assistant_threads', { threads: nonEmpty });
      if (bridged !== null) {
        assertSaved(bridged, 'Saving conversations');
        return;
      }
      // Fallback to Express backend
      const response = await fetch('/api/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threads: nonEmpty }),
      });
      await responseJson(response, 'Saving conversations');
    },

    async sendMessage(payload: {
      message: string;
      history: { role: string; content: string }[];
      model: string;
      thinkingLevel?: string;
      customApiKey?: string;
      attachments?: AttachedItem[];
      mode?: 'chat' | 'agentic' | 'title';
      toolsEnabled?: boolean;
      pinnedTools?: string[];
      threadId?: string;
      projectId?: string;
      studyContext?: { name: string; path: string; content: string };
      signal?: AbortSignal;
    }): Promise<{
      reply: string;
      inputTokens?: number;
      outputTokens?: number;
      thinkingLevel?: string;
      toolsUsed?: string[];
      verified?: boolean;
      verificationSummary?: string;
      stopped?: boolean;
    }> {
      const { signal, ...bridgePayload } = payload;
      const bridged = await callBridge('assistant_send_message', bridgePayload);
      if (bridged !== null) {
        if (bridged.error) throw new Error(bridged.reply || bridged.error);
        if (typeof bridged.reply === 'string' && bridged.reply.trim()) return bridged;
        throw new Error('The assistant returned an empty response. Please retry your message.');
      }

      // Fallback to Express backend /api/chat
      const res = await fetch('/api/chat', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: payload.message,
          history: payload.history,
          model: payload.model,
          thinkingLevel: payload.thinkingLevel || 'Medium',
          customApiKey: payload.customApiKey,
          mode: payload.mode || 'chat',
          toolsEnabled: payload.toolsEnabled,
          pinnedTools: payload.pinnedTools,
          threadId: payload.threadId,
          projectId: payload.projectId,
          studyContext: payload.studyContext,
          attachments: payload.attachments,
        }),
      });
      const result = await responseJson<{
        reply: string;
        inputTokens?: number;
        outputTokens?: number;
        thinkingLevel?: string;
        toolsUsed?: string[];
        verified?: boolean;
        verificationSummary?: string;
      }>(res, 'Sending message');
      if (!result.reply?.trim()) throw new Error('The assistant returned an empty response. Please retry your message.');
      return result;
    },

    async generateTitle(payload: {
      prompt: string;
      model: string;
      customApiKey?: string;
      context?: string;
    }): Promise<string> {
      const response = await api.assistant.sendMessage({
        message: [
          'Generate a crisp, ultra-short chat title (2 to 4 words, MAX 26 characters).',
          'Return ONLY the title — no quotes, no prefix like "Title:", no trailing punctuation.',
          'Avoid filler words like "General", "Understanding", "Help with", "Inquiry", "Conversation".',
          'Examples: "Quarterly Growth Chart", "Tokyo Weather & Rate", "Fix Auth Bug", "Python CSV Parser".',
          `User request:\n${payload.prompt.slice(0, 300)}`,
          payload.context ? `Assistant reply:\n${payload.context.slice(0, 200)}` : '',
        ].filter(Boolean).join('\n\n'),
        history: [],
        model: payload.model,
        customApiKey: payload.customApiKey,
        thinkingLevel: 'Basic',
        mode: 'title',
      });
      let title = response.reply
        .trim()
        .replace(/^(?:title\s*:\s*)/i, '')
        .replace(/^["'“”`*#]+|["'“”`*.!?:;]+$/g, '')
        .replace(/\s+/g, ' ');
      if (!title) throw new Error('The AI did not return a title.');
      // Trim cleanly on a word boundary if longer than 28 chars
      if (title.length > 28) {
        const words = title.split(' ');
        let acc = '';
        for (const w of words) {
          const next = acc ? `${acc} ${w}` : w;
          if (next.length > 28) break;
          acc = next;
        }
        title = acc || title.slice(0, 28);
      }
      return title;
    },

    async stopGeneration(): Promise<boolean> {
      const bridged = await callBridge('stop_chat_generation');
      return Boolean(bridged?.ok);
    },
  },

  // --------------------------------------------------------------------------
  // Tools Catalog
  // --------------------------------------------------------------------------
  tools: {
    async getCatalog(): Promise<ToolCatalogItem[]> {
      const bridged = await callBridge('get_tools_catalog');
      if (bridged && Array.isArray(bridged)) return bridged;

      const res = await fetch('/api/tools').catch(() => null);
      if (res && res.ok) {
        const data = await res.json().catch(() => []);
        if (Array.isArray(data)) return data;
      }
      return [];
    },
  },

  // --------------------------------------------------------------------------
  // Screen and Window Capture Tools
  // --------------------------------------------------------------------------
  screen: {
    async getTargets(): Promise<ScreenTarget[]> {
      const bridged =
        (await callBridge('get_screen_targets')) ||
        (await callBridge('list_screen_targets'));
      if (bridged && Array.isArray(bridged) && bridged.length > 0) return bridged;

      const res = await fetch('/api/screen-targets').catch(() => null);
      if (res && res.ok) {
        const data = await res.json();
        if (Array.isArray(data.targets) && data.targets.length > 0) return data.targets;
      }
      return [
        { id: 'all', name: 'All Monitors Combined', description: 'Full desktop canvas', type: 'display' },
        { id: 'monitor_1', name: 'Primary Display', description: 'Main physical screen', type: 'display' },
      ];
    },

    async capture(target: string = 'all', tabName: string = ''): Promise<{
      base64: string;
      name: string;
      size: string;
      status: string;
      file_path?: string;
    } | null> {
      const bridged = await callBridge('capture_screen', { target, tab_name: tabName });
      if (bridged && bridged.base64 && bridged.status !== 'failed') return bridged;

      const res = await fetch('/api/screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, tab_name: tabName }),
      }).catch(() => null);
      if (res && res.ok) {
        const data = await res.json();
        if (data.base64 && data.status !== 'failed') return data;
      }
      return null;
    },
  },

  // --------------------------------------------------------------------------
  // Workspace Files (Rule B)
  // --------------------------------------------------------------------------
  files: {
    async listFiles(projectFolder?: string): Promise<WorkspaceFile[]> {
      const bridged = await callBridge('list_project_files', { project_folder: projectFolder });
      if (bridged && Array.isArray(bridged)) return bridged;
      return [];
    },

    async readFileBase64(filePath: string): Promise<{
      ok: boolean;
      viewer_kind?: string;
      path?: string;
      name?: string;
      ext?: string;
      mime_type?: string;
      size_bytes?: number;
      text?: string;
      base64?: string;
      editable?: boolean;
      page_count?: number;
      paragraphs?: string[];
      tables?: string[][][];
      sheets?: { name: string; rows: string[][] }[];
      entries?: { name: string; size_bytes: number; compressed_bytes: number; is_dir: boolean }[];
      is_directory?: boolean;
      is_unsupported?: boolean;
      message?: string;
      error?: string;
    }> {
      const bridged = await callBridge('read_file_for_viewer', { path: filePath });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },

    async saveFile(path: string, content: string): Promise<{ ok: boolean; path?: string; error?: string }> {
      const bridged = await callBridge('save_workspace_file', { path, content });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },

    async createItem(payload: {
      projectFolder?: string;
      relativePath: string;
      kind: 'file' | 'folder';
      content?: string;
    }): Promise<{ ok: boolean; path?: string; name?: string; error?: string }> {
      const bridged = await callBridge('create_workspace_item', {
        project_folder: payload.projectFolder,
        relative_path: payload.relativePath,
        kind: payload.kind,
        content: payload.content || '',
      });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },

    async renameItem(payload: {
      projectFolder?: string;
      oldPath: string;
      newName: string;
    }): Promise<{ ok: boolean; new_path?: string; error?: string }> {
      const bridged = await callBridge('rename_workspace_item', {
        project_folder: payload.projectFolder,
        old_path: payload.oldPath,
        new_name: payload.newName,
      });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },

    async revealInExplorer(filePath: string): Promise<boolean> {
      const bridged = await callBridge('open_in_explorer', { path: filePath });
      if (bridged) return true;
      return false;
    },

    async captureScreenshot(): Promise<{
      base64: string;
      name: string;
      size: string;
      status: string;
    } | null> {
      const bridged = await callBridge('capture_screen', { target: 'all' });
      if (bridged && bridged.base64) return bridged;
      return null;
    },
  },

  // --------------------------------------------------------------------------
  // Memory & System Telemetry
  // --------------------------------------------------------------------------
  memory: {
    async getMemory(): Promise<string> {
      const bridged = await callBridge('get_user_memory');
      if (bridged && bridged.memory !== undefined) return bridged.memory;

      const res = await fetch('/api/memory');
      const data = await responseJson<{ memory?: string }>(res, 'Loading memory');
      if (typeof data.memory !== 'string') throw new Error('Stored memory has an invalid format.');
      return data.memory;
    },

    async saveMemory(content: string): Promise<boolean> {
      const bridged = await callBridge('save_user_memory', { content });
      if (bridged !== null) {
        assertSaved(bridged, 'Saving memory');
        return true;
      }

      const res = await fetch('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      await responseJson(res, 'Saving memory');
      return true;
    },

    async getLobes(): Promise<MemoryLobe[]> {
      const bridged = await callBridge('get_memory_lobes');
      if (Array.isArray(bridged)) return bridged;

      const res = await fetch('/api/memory/lobes');
      const data = await responseJson<{ lobes?: MemoryLobe[] }>(res, 'Loading memory lobes');
      return data.lobes || [];
    },

    async getLobe(id: string): Promise<string> {
      const bridged = await callBridge('get_memory_lobe', { lobe_id: id });
      if (bridged && typeof bridged.content === 'string') return bridged.content;

      const res = await fetch(`/api/memory/lobes/${encodeURIComponent(id)}`);
      const data = await responseJson<{ content?: string }>(res, `Loading memory lobe ${id}`);
      return data.content || '';
    },

    async saveLobe(id: string, content: string, force?: boolean): Promise<boolean> {
      const bridged = await callBridge('save_memory_lobe', { lobe_id: id, content, force });
      if (bridged !== null) {
        assertSaved(bridged, `Saving memory lobe ${id}`);
        return true;
      }

      const res = await fetch(`/api/memory/lobes/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, force }),
      });
      await responseJson(res, `Saving memory lobe ${id}`);
      return true;
    },

    async searchLobes(query: string, lobeId?: string): Promise<MemorySearchResult[]> {
      const bridged = await callBridge('search_memory_lobes', { query, lobe_id: lobeId });
      if (bridged && Array.isArray(bridged.results)) return bridged.results;

      const res = await fetch(`/api/memory/search?query=${encodeURIComponent(query)}&lobe=${encodeURIComponent(lobeId || '')}`);
      const data = await responseJson<{ results?: MemorySearchResult[] }>(res, 'Searching memory lobes');
      return data.results || [];
    },

    async synthesize(notes: string, customApiKey?: string, model?: string): Promise<string> {
      const bridged = (await callBridge('synthesize_memory', { notes, customApiKey, model }))
        || (await callBridge('import_memory_ai', { notes, customApiKey, model }));
      if (bridged !== null) {
        if (bridged.error) throw new Error(bridged.error);
        if (bridged.saved === false || bridged.status === 'error') {
          throw new Error(bridged.error || 'Synthesized memory could not be saved.');
        }
        if (bridged.memory) return bridged.memory;
        throw new Error('Memory synthesis returned no saved memory.');
      }

      const res = await fetch('/api/memory/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes, customApiKey, model }),
      });
      const data = await responseJson<{ memory?: string }>(res, 'Synthesizing memory');
      if (typeof data.memory !== 'string' || !data.memory.trim()) {
        throw new Error('Memory synthesis completed without returning saved memory.');
      }
      return data.memory;
    },
  },

  // --------------------------------------------------------------------------
  // Settings & System Status
  // --------------------------------------------------------------------------
  settings: {
    async getSystemStatus(): Promise<SystemTelemetry | null> {
      const bridged = await callBridge('get_system_status');
      if (bridged && bridged.os_name) return bridged;

      const res = await fetch('/api/system-status');
      return await responseJson<SystemTelemetry>(res, 'Loading system status');
    },

    async getPermissions(): Promise<Record<string, boolean>> {
      const bridged = await callBridge('get_permissions');
      if (bridged && typeof bridged === 'object') return bridged;
      // Fallback to Express backend
      const res = await fetch('/api/permissions');
      return await responseJson<Record<string, boolean>>(res, 'Loading permissions');
    },

    async savePermissions(permissions: Record<string, boolean>): Promise<boolean> {
      const bridged = await callBridge('save_all_permissions', { permissions });
      if (bridged !== null) {
        assertSaved(bridged, 'Saving permissions');
        return true;
      }
      // Fallback to Express backend
      const res = await fetch('/api/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissions }),
      });
      await responseJson(res, 'Saving permissions');
      return true;
    },

    async saveApiKeys(slots: { provider: string; key: string }[]): Promise<boolean> {
      const bridged = await callBridge('save_settings', { apiKeySlots: slots });
      if (bridged !== null) {
        assertSaved(bridged, 'Saving API keys');
        return true;
      }
      // Fallback to Express backend
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKeySlots: slots }),
      });
      await responseJson(res, 'Saving API keys');
      return true;
    },

    async loadApiKeys(): Promise<{ provider: string; key: string }[] | null> {
      const bridged = await callBridge('get_settings');
      if (bridged && bridged.keys) {
        const slots: { provider: string; key: string }[] = [];
        for (const [provider, key] of Object.entries(bridged.keys)) {
          if (typeof key === 'string' && key.trim()) {
            slots.push({ provider, key: key as string });
          }
        }
        return slots.length > 0 ? slots : null;
      }
      return null;
    },

    async loadAllSettings(): Promise<Record<string, any> | null> {
      const bridged = await callBridge('get_settings');
      if (bridged) return bridged;

      // Fallback to Express backend
      const res = await fetch('/api/settings');
      return await responseJson<Record<string, any>>(res, 'Loading settings');
    },

    async saveActiveModel(model: string): Promise<boolean> {
      const bridged = await callBridge('save_settings', { activeModel: model });
      if (bridged !== null) {
        assertSaved(bridged, 'Saving active model');
        return true;
      }

      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activeModel: model }),
      });
      await responseJson(res, 'Saving active model');
      return true;
    },

    async getAvailableModels(customApiKey?: string): Promise<string[]> {
      const bridged = await callBridge('list_available_models', customApiKey ? { customApiKey } : undefined);
      if (Array.isArray(bridged) && bridged.length > 0) return bridged;
      return [];
    },

    async saveWorkspaceDir(dir: string): Promise<boolean> {
      const bridged = await callBridge('save_settings', { defaultWorkspace: dir });
      if (bridged !== null) {
        assertSaved(bridged, 'Saving workspace directory');
        return true;
      }

      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultWorkspace: dir }),
      });
      await responseJson(res, 'Saving workspace directory');
      return true;
    },

    async saveSettings(payload: Record<string, any>): Promise<boolean> {
      const bridged = await callBridge('save_settings', payload);
      if (bridged !== null) {
        assertSaved(bridged, 'Saving settings');
        return true;
      }

      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      await responseJson(res, 'Saving settings');
      return true;
    },
  },

  // Delete methods across tabs
  delete: {
    async files(payload: { paths?: string[]; all?: boolean; projectFolder?: string }): Promise<boolean> {
      const bridged = await callBridge('delete_workspace_files', payload);
      if (bridged) return bridged.ok;
      return true;
    },

    async jobs(jobIds?: string[]): Promise<boolean> {
      const bridged = await callBridge('clear_background_jobs', { job_ids: jobIds });
      if (bridged) return true;
      return true;
    },

    async orchidLogs(logIds?: (number | string)[]): Promise<boolean> {
      const bridged = await callBridge('clear_safety_evaluations', { log_ids: logIds });
      if (bridged) return bridged.ok;
      return true;
    },

    async getOrchidLogs(limit = 20): Promise<Array<{
      id: number;
      timestamp: string;
      tool_name: string;
      arguments_json?: string;
      exit_code?: number | null;
      duration_ms?: number | null;
      output_preview?: string;
    }>> {
      const bridged = await callBridge('get_safety_logs', { limit });
      return Array.isArray(bridged) ? bridged : [];
    },
  },

  // --------------------------------------------------------------------------
  // Thistle IDE / Thistle Editor
  // --------------------------------------------------------------------------
  ide: {
    async listZenoWorkspaceFolders(): Promise<{ name: string; path: string; modified_at: number; item_count: number }[]> {
      const bridged = await callBridge('ide_list_zeno_workspace_folders');
      if (Array.isArray(bridged)) return bridged;
      return [];
    },

    async listZenoWorkspaceEntries(): Promise<{
      root: string;
      folders: { name: string; path: string; modified_at: number; item_count: number }[];
      files: { name: string; path: string; ext: string; size_bytes: number; runnable: boolean }[];
    }> {
      const bridged = await callBridge('ide_list_zeno_workspace_entries');
      if (bridged && Array.isArray(bridged.folders)) return bridged;
      return { root: '', folders: [], files: [] };
    },

    async getAgentProgress(): Promise<{
      running: boolean;
      events: string[];
      touched_files: string[];
    }> {
      const bridged = await callBridge('ide_get_agent_progress');
      if (bridged) return bridged;
      return { running: false, events: [], touched_files: [] };
    },

    async listTree(projectFolder: string): Promise<{ ok: boolean; root?: string; name?: string; nodes?: any[]; error?: string }> {
      const bridged = await callBridge('ide_list_tree', { project_folder: projectFolder });
      if (bridged) return bridged;
      return { ok: false, nodes: [], error: 'Bridge not available' };
    },

    async pickFolder(directory?: string): Promise<{ ok: boolean; path?: string; cancelled?: boolean; error?: string }> {
      const bridged = await callBridge('ide_pick_folder', { directory });
      if (bridged) return bridged;
      return { ok: false, error: 'Native folder picker is only available in desktop mode.' };
    },

    async pickFile(directory?: string): Promise<{ ok: boolean; path?: string; parent?: string; cancelled?: boolean; error?: string }> {
      const bridged = await callBridge('ide_pick_file', { directory });
      if (bridged) return bridged;
      return { ok: false, error: 'Native file picker is only available in desktop mode.' };
    },

    async runFile(filePath: string, projectFolder?: string): Promise<{
      ok: boolean;
      command?: string;
      cwd?: string;
      stdout?: string;
      stderr?: string;
      exit_code?: number;
      timed_out?: boolean;
      duration_ms?: number;
      error?: string;
    }> {
      const bridged = await callBridge('ide_run_file', {
        file_path: filePath,
        project_folder: projectFolder,
      });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },

    async runTerminalCommand(command: string, cwd?: string): Promise<{
      ok: boolean;
      stdout?: string;
      stderr?: string;
      exit_code?: number;
      cwd?: string;
      duration_ms?: number;
      error?: string;
    }> {
      const bridged = await callBridge('ide_run_terminal_command', { command, cwd });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },

    async gladiolusTest(payload: {
      projectFolder?: string;
      filePath?: string;
      model: string;
      customApiKey?: string;
    }): Promise<{
      ok: boolean;
      passed: boolean;
      used_ai?: boolean;
      summary?: string;
      test_file_path?: string;
      test_file_name?: string;
      test_code?: string;
      output?: string;
      exit_code?: number;
      duration_ms?: number;
      issues?: string[];
      error?: string;
    }> {
      const bridged = await callBridge('ide_gladiolus_test', {
        project_folder: payload.projectFolder,
        file_path: payload.filePath,
        model: payload.model,
        customApiKey: payload.customApiKey,
      });
      if (bridged) return bridged;
      return { ok: false, passed: false, error: 'Bridge not available' };
    },

    async aiEdit(payload: {
      message: string;
      history: { role: string; content: string }[];
      projectFolder?: string;
      activeFile?: string;
      activeContent?: string;
      model: string;
      customApiKey?: string;
    }): Promise<{
      reply: string;
      inputTokens?: number;
      outputTokens?: number;
      toolsUsed?: string[];
      touchedFiles?: string[];
      undoSnapshots?: { path: string; existed: boolean; previous_content: string | null }[];
      verified?: boolean;
      verificationSummary?: string;
      orchidChecked?: boolean;
      stopped?: boolean;
      error?: string;
    }> {
      const bridged = await callBridge('ide_ai_edit', {
        message: payload.message,
        history: payload.history,
        project_folder: payload.projectFolder,
        active_file: payload.activeFile,
        active_content: payload.activeContent,
        model: payload.model,
        customApiKey: payload.customApiKey,
      });
      if (bridged) return bridged;
      return { reply: 'Bridge not available.', error: 'BRIDGE_UNAVAILABLE' };
    },

    async undoEdit(
      snapshots: { path: string; existed: boolean; previous_content: string | null }[],
      projectFolder?: string,
    ): Promise<{ ok: boolean; restored?: string[]; deleted?: string[]; errors?: string[]; error?: string }> {
      const bridged = await callBridge('ide_undo_edit', {
        snapshots,
        project_folder: projectFolder,
      });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },

    async terminalStart(command: string, cwd?: string): Promise<{
      ok: boolean;
      immediate?: boolean;
      session_id?: string;
      output?: string;
      exit_code?: number;
      cwd?: string;
      error?: string;
    }> {
      const bridged = await callBridge('ide_terminal_start', { command, cwd });
      if (bridged) return bridged;
      return { ok: false, immediate: true, output: 'Bridge not available\n', exit_code: -1 };
    },

    async runFileInteractive(filePath: string, projectFolder?: string): Promise<{
      ok: boolean;
      session_id?: string;
      command?: string;
      cwd?: string;
      error?: string;
    }> {
      const bridged = await callBridge('ide_run_file_interactive', {
        file_path: filePath,
        project_folder: projectFolder,
      });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },

    async terminalPoll(sessionId: string): Promise<{
      ok: boolean;
      running: boolean;
      output: string;
      exit_code: number | null;
      cwd?: string;
    }> {
      const bridged = await callBridge('ide_terminal_poll', { session_id: sessionId });
      if (bridged) return bridged;
      return { ok: false, running: false, output: '', exit_code: -1 };
    },

    async terminalInput(sessionId: string, text: string): Promise<{ ok: boolean; error?: string }> {
      const bridged = await callBridge('ide_terminal_input', { session_id: sessionId, text });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },

    async terminalInterrupt(sessionId: string): Promise<{ ok: boolean; stopped?: boolean; error?: string }> {
      const bridged = await callBridge('ide_terminal_interrupt', { session_id: sessionId });
      if (bridged) return bridged;
      return { ok: false, error: 'Bridge not available' };
    },
  },

  // --------------------------------------------------------------------------
  // Study Tools Suite
  // --------------------------------------------------------------------------
  studyTools: {
    async getFocus(): Promise<FocusSession> {
      const res = await fetch('/api/study-tools/focus');
      return responseJson<FocusSession>(res, 'Loading Focus Mode');
    },
    async startFocus(durationMinutes?: number, reason: 'manual' | 'test' | 'exam' = 'manual', attemptId?: string): Promise<FocusSession> {
      const res = await fetch('/api/study-tools/focus/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationMinutes, reason, attemptId }),
      });
      return responseJson<FocusSession>(res, 'Starting Focus Mode');
    },
    async stopFocus(): Promise<FocusSession> {
      const res = await fetch('/api/study-tools/focus/stop', { method: 'POST' });
      return responseJson<FocusSession>(res, 'Stopping Focus Mode');
    },
    async getPresets(): Promise<AssessmentPreset[]> {
      const res = await fetch('/api/study-tools/presets');
      return responseJson<AssessmentPreset[]>(res, 'Loading presets');
    },
    async savePreset(name: string, config: AssessmentPreset['config']): Promise<AssessmentPreset> {
      const res = await fetch('/api/study-tools/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, config }),
      });
      return responseJson<AssessmentPreset>(res, 'Saving preset');
    },
    async deletePreset(id: string): Promise<void> {
      const res = await fetch(`/api/study-tools/presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await responseJson(res, 'Deleting preset');
    },
    async generateAssessment(payload: { config: AssessmentConfig; model?: string; customApiKey?: string }): Promise<AssessmentAttempt> {
      const res = await fetch('/api/study-tools/assessments/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return responseJson<AssessmentAttempt>(res, 'Generating assessment');
    },
    async getActiveAttempt(): Promise<AssessmentAttempt | null> {
      const res = await fetch('/api/study-tools/assessments/active');
      return responseJson<AssessmentAttempt | null>(res, 'Loading active assessment');
    },
    async saveProgress(id: string, progress: Partial<Pick<AssessmentAttempt, 'answers' | 'flaggedIds' | 'hintsUsedIds' | 'tabSwitches' | 'pausedAt' | 'pausedTotalMs' | 'endsAt'>>): Promise<void> {
      const res = await fetch(`/api/study-tools/assessments/${encodeURIComponent(id)}/progress`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(progress),
      });
      await responseJson(res, 'Saving progress');
    },
    async requestHint(id: string, questionId: string): Promise<{ hint: string }> {
      const res = await fetch(`/api/study-tools/assessments/${encodeURIComponent(id)}/hint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId }),
      });
      return responseJson<{ hint: string }>(res, 'Getting hint');
    },
    async submitAssessment(id: string, payload: { answers: Record<string, string | string[]>; tabSwitches: { timestamp: string }[]; model?: string; customApiKey?: string }): Promise<AssessmentAttempt> {
      const res = await fetch(`/api/study-tools/assessments/${encodeURIComponent(id)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return responseJson<AssessmentAttempt>(res, 'Submitting assessment');
    },
    async abandonAssessment(id: string): Promise<void> {
      const res = await fetch(`/api/study-tools/assessments/${encodeURIComponent(id)}/abandon`, { method: 'POST' });
      await responseJson(res, 'Abandoning assessment');
    },
    async getHistory(): Promise<AssessmentAttempt[]> {
      const res = await fetch('/api/study-tools/history');
      return responseJson<AssessmentAttempt[]>(res, 'Loading assessment history');
    },
    async generateMermaid(payload: { material: string; diagramType: MermaidDiagramType; model?: string; customApiKey?: string }): Promise<{ code: string }> {
      const res = await fetch('/api/study-tools/mermaid/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return responseJson<{ code: string }>(res, 'Generating diagram');
    },
    async fixMermaid(payload: { code: string; errorMessage: string; model?: string; customApiKey?: string }): Promise<{ code: string }> {
      const res = await fetch('/api/study-tools/mermaid/fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return responseJson<{ code: string }>(res, 'Fixing diagram');
    },
    async getDiagrams(): Promise<SavedDiagram[]> {
      const res = await fetch('/api/study-tools/diagrams');
      return responseJson<SavedDiagram[]>(res, 'Loading diagrams');
    },
    async saveDiagram(payload: { title: string; type: MermaidDiagramType; code: string }): Promise<SavedDiagram> {
      const res = await fetch('/api/study-tools/diagrams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return responseJson<SavedDiagram>(res, 'Saving diagram');
    },
    async deleteDiagram(id: string): Promise<void> {
      const res = await fetch(`/api/study-tools/diagrams/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await responseJson(res, 'Deleting diagram');
    },
    async getFlashcards(): Promise<Flashcard[]> {
      const res = await fetch('/api/study-tools/flashcards');
      return responseJson<Flashcard[]>(res, 'Loading flashcards');
    },
    async generateFlashcards(payload: { material: string; sourceName?: string; count?: number; model?: string; customApiKey?: string }): Promise<Flashcard[]> {
      const res = await fetch('/api/study-tools/flashcards/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return responseJson<Flashcard[]>(res, 'Generating flashcards');
    },
    async createFlashcard(payload: { front: string; back: string; topic?: string; sourceName?: string }): Promise<Flashcard> {
      const res = await fetch('/api/study-tools/flashcards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return responseJson<Flashcard>(res, 'Creating flashcard');
    },
    async updateFlashcard(id: string, patch: Partial<Flashcard>): Promise<Flashcard> {
      const res = await fetch(`/api/study-tools/flashcards/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      return responseJson<Flashcard>(res, 'Updating flashcard');
    },
    async deleteFlashcard(id: string): Promise<void> {
      const res = await fetch(`/api/study-tools/flashcards/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await responseJson(res, 'Deleting flashcard');
    },
    async getSummaries(): Promise<StudySummary[]> {
      const res = await fetch('/api/study-tools/summaries');
      return responseJson<StudySummary[]>(res, 'Loading summaries');
    },
    async generateSummary(payload: { material: string; sourceName?: string; kind: SummaryKind; model?: string; customApiKey?: string }): Promise<StudySummary> {
      const res = await fetch('/api/study-tools/summary/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return responseJson<StudySummary>(res, 'Generating summary');
    },
    async getScratchpad(sourceKey: string): Promise<ScratchpadNote> {
      const res = await fetch(`/api/study-tools/scratchpad?sourceKey=${encodeURIComponent(sourceKey)}`);
      return responseJson<ScratchpadNote>(res, 'Loading scratchpad');
    },
    async saveScratchpad(sourceKey: string, content: string): Promise<ScratchpadNote> {
      const res = await fetch('/api/study-tools/scratchpad', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceKey, content }),
      });
      return responseJson<ScratchpadNote>(res, 'Saving scratchpad');
    },
    async logSession(payload: { label: string; mode: string; durationSeconds: number }): Promise<void> {
      const res = await fetch('/api/study-tools/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      await responseJson(res, 'Logging study session');
    },
    async getStats(): Promise<StudyStats> {
      const res = await fetch('/api/study-tools/stats');
      return responseJson<StudyStats>(res, 'Loading study stats');
    },
  },

  // --------------------------------------------------------------------------
  // Ollama Local AI Setup, Hardware Scan & Optimization
  // --------------------------------------------------------------------------
  ollama: {
    async connectAndScan(payload?: {
      host?: string;
      model?: string;
      autoOptimize?: boolean;
    }): Promise<OllamaScanResult> {
      const bridged = await callBridge('ollama_connect_and_scan', payload || {});
      if (bridged) return bridged as OllamaScanResult;
      throw new Error('Ollama local connection requires the ZenoThistle desktop app.');
    },

    async startService(host?: string): Promise<{ ok: boolean; running?: boolean; error?: string }> {
      const bridged = await callBridge('ollama_start_service', { host });
      if (bridged) return bridged;
      return { ok: false, error: 'Desktop bridge unavailable.' };
    },

    async getOptimization(payload: {
      model: string;
      host?: string;
      autoOptimize?: boolean;
    }): Promise<{
      ok: boolean;
      model?: OllamaModelInfo | null;
      optimization: OllamaOptimizationProfile;
      specs: OllamaSystemSpecs;
    }> {
      const bridged = await callBridge('ollama_get_optimization', payload);
      if (bridged) return bridged;
      throw new Error('Desktop bridge unavailable.');
    },

    async applyOptimization(mode: string): Promise<{ ok: boolean; mode?: string }> {
      const bridged = await callBridge('ollama_apply_optimization', { mode });
      if (bridged) return bridged;
      return { ok: false };
    },

    async pullModel(model: string, host?: string): Promise<{ ok: boolean; model?: string; status?: string; error?: string }> {
      const bridged = await callBridge('ollama_pull_model', { model, host });
      if (bridged) return bridged;
      return { ok: false, error: 'Desktop bridge unavailable.' };
    },

    async checkInstallReadiness(model: string, host?: string): Promise<OllamaInstallReadiness> {
      const bridged = await callBridge('ollama_check_install_readiness', { model, host });
      if (bridged) return bridged as OllamaInstallReadiness;
      return { ok: false, can_install: false, error: 'Desktop bridge unavailable.' };
    },

    async startModelInstall(model: string, host?: string): Promise<OllamaInstallJobStatus> {
      const bridged = await callBridge('ollama_start_model_install', { model, host });
      if (bridged) return bridged as OllamaInstallJobStatus;
      throw new Error('Desktop bridge unavailable.');
    },

    async startAppInstall(): Promise<OllamaInstallJobStatus> {
      const bridged = await callBridge('ollama_start_app_install', {});
      if (bridged) return bridged as OllamaInstallJobStatus;
      throw new Error('Desktop bridge unavailable.');
    },

    async getInstallStatus(jobId: string): Promise<OllamaInstallJobStatus> {
      const bridged = await callBridge('ollama_get_install_status', { jobId });
      if (bridged) return bridged as OllamaInstallJobStatus;
      throw new Error('Desktop bridge unavailable.');
    },

    async respondInstallPrompt(jobId: string, answer: string): Promise<OllamaInstallJobStatus> {
      const bridged = await callBridge('ollama_respond_install_prompt', { jobId, answer });
      if (bridged) return bridged as OllamaInstallJobStatus;
      throw new Error('Desktop bridge unavailable.');
    },

    async cancelInstall(jobId: string): Promise<OllamaInstallJobStatus> {
      const bridged = await callBridge('ollama_cancel_install', { jobId });
      if (bridged) return bridged as OllamaInstallJobStatus;
      throw new Error('Desktop bridge unavailable.');
    },
  },
};
