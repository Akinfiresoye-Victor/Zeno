export type ProjectWorkspaceMode = 'none' | 'sandbox' | 'existing';
export type KnowledgeKind = 'file' | 'folder_copy' | 'folder_link' | 'snippet' | 'url';
export type KnowledgeStatus = 'pending' | 'indexing' | 'ready' | 'error';

export interface Project {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  instructions: string;
  starred: boolean;
  archived: boolean;
  created_at: number;
  updated_at: number;
  last_opened_at: number;
  default_model?: string;
  workspace_mode: ProjectWorkspaceMode;
  workspace_path: string;
  linked_folder_edits_allowed: boolean;
  local_only: boolean;
  use_global_memory: boolean;
  enabled_tool_packs: string[];
  knowledge_mode: 'auto' | 'full' | 'retrieval';
  knowledge_mode_threshold: number;
  better_search: boolean;
  learn_from_chats: boolean;
  include_patterns: string[];
  exclude_patterns: string[];
  knowledge_count?: number;
  chat_count?: number;
  memory?: string;
}

export interface KnowledgeItem {
  id: string;
  project_id: string;
  kind: KnowledgeKind;
  name: string;
  source_path: string;
  url: string;
  stored_path: string;
  size: number;
  token_estimate: number;
  content_hash: string;
  mtime: number;
  status: KnowledgeStatus;
  error: string;
  last_indexed_at: number;
  include_patterns: string[];
  exclude_patterns: string[];
}
