/**
 * Unified Type Definitions for Zeno Desktop AI Assistant
 */

export type NavigationTab = 'assistant' | 'projects' | 'study' | 'ide' | 'files' | 'tools' | 'memory' | 'mascot' | 'mini' | 'settings';

export interface IdeTreeNode {
  name: string;
  path: string;
  relative_path: string;
  is_directory: boolean;
  ext: string;
  runnable: boolean;
  children?: IdeTreeNode[];
}

export interface ZenoWorkspaceFolder {
  name: string;
  path: string;
  modified_at: number;
  item_count: number;
}

export interface ZenoWorkspaceFileEntry {
  name: string;
  path: string;
  ext: string;
  size_bytes: number;
  runnable: boolean;
}

export type ThinkingLevel = 'Auto' | 'Basic' | 'Medium' | 'Expert';

export interface ToolCatalogItem {
  name: string;
  description: string;
  category: string;
  permission: string;
  source: 'zeno' | 'zai';
  parameters: string[];
}

export interface ScreenTarget {
  id: string;
  name: string;
  description: string;
  type: 'display' | 'browser_tab' | 'app_window';
  hwnd?: number;
}

export interface AttachedItem {
  id: string;
  name: string;
  type: string;
  size: string;
  base64?: string;
  content?: string;
  status?: 'preparing' | 'ready' | 'error';
  statusError?: string;
  preparationNote?: string;
  preparationMs?: number;
  folder_session_id?: string;
  folder_path?: string;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  timestamp: string;
  attachments?: AttachedItem[];
  tokens?: { input: number; output: number };
  isStreaming?: boolean;
  thinkingLevel?: ThinkingLevel;
  toolsUsed?: string[];
  verified?: boolean;
  verificationSummary?: string;
}

export interface AssistantThread {
  id: string;
  title: string;
  created_at: number | string;
  last_activity?: number | string;
  updated_at?: number | string;
  messages: AssistantMessage[];
  model?: string;
  total_tokens?: { input: number; output: number };
  project_id?: string;
  source?: 'assistant' | 'study';
}

export interface WorkspaceFile {
  name: string;
  path: string;
  relative_path?: string;
  absolute_path?: string;
  is_directory?: boolean;
  mime_type: string;
  size: string;
  size_formatted?: string;
  size_bytes?: number;
  modified_at?: string | number;
}

export interface ApiKeySlot {
  id: string;
  provider: 'Gemini' | 'Anthropic Claude' | 'OpenRouter' | 'OpenAI' | 'Groq';
  key: string;
}

export interface SystemTelemetry {
  os_name: string;
  os_version: string;
  python_version: string;
  battery: string;
  cpu_percent: number;
  cpu_model: string;
  ram_used_gb: number;
  ram_total_gb: number;
  ram_percent: number;
  disk_free_gb: number;
  disk_total_gb: number;
  uptime: string;
  timestamp: string;
}

export interface MemoryLobe {
  id: string;
  name: string;
  filename: string;
  description: string;
  path: string;
  size: number;
  line_count: number;
  entry_count: number;
  updated_at: string;
}

export interface MemorySearchResult {
  lobe: string;
  lobe_name: string;
  filename: string;
  section: string;
  line_number: number;
  text: string;
}
