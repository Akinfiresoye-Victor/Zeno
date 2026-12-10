/**
 * Unified Type Definitions for Zeno Desktop AI Assistant
 */

export type NavigationTab = 'assistant' | 'projects' | 'study' | 'ide' | 'files' | 'tools' | 'memory' | 'mascot' | 'mini' | 'settings' | 'help';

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

export type ConnectionMode = 'api' | 'ollama';

export interface OllamaServiceStatus {
  installed: boolean;
  running: boolean;
  binary_path: string;
  version: string;
  host: string;
  model_count: number;
  error: string;
}

export interface OllamaSystemSpecs {
  os: string;
  os_release: string;
  cpu_model: string;
  cpu_cores_physical: number;
  cpu_cores_logical: number;
  cpu_percent: number;
  ram_total_gb: number;
  ram_available_gb: number;
  ram_percent: number;
  disk_free_gb: number;
  on_battery: boolean;
  battery_percent: number | null;
  gpu_name: string;
  gpu_vendor: string;
  gpu_vram_gb: number;
  gpu_vram_free_gb: number;
  has_dedicated_gpu: boolean;
  tier: 'ultra_low' | 'low' | 'mid' | 'high' | 'workstation';
  tier_label: string;
  tier_summary: string;
}

export interface OllamaModelRecommendation {
  name: string;
  size_gb: number;
  parameter_size?: string;
  min_ram_gb?: number;
  role: string;
  reason: string;
  score?: number;
  smoothness_score?: number;
  power_score?: number;
  status?: 'optimal' | 'tight' | 'too_heavy';
  speed_label?: string;
  estimated_ram_gb?: number;
}

export interface OllamaModelCompatibility {
  status: 'optimal' | 'tight' | 'too_heavy';
  severity: 'ok' | 'warning' | 'critical';
  score: number;
  smoothness_score?: number;
  power_score?: number;
  speed_label: string;
  estimated_ram_gb: number;
  fits_in_vram: boolean;
  headline: string;
  explanation: string;
  can_proceed: boolean;
  recommendations: OllamaModelRecommendation[];
}

export interface OllamaModelInfo {
  name: string;
  size_bytes: number;
  size_gb: number;
  modified_at: string;
  family: string;
  parameter_size: string;
  quantization_level: string;
  compatibility: OllamaModelCompatibility;
}

export interface OllamaOptimizationProfile {
  profile_key: 'critical_saver' | 'low_end_optimized' | 'balanced' | 'max_performance';
  auto_optimize: boolean;
  recommended_perf_mode: 'low' | 'medium' | 'high' | 'ultra';
  keep_alive: string;
  ollama_options: Record<string, any>;
  app_tweaks: {
    max_history_messages: number;
    max_output_tokens: number;
    max_file_read_chars: number;
    compact_system_prompt: boolean;
    disable_background_memory_extraction: boolean;
  };
  badges: string[];
  summary: string;
}

export interface OllamaSetupStep {
  step: number;
  title: string;
  detail: string;
  command: string;
}

export interface OllamaSetupGuide {
  os: string;
  download_url: string;
  install_command: string;
  starter_model: string;
  recommendations: OllamaModelRecommendation[];
  steps: OllamaSetupStep[];
}

export interface OllamaCatalog {
  recommended_top3: OllamaModelRecommendation[];
  other_models: OllamaModelRecommendation[];
  all_models: OllamaModelRecommendation[];
}

export interface OllamaScanResult {
  ok: boolean;
  status: OllamaServiceStatus;
  specs: OllamaSystemSpecs;
  models: OllamaModelInfo[];
  activeModel: string;
  optimization: OllamaOptimizationProfile;
  setupGuide: OllamaSetupGuide;
  catalog?: OllamaCatalog;
}

export interface OllamaInstallReadiness {
  ok: boolean;
  can_install: boolean;
  already_installed?: boolean;
  needs_confirmation?: boolean;
  confirmation_reason?: string;
  model?: string;
  estimated_size_gb?: number;
  disk_free_gb?: number;
  compatibility?: OllamaModelCompatibility;
  error?: string;
}

export interface OllamaInstallJobStatus {
  ok: boolean;
  job_id: string;
  kind: 'model' | 'app';
  target: string;
  status: 'checking' | 'needs_confirm' | 'downloading' | 'verifying' | 'done' | 'error' | 'cancelled';
  stage: string;
  percent: number;
  completed_bytes: number;
  total_bytes: number;
  logs: string[];
  prompt: {
    id: string;
    message: string;
    options: string[];
  } | null;
  error: string;
}
