import type { KnowledgeItem, Project } from '../types/projects';
import type { AssistantThread } from '../types';

type BridgePayload = Record<string, unknown>;
type BridgeApi = Record<string, (payload?: BridgePayload) => Promise<unknown>>;

function bridge(): BridgeApi | undefined {
  return typeof window !== 'undefined' ? window.pywebview?.api as BridgeApi | undefined : undefined;
}

async function call<T>(method: string, payload: BridgePayload = {}): Promise<T> {
  const fn = bridge()?.[method];
  if (!fn) throw new Error(`Project bridge method unavailable: ${method}`);
  return await fn(payload) as T;
}

export const projectsApi = {
  list: (payload: BridgePayload = {}) => call<Project[]>('projects_list', payload),
  get: (projectId: string) => call<Project>('projects_get', { project_id: projectId }),
  create: (project: Partial<Project>) => call<Project>('projects_create', project as BridgePayload),
  update: (projectId: string, patch: Partial<Project>) =>
    call<Project>('projects_update', { project_id: projectId, ...patch }),
  delete: (projectId: string) => call<{ ok: boolean }>('projects_delete', { project_id: projectId }),
  duplicate: (projectId: string) => call<Project>('projects_duplicate', { project_id: projectId }),
  export: (projectId: string, destination?: string) =>
    call<{ ok: boolean; path?: string; error?: string }>('projects_export', { project_id: projectId, destination }),
  import: (path: string) => call<{ ok: boolean; project?: Project; error?: string }>('projects_import', { path }),
  knowledge: (projectId: string) =>
    call<KnowledgeItem[]>('projects_knowledge_list', { project_id: projectId }),
  addFile: (projectId: string, path: string, name?: string) =>
    call<Record<string, unknown>>('projects_add_file', { project_id: projectId, path, name }),
  addFiles: (projectId: string, paths: string[]) =>
    call<{ ok: boolean; job_id?: string; error?: string }>('projects_add_files', { project_id: projectId, paths }),
  job: (jobId: string) =>
    call<{ id: string; status: 'queued' | 'running' | 'completed' | 'error'; total: number; completed: number; current: string; error: string }>('projects_job', { job_id: jobId }),
  previewFolder: (path: string) =>
    call<Record<string, unknown>>('projects_preview_folder', { path }),
  addFolder: (projectId: string, path: string, mode: 'copy' | 'link', include: string[] = [], exclude: string[] = []) =>
    call<Record<string, unknown>>('projects_add_folder', { project_id: projectId, path, mode, include_patterns: include, exclude_patterns: exclude }),
  addSnippet: (projectId: string, title: string, text: string) =>
    call<Record<string, unknown>>('projects_add_snippet', { project_id: projectId, title, text }),
  addUrl: (projectId: string, url: string) =>
    call<Record<string, unknown>>('projects_add_url', { project_id: projectId, url }),
  removeKnowledge: (itemId: string) =>
    call<{ ok: boolean }>('projects_remove_knowledge', { item_id: itemId }),
  sync: (projectId: string, itemId: string) =>
    call<Record<string, unknown>>('projects_sync', { project_id: projectId, item_id: itemId }),
  search: (projectId: string, query: string) =>
    call<Record<string, unknown>[]>('projects_search', { project_id: projectId, query, k: 6 }),
  read: (projectId: string, path: string, lineRange?: [number, number]) =>
    call<Record<string, unknown>>('projects_read', { project_id: projectId, path, line_range: lineRange }),
  memoryGet: (projectId: string) => call<{ text: string }>('projects_memory_get', { project_id: projectId }),
  autoMemoryGet: (projectId: string) =>
    call<{ text: string; recent_context: string }>('projects_auto_memory_get', { project_id: projectId }),
  memorySet: (projectId: string, text: string) =>
    call<{ ok: boolean; text: string }>('projects_memory_set', { project_id: projectId, text }),
  linkThread: (projectId: string, threadId: string) =>
    call<{ ok: boolean }>('projects_thread_link', { project_id: projectId, thread_id: threadId }),
  threads: (projectId: string) => call<AssistantThread[]>('projects_threads', { project_id: projectId }),
  unlinkThread: (projectId: string, threadId: string) =>
    call<{ ok: boolean }>('projects_thread_unlink', { project_id: projectId, thread_id: threadId }),
  renameThread: (threadId: string, title: string) =>
    call<{ ok: boolean; error?: string }>('projects_thread_rename', { thread_id: threadId, title }),
  nativeFiles: () => call<{ ok: boolean; paths: string[]; error?: string }>('projects_native_files'),
  nativeFolder: () => call<{ ok: boolean; path: string; error?: string }>('projects_native_folder'),
};
