import { ActivityLevel, ChatterLevel, MascotOutfit } from '../mascot/types';
import { Theme } from '../ui/theme';

export type AutonomyLevel = 'ask' | 'assist' | 'auto';
export type ModelMode = 'fast' | 'smart' | 'local';
export type TrayIconStyle = 'logo' | 'thistle';
export type ErrandStatus =
  | 'queued'
  | 'running'
  | 'needs_approval'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface MiniContextSnapshot {
  window_title: string;
  process_name: string;
  workspace: string;
  clipboard: string;
  selection: string;
  screenshot_b64?: string;
}

export interface MiniErrand {
  id: string;
  text: string;
  source: string;
  context: MiniContextSnapshot;
  status: ErrandStatus;
  current_step: string;
  result: string;
  artifacts: string[];
  error: string;
  created_at: string;
  started_at: string;
  finished_at: string;
  model_used: string;
  tokens_in: number;
  tokens_out: number;
  tool_count: number;
  tools_exposed: number;
  tools_total: number;
  tokens_saved_est: number;
}

export interface ApprovalRequest {
  approval_id: string;
  errand_id: string;
  tool_name: string;
  summary: string;
  folder: string;
  args_preview: string;
}

export interface HotkeyConflict {
  combo: string;
  reason: string;
  suggestions: string[];
}

export interface MiniMascotSettings {
  enabled: boolean;
  nickname: string;
  speech_bubbles: boolean;
  chatter: ChatterLevel;
  activity: ActivityLevel;
  buddy_enabled: boolean;
  tray_style: TrayIconStyle;
  outfit: MascotOutfit;
}

export interface MiniSettings {
  theme: Theme;
  lite_mode: boolean;
  autonomy: AutonomyLevel;
  model_mode: ModelMode;
  fast_model: string;
  smart_model: string;
  local_model: string;
  ollama_url: string;
  daily_token_cap: number;
  hide_on_blur: boolean;
  voice_input_enabled: boolean;
  voice_output_enabled: boolean;
  start_with_windows: boolean;
  paused: boolean;
  focus_mode: boolean;
  routines_enabled: boolean;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  hotkeys: {
    summon: string;
    selection: string;
    panic: string;
  };
  context: {
    capture_selection: boolean;
    capture_clipboard: boolean;
    capture_window: boolean;
    capture_workspace: boolean;
    capture_screenshot: boolean;
  };
  always_allow_folders: string[];
  mascot: MiniMascotSettings;
  hotkey_conflicts?: Record<string, HotkeyConflict>;
  buddy_supported?: boolean;
  buddy_unsupported_reason?: string;
}

export interface MiniRoutine {
  id: string;
  name: string;
  description: string;
  trigger_type: 'schedule' | 'file' | 'clipboard' | 'app_focus' | 'idle';
  trigger_config: Record<string, unknown>;
  errand_template: string;
  proactivity: 'notify' | 'approve' | 'auto';
  cooldown_seconds: number;
  enabled: boolean;
  is_template?: boolean;
  last_run_at?: string;
  last_result?: string;
}

export interface MiniStats {
  today_tokens_used: number;
  today_tokens_saved_est: number;
  today_errands_run: number;
  total_tokens_used: number;
  total_tokens_saved_est: number;
  total_errands_run: number;
  active_count: number;
  pending_approvals: ApprovalRequest[];
}

export interface MiniBusEvent {
  type: string;
  payload: Record<string, unknown>;
}
