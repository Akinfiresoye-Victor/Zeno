import {
  ArrowUp,
  BookOpen,
  Camera,
  Expand,
  FilePlus2,
  FileText,
  FolderOpen,
  Globe2,
  Lock,
  Minimize,
  Paperclip,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import { ScreenshotTargetModal } from '../components/common/ScreenshotTargetModal';
import { renderMarkdown, renderStreamingMarkdown } from '../utils/markdown';
import type { AssistantMessage, AssistantThread, AttachedItem, ScreenTarget, WorkspaceFile } from '../types';
import { usePerformanceMode } from '../ui/lite';
import { useStudyTools } from '../context/StudyToolsContext';
import { StudyToolsPanel } from '../components/study/StudyToolsPanel';

const PdfViewer = React.lazy(() => import('../components/common/viewers/PdfViewer'));
const MarkdownViewer = React.lazy(() => import('../components/common/viewers/MarkdownViewer'));

interface StudyResource {
  name: string;
  path: string;
  ext: string;
  size_bytes: number;
}

interface StudyMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  attachments?: AttachedItem[];
}

interface StudyPaneState {
  id: 'left' | 'right';
  mode: 'study' | 'chat';
  folderPath: string;
  folderOpened: boolean;
  resources: StudyResource[];
  recentResources: StudyResource[];
  activePath: string;
  studyReferencePath: string;
  activeThreadId: string;
  messages: StudyMessage[];
  libraryOpen: boolean;
  libraryWidth: number;
}

interface StudyPageProps {
  activeModel: string;
  apiKey: string;
  projectId: string | null;
  isImmersive: boolean;
  onImmersiveChange: (enabled: boolean) => void;
  threads: AssistantThread[];
  threadsLoaded: boolean;
  onCreateConversation: (title: string, projectId: string | null) => Promise<AssistantThread>;
  onUpdateConversation: (thread: AssistantThread) => Promise<AssistantThread>;
  onDeleteConversation: (thread: AssistantThread) => Promise<void>;
}

type StudyFileData = Awaited<ReturnType<typeof api.files.readFileBase64>>;

const STORAGE_KEY = 'zeno-study-session';
const COMPACT_MESSAGE_THRESHOLD = 30;
const RECENT_MESSAGE_COUNT = 10;
const SUMMARY_PREFIX = '[Conversation Summary]';
const MIN_SPLIT = 0.2;
const MAX_SPLIT = 0.8;
const MAX_STUDY_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const TEXT_ATTACHMENT_EXTENSIONS = new Set([
  '.txt', '.md', '.mdx', '.rst', '.csv', '.tsv', '.json', '.jsonl',
  '.xml', '.html', '.htm', '.css', '.js', '.jsx', '.ts', '.tsx',
  '.py', '.java', '.c', '.cpp', '.h', '.sql', '.yaml', '.yml', '.toml', '.log',
]);
const BINARY_DOCUMENT_EXTENSIONS = new Set(['.pdf', '.docx']);
const SUPPORTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const OPENABLE_EXTENSIONS = new Set([
  '.pdf', '.md', '.mdx', '.txt', '.rst', '.docx', '.html', '.htm',
  '.rtf', '.csv', '.tsv', '.json', '.py', '.js', '.ts', '.tsx',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp',
]);

const clampSplit = (value: number) => Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, value));

const emptyPane = (id: StudyPaneState['id']): StudyPaneState => ({
  id,
  mode: 'study',
  folderPath: '',
  folderOpened: false,
  resources: [],
  recentResources: [],
  activePath: '',
  studyReferencePath: '',
  activeThreadId: '',
  messages: [],
  libraryOpen: false,
  libraryWidth: 200,
});

function resourceFromPath(path: string): StudyResource {
  const name = path.split(/[\\/]/).pop() || path;
  const ext = (name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
  return { name, path, ext, size_bytes: 0 };
}

function parentDirectory(path: string): string | undefined {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (separator < 0) return undefined;
  if (separator === 0) return path.slice(0, 1);
  if (separator === 2 && /^[A-Za-z]:[\\/]/.test(path)) return path.slice(0, 3);
  return path.slice(0, separator);
}

function isWithinFolder(path: string, folderPath: string): boolean {
  const folder = folderPath.replace(/[\\/]+$/, '');
  const candidate = path.replace(/[\\/]+$/, '');
  const normalizedFolder = folder.toLowerCase();
  const normalizedCandidate = candidate.toLowerCase();
  return normalizedCandidate.startsWith(`${normalizedFolder}\\`)
    || normalizedCandidate.startsWith(`${normalizedFolder}/`);
}

function readStoredPanes(): { panes: StudyPaneState[]; split: boolean; splitRatio: number } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { panes: [emptyPane('left'), emptyPane('right')], split: false, splitRatio: 0.5 };
    const saved = JSON.parse(raw);
    const panes: StudyPaneState[] = (Array.isArray(saved.panes) ? saved.panes : [])
      .filter((pane: Partial<StudyPaneState>) => pane?.id === 'left' || pane?.id === 'right')
      .map((pane: Partial<StudyPaneState>) => {
        const activePath = typeof pane.activePath === 'string' ? pane.activePath : '';
        const folderOpened = pane.folderOpened === true && typeof pane.folderPath === 'string';
        const recentResources = Array.isArray(pane.recentResources)
          ? pane.recentResources.filter((resource: StudyResource) =>
              resource && typeof resource.path === 'string' && typeof resource.name === 'string',
            ).slice(0, 12)
          : [];
        return {
          ...emptyPane(pane.id as StudyPaneState['id']),
          mode: pane.mode === 'chat' ? 'chat' as const : 'study' as const,
          folderOpened,
          folderPath: folderOpened ? pane.folderPath || '' : '',
          resources: folderOpened
            ? []
            : [...(activePath ? [resourceFromPath(activePath)] : []),
              ...recentResources.filter((resource) => resource.path !== activePath)].slice(0, 12),
          recentResources,
          activePath,
          studyReferencePath: typeof pane.studyReferencePath === 'string' ? pane.studyReferencePath : '',
          activeThreadId: typeof pane.activeThreadId === 'string' ? pane.activeThreadId : '',
          libraryOpen: typeof pane.libraryOpen === 'boolean' ? pane.libraryOpen : Boolean(activePath),
          libraryWidth: typeof pane.libraryWidth === 'number'
            ? Math.max(140, Math.min(420, pane.libraryWidth))
            : 200,
          messages: Array.isArray(pane.messages)
            ? pane.messages.filter((message: StudyMessage) =>
                (message.role === 'user' || message.role === 'assistant') &&
                typeof message.content === 'string',
              ).map((message: StudyMessage, index: number) => ({
                ...message,
                id: typeof message.id === 'string' ? message.id : `legacy-study-${pane.id}-${index}`,
                timestamp: typeof message.timestamp === 'string' ? message.timestamp : new Date().toISOString(),
                attachments: Array.isArray(message.attachments)
                  ? message.attachments.filter((attachment) =>
                      attachment && typeof attachment.id === 'string'
                      && typeof attachment.name === 'string'
                      && typeof attachment.type === 'string'
                      && typeof attachment.size === 'string',
                    ).map(({ id, name, type, size }) => ({ id, name, type, size }))
                  : [],
              }))
            : [],
        };
      });
    return {
      panes: [
        panes.find((pane: StudyPaneState) => pane.id === 'left') || emptyPane('left'),
        panes.find((pane: StudyPaneState) => pane.id === 'right') || emptyPane('right'),
      ],
      split: Boolean(saved.split),
      splitRatio: typeof saved.splitRatio === 'number' ? clampSplit(saved.splitRatio) : 0.5,
    };
  } catch {
    return { panes: [emptyPane('left'), emptyPane('right')], split: false, splitRatio: 0.5 };
  }
}

function studyMessagesFromThread(messages: AssistantMessage[]): StudyMessage[] {
  return messages
    .filter((message) =>
      (message.role === 'user' || message.role === 'assistant' || message.role === 'system')
      && typeof message.content === 'string',
    )
    .map((message) => ({
      id: message.id,
      role: message.role === 'user' ? 'user' : message.role === 'system' ? 'system' : 'assistant',
      content: message.content,
      timestamp: message.timestamp,
      attachments: Array.isArray(message.attachments)
        ? message.attachments.map(({ id, name, type, size }) => ({ id, name, type, size }))
        : [],
    }));
}

function assistantMessagesFromStudy(messages: StudyMessage[]): AssistantMessage[] {
  return messages.map((message) => ({
    id: message.id,
    role: message.role,
    content: message.content,
    timestamp: message.timestamp,
    attachments: (message.attachments || []).map(({ id, name, type, size }) => ({ id, name, type, size })),
  }));
}

function studyHistory(messages: StudyMessage[]): { role: string; content: string }[] {
  const recent = messages.slice(-RECENT_MESSAGE_COUNT);
  const summary = messages.find((message) => message.content.startsWith(SUMMARY_PREFIX));
  const history = summary && !recent.some((message) => message.id === summary.id)
    ? [summary, ...recent]
    : recent;
  return history.map((message) => ({
    role: message.role === 'user' ? 'user' : 'assistant',
    content: message.content,
  }));
}

function studyConversationTitle(messages: StudyMessage[]): string {
  const firstUserMessage = messages.find((message) => message.role === 'user')?.content;
  const title = firstUserMessage?.replace(/\s+/g, ' ').trim();
  if (!title) return 'New Study Conversation';
  return title.length > 64 ? `${title.slice(0, 61)}...` : title;
}

function getStudyResources(files: WorkspaceFile[]): StudyResource[] {
  return files
    .filter((file) => !file.is_directory && OPENABLE_EXTENSIONS.has((file.name.match(/\.[^.]+$/)?.[0] || '').toLowerCase()))
    .map((file) => ({
      name: file.name,
      path: file.absolute_path || file.path,
      ext: (file.name.match(/\.[^.]+$/)?.[0] || '').toLowerCase(),
      size_bytes: file.size_bytes || 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function fileText(data: StudyFileData | null): string {
  if (!data) return '';
  if (typeof data.text === 'string') return data.text;
  if (Array.isArray(data.paragraphs)) return data.paragraphs.join('\n\n');
  if (Array.isArray(data.sheets)) {
    return data.sheets.map((sheet) => `${sheet.name}\n${sheet.rows.map((row) => row.join('\t')).join('\n')}`).join('\n\n');
  }
  return '';
}

function readBrowserFile(file: File, asDataUrl: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error(`Could not read ${file.name}.`));
    };
    reader.onerror = () => reject(reader.error || new Error(`Could not read ${file.name}.`));
    if (asDataUrl) reader.readAsDataURL(file);
    else reader.readAsText(file);
  });
}

function renderStudyAnswer(content: string): string {
  return renderMarkdown(content);
}

// Scoped under .study. Every theme token has a fallback so a missing variable
// can never leave text invisible.
const css = `
.study{--st-text:var(--text,#fff);--st-text-2:var(--text-2,rgba(255,255,255,.64));--st-text-3:var(--text-3,rgba(255,255,255,.4));--st-line:var(--line,rgba(255,255,255,.1));--st-line-strong:var(--line-strong,rgba(255,255,255,.22));--st-bg:var(--bg,#000);--st-s1:var(--surface-1,rgba(255,255,255,.04));--st-s2:var(--surface-2,rgba(255,255,255,.07));--st-s3:var(--surface-3,rgba(255,255,255,.11));
position:relative;display:flex;width:100%;height:100%;min-width:0;flex-direction:column;overflow:hidden;background:var(--st-bg);color:var(--st-text);font-family:var(--font-sans,'Hanken Grotesk Variable','Hanken Grotesk','Segoe UI',system-ui,sans-serif)}

/* ---- panes and the draggable divider ---- */
.study-panes{display:grid;grid-template-columns:minmax(0,1fr);min-height:0;flex:1}
.study-panes.split{grid-template-columns:minmax(260px,var(--split-left,1fr)) 8px minmax(260px,var(--split-right,1fr))}
.study-panes.dragging{cursor:col-resize;user-select:none}
.study-panes.dragging iframe,.study-pane.resizing iframe{pointer-events:none}
.study-pane{display:flex;min-width:0;min-height:0;flex-direction:column;overflow:hidden}
.study-divider{position:relative;cursor:col-resize;touch-action:none;outline:0}
.study-divider::before{position:absolute;top:0;bottom:0;left:3.5px;width:1px;background:var(--st-line);content:'';transition:background .12s,left .12s,width .12s}
.study-divider:hover::before,.study-divider:focus-visible::before,.study-panes.dragging .study-divider::before{left:3px;width:2px;background:var(--st-text-2)}

/* ---- pane header: one slim row ---- */
.study-pane-head{display:flex;flex-shrink:0;align-items:center;gap:6px;height:40px;padding:0 8px 0 10px;border-bottom:1px solid var(--st-line)}
.study-toggle{display:flex;flex-shrink:0;gap:1px;padding:2px;border-radius:6px;background:var(--st-s1)}
.study-toggle button{padding:4px 11px;border:0;border-radius:4px;background:transparent;color:var(--st-text-2);font-family:inherit;font-size:12px;font-weight:500;line-height:1.4;cursor:pointer;transition:background .12s,color .12s}
.study-toggle button:hover{color:var(--st-text)}
.study-toggle button[aria-pressed=true]{background:var(--st-s3);color:var(--st-text)}
.study-name{flex:1;min-width:0;overflow:hidden;padding:0 6px;color:var(--st-text-2);font-size:12.5px;text-overflow:ellipsis;white-space:nowrap}
.study-name.none{color:var(--st-text-3)}
.study-actions{display:flex;flex-shrink:0;align-items:center;gap:2px}
.study-icon{display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:6px;background:transparent;color:var(--st-text-2);cursor:pointer;transition:background .12s,color .12s}
.study-icon:hover{background:var(--st-s2);color:var(--st-text)}
.study-icon.on{background:var(--st-s3);color:var(--st-text)}
.study-sep{width:1px;height:16px;margin:0 4px;background:var(--st-line)}

/* ---- reading area ---- */
.study-content{display:flex;min-height:0;flex:1;overflow:hidden}
.study-content.hidden,.study-chat.hidden{display:none}
.study-library{display:flex;width:var(--study-library-width,200px);max-width:45%;flex-shrink:0;flex-direction:column;overflow:auto;padding:6px 0}
.study-library-title{padding:6px 12px;color:var(--st-text-3);font-size:11.5px}
.study-resource{position:relative;display:flex;align-items:center;gap:8px;min-width:0;padding:6px 12px;border:0;background:transparent;color:var(--st-text-2);font-family:inherit;font-size:12.5px;line-height:1.35;text-align:left;cursor:pointer}
.study-resource span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.study-resource:hover{background:var(--st-s1);color:var(--st-text)}
.study-resource[aria-current=true]{background:var(--st-s2);color:var(--st-text)}
.study-resource[aria-current=true]::before{position:absolute;top:4px;bottom:4px;left:0;width:2px;background:var(--st-text);content:''}
.study-library-resizer{position:relative;width:7px;flex-shrink:0;cursor:col-resize;touch-action:none;outline:0}
.study-library-resizer::after{position:absolute;top:0;bottom:0;left:3px;width:1px;background:var(--st-line);content:'';transition:background .12s,width .12s,left .12s}
.study-library-resizer:hover::after,.study-library-resizer:focus-visible::after{left:2.5px;width:2px;background:var(--st-text-2)}

.study-reader{position:relative;display:flex;min-width:0;min-height:0;flex:1;flex-direction:column;overflow:auto;padding:20px clamp(16px,4vw,48px)}
.study-reader.pdf{padding:0;overflow:hidden}
.study-reader-status{display:grid;min-height:0;flex:1;place-items:center;padding:24px;color:var(--st-text-2);font-size:13px;text-align:center}
.study-reader .markdown-content{width:100%;max-width:76ch;margin:0 auto}
.study-reader .markdown-content pre{max-width:100%}
.study-reader-content{max-width:76ch;margin:0 auto;color:var(--st-text);font-size:14px;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere}
.study-reader-content img{max-width:100%;max-height:100%;object-fit:contain}
.study.immersive .study-reader:not(.pdf){padding:clamp(20px,3vw,44px) clamp(20px,6vw,72px)}
.study.immersive .study-reader-content{font-size:15.5px;line-height:1.85}

.study-empty{display:flex;min-height:0;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:28px;color:var(--st-text-2);text-align:center}
.study-empty h2{margin:0;color:var(--st-text);font:700 22px/1.2 var(--font-display,'Bricolage Grotesque Variable','Segoe UI',sans-serif);letter-spacing:-.02em}
.study-empty p{max-width:44ch;margin:0;font-size:13px;line-height:1.6}
.study-empty-actions{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:10px}
.study-button{display:inline-flex;align-items:center;justify-content:center;height:34px;padding:0 14px;border:1px solid var(--st-line-strong);border-radius:6px;background:transparent;color:var(--st-text);font-family:inherit;font-size:13px;font-weight:500;cursor:pointer;transition:background .12s}
.study-button:hover{background:var(--st-s2)}
.study-button.primary{border-color:transparent;background:var(--st-text);color:var(--st-bg);font-weight:600}
.study-button.primary:hover{background:var(--st-text);opacity:.9}

/* ---- ask mode ---- */
.study-chat{display:flex;min-width:0;min-height:0;flex:1;flex-direction:column}
.study-chat-toolbar{display:flex;align-items:center;gap:6px;padding:8px 12px;border-bottom:1px solid var(--st-line)}
.study-chat-toolbar select{min-width:0;flex:1;padding:5px 8px;border:1px solid var(--st-line);border-radius:5px;background:var(--st-bg);color:var(--st-text);font-family:inherit;font-size:12px}
.study-chat-toolbar select option{background:var(--st-bg);color:var(--st-text)}
.study-chat-tool{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:30px;padding:0 9px;border:1px solid var(--st-line);border-radius:5px;background:transparent;color:var(--st-text-2);font:inherit;font-size:11.5px;white-space:nowrap;cursor:pointer}
.study-chat-tool:hover{background:var(--st-s2);color:var(--st-text)}
.study-chat-tool:disabled{opacity:.4;cursor:not-allowed}
.study-chat-tool.danger:hover{color:#ff5a98}
.study-source{display:flex;align-items:center;gap:10px;padding:8px 14px;border-bottom:1px solid var(--st-line);color:var(--st-text-3);font-size:12px}
.study-source select{min-width:0;flex:1;padding:4px 2px;border:0;border-bottom:1px solid var(--st-line-strong);background:transparent;color:var(--st-text);font-family:inherit;font-size:12.5px;cursor:pointer}
.study-source select option{background:var(--st-bg);color:var(--st-text)}
.study-messages{display:flex;min-height:0;flex:1;flex-direction:column;gap:18px;overflow:auto;padding:18px 16px}
.study-hint{margin:auto 0;color:var(--st-text-3);font-size:13px;line-height:1.6}
.study-hint strong{display:block;margin-bottom:4px;color:var(--st-text);font:700 20px/1.2 var(--font-display,'Bricolage Grotesque Variable','Segoe UI',sans-serif);letter-spacing:-.02em}
.study-message{max-width:92%;font-size:13.5px;line-height:1.65;overflow-wrap:anywhere}
.study-message.user{align-self:flex-end;padding:8px 12px;border-radius:6px;background:var(--st-s2)}
.study-message.assistant{align-self:flex-start;white-space:normal}
.study-message.assistant a{color:var(--st-text);text-decoration:underline;text-underline-offset:2px}
.study .katex-display{display:block;max-width:100%;margin:.65em 0;overflow-x:auto;overflow-y:hidden;text-align:center}
.study .katex math{font-size:1.04em}
.study-working{display:flex;align-items:center;gap:8px;color:var(--st-text-2)}
.study-dot{width:6px;height:6px;border-radius:50%;background:#ff5a1f;animation:study-pulse 1.6s ease-in-out infinite}
@keyframes study-pulse{0%,100%{opacity:1}50%{opacity:.35}}
.study-composer{display:flex;align-items:flex-end;gap:8px;margin:0 12px 12px;padding:6px;border:1px solid var(--st-line-strong);border-radius:6px;transition:border-color .12s}
.study-composer:focus-within{border-color:var(--st-text-2)}
.study-composer textarea{min-height:36px;max-height:140px;min-width:0;flex:1;padding:6px 6px;resize:none;border:0;outline:0;background:transparent;color:var(--st-text);font-family:inherit;font-size:13.5px;line-height:1.5}
.study-composer textarea::placeholder{color:var(--st-text-3)}
.study-attachment-list{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 8px}
.study-attachment{display:flex;max-width:100%;align-items:center;gap:6px;padding:5px 8px;border:1px solid var(--st-line);border-radius:5px;color:var(--st-text-2);font-size:11px}
.study-attachment-name{max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.study-attachment-status{max-width:220px;overflow:hidden;color:var(--st-text-3);text-overflow:ellipsis;white-space:nowrap}
.study-attachment-error{display:flex;align-items:center;gap:4px;color:#ff8f86}
.study-attachment-error button{border:0;background:transparent;color:inherit;text-decoration:underline;cursor:pointer}
.study-attachment-remove{display:grid;width:20px;height:20px;place-items:center;border:0;border-radius:4px;background:transparent;color:var(--st-text-3);cursor:pointer}
.study-attachment-remove:hover{background:var(--st-s2);color:var(--st-text)}
.study-composer-action{display:grid;place-items:center;flex-shrink:0;width:34px;height:34px;border:0;border-radius:6px;background:transparent;color:var(--st-text-2);cursor:pointer}
.study-composer-action:hover{background:var(--st-s2);color:var(--st-text)}
.study-composer-action:disabled{opacity:.45;cursor:not-allowed}
.study-message-attachments{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px;color:var(--st-text-3);font-size:11px}
.study-research{display:flex;align-items:center;gap:6px;min-height:28px;padding:0 8px;border:1px solid var(--st-line);border-radius:5px;background:transparent;color:var(--st-text-2);font:inherit;font-size:11px;cursor:pointer}
.study-research[aria-pressed=true]{border-color:var(--st-line-strong);background:var(--st-s1);color:var(--st-text)}
.study-send{display:grid;place-items:center;flex-shrink:0;width:34px;height:34px;border:0;border-radius:6px;background:var(--st-text);color:var(--st-bg);cursor:pointer;transition:opacity .12s}
.study-send:hover{opacity:.9}
.study-send:disabled{background:var(--st-s3);color:var(--st-text-3);cursor:not-allowed;opacity:1}
.study-error{padding:0 16px 10px;color:#ff5a98;font-size:12px}
.study-toast{position:absolute;right:12px;bottom:12px;z-index:5;max-width:360px;padding:9px 12px;border:1px solid var(--st-line-strong);border-radius:6px;background:var(--st-bg);color:#ff5a98;font-size:12.5px}

@media(max-width:900px){
  .study-panes.split{grid-template-columns:minmax(0,1fr);grid-auto-rows:minmax(0,1fr)}
  .study-divider{display:none}
  .study-pane+.study-divider+.study-pane{border-top:1px solid var(--st-line)}
  .study-library{width:min(var(--study-library-width,180px),35vw)}
}
@media(prefers-reduced-motion:reduce){.study-dot{animation:none}}
`;

const ColumnsIcon: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true">
    <rect x="3" y="4" width="14" height="12" />
    <path d="M10 4v12" />
  </svg>
);

const StudyPane: React.FC<{
  pane: StudyPaneState;
  activeModel: string;
  apiKey: string;
  projectId: string | null;
  threads: AssistantThread[];
  threadsLoaded: boolean;
  onCreateConversation: (title: string, projectId: string | null) => Promise<AssistantThread>;
  onUpdateConversation: (thread: AssistantThread) => Promise<AssistantThread>;
  onDeleteConversation: (thread: AssistantThread) => Promise<void>;
  referenceResources: StudyResource[];
  inheritedResource: StudyResource | null;
  trailing?: React.ReactNode;
  onChange: (id: StudyPaneState['id'], patch: Partial<StudyPaneState>) => void;
}> = ({
  pane,
  activeModel,
  apiKey,
  projectId,
  threads,
  threadsLoaded,
  onCreateConversation,
  onUpdateConversation,
  onDeleteConversation,
  referenceResources,
  inheritedResource,
  trailing,
  onChange,
}) => {
  const [fileData, setFileData] = useState<StudyFileData | null>(null);
  const [loadedPath, setLoadedPath] = useState('');
  const [referenceData, setReferenceData] = useState<StudyFileData | null>(null);
  const [referenceLoadedPath, setReferenceLoadedPath] = useState('');
  const [isReferenceLoading, setIsReferenceLoading] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<AttachedItem[]>([]);
  const attachmentsRef = useRef<AttachedItem[]>([]);
  attachmentsRef.current = attachments;
  const preparationPromisesRef = useRef(new Map<string, Promise<void>>());
  const retryPreparationRef = useRef(new Map<string, () => void>());
  const sendPreparationLockRef = useRef(false);
  const isUltra = usePerformanceMode() === 'ultra';
  useEffect(() => {
    if (isUltra) {
      api.assistant.preconnectProvider(activeModel).catch((error: unknown) => {
        console.warn('Provider preconnect was unavailable:', error);
      });
    }
  }, [activeModel, isUltra]);
  const updateAttachments = (update: AttachedItem[] | ((current: AttachedItem[]) => AttachedItem[])) => {
    const next = typeof update === 'function' ? update(attachmentsRef.current) : update;
    const retained = new Set(next.map((item) => item.id));
    for (const id of preparationPromisesRef.current.keys()) {
      if (!retained.has(id)) preparationPromisesRef.current.delete(id);
    }
    for (const id of retryPreparationRef.current.keys()) {
      if (!retained.has(id)) retryPreparationRef.current.delete(id);
    }
    attachmentsRef.current = next;
    setAttachments(next);
  };
  const updateAttachment = (id: string, patch: Partial<AttachedItem>) => {
    updateAttachments((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  };
  const [isSending, setIsSending] = useState(false);
  const [sendStatus, setSendStatus] = useState('Working');
  const [streamPreview, setStreamPreview] = useState('');
  const streamTextRef = useRef('');
  const streamTimerRef = useRef<number | null>(null);
  const streamActiveRef = useRef(false);
  const [sendError, setSendError] = useState('');
  const [showScreenshotModal, setShowScreenshotModal] = useState(false);
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);
  const [isReadingAttachment, setIsReadingAttachment] = useState(false);
  const [webResearchEnabled, setWebResearchEnabled] = useState(true);
  const [isResizingLibrary, setIsResizingLibrary] = useState(false);
  const resizeStartRef = useRef<{ x: number; width: number } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selected = pane.resources.find((resource) => resource.path === pane.activePath) || null;
  const activeThread = threads.find((thread) => thread.id === pane.activeThreadId) || null;
  const conversationList = threads;
  const displayedResources = pane.folderOpened ? pane.resources : pane.recentResources;
  const { focusSession, setStudyMaterial } = useStudyTools();
  const studySource = pane.studyReferencePath === '__none__'
    ? null
    : referenceResources.find((resource) => resource.path === pane.studyReferencePath)
      || selected
      || inheritedResource;
  const studySourceText = studySource?.path === pane.activePath && loadedPath === pane.activePath
    ? fileText(fileData)
    : studySource?.path === referenceLoadedPath
      ? fileText(referenceData)
      : '';

  useEffect(() => {
    if (studySource && studySourceText) {
      setStudyMaterial({
        name: studySource.name,
        path: studySource.path,
        content: studySourceText,
      });
    }
  }, [studySource?.path, studySource?.name, studySourceText, setStudyMaterial]);

  useEffect(() => {
    if (!pane.activePath) {
      setFileData(null);
      setLoadedPath('');
      setLoadError('');
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setLoadedPath('');
    setFileData(null);
    setLoadError('');
    api.files.readFileBase64(pane.activePath)
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setFileData(null);
          setLoadError(result.error || 'Could not open this study resource.');
          return;
        }
        setFileData(result);
        setLoadedPath(pane.activePath);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Could not open this study resource.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pane.activePath]);

  useEffect(() => {
    if (!studySource || studySource.path === pane.activePath) {
      setReferenceData(null);
      setReferenceLoadedPath('');
      setIsReferenceLoading(false);
      return;
    }
    let cancelled = false;
    setReferenceData(null);
    setReferenceLoadedPath('');
    setIsReferenceLoading(true);
    api.files.readFileBase64(studySource.path)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setReferenceData(result);
          setReferenceLoadedPath(studySource.path);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) console.error('Could not load the active study reference:', error);
      })
      .finally(() => {
        if (!cancelled) setIsReferenceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [studySource?.path, pane.activePath]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'end' });
  }, [pane.messages, isSending]);

  useEffect(() => {
    if (!isUltra || !pane.activeThreadId) return;
    const streamThreadId = pane.activeThreadId;
    const handleStream = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: string; type?: string; text?: string }>).detail;
      if (detail?.threadId !== streamThreadId || !streamActiveRef.current) return;
      if (detail.type === 'reset') {
        streamTextRef.current = '';
        setStreamPreview('');
        if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current);
        streamTimerRef.current = null;
        return;
      }
      if (detail.type === 'stage') {
        setSendStatus(detail.text || 'Working');
        return;
      }
      if (detail.type !== 'chunk' || !detail.text) return;
      streamTextRef.current += detail.text;
      if (streamTimerRef.current === null) {
        streamTimerRef.current = window.setTimeout(() => {
          setStreamPreview(streamTextRef.current);
          streamTimerRef.current = null;
        }, 90);
      }
    };
    window.addEventListener('zeno:chat-stream', handleStream);
    return () => {
      window.removeEventListener('zeno:chat-stream', handleStream);
      if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    };
  }, [pane.activeThreadId, isUltra]);

  const setMode = (mode: StudyPaneState['mode']) => onChange(pane.id, { mode });

  const selectConversation = (threadId: string) => {
    const thread = threads.find((item) => item.id === threadId);
    onChange(pane.id, {
      activeThreadId: thread?.id || '',
      messages: thread ? studyMessagesFromThread(thread.messages || []) : [],
    });
    setSendError('');
  };

  const createConversation = async () => {
    try {
      const thread = await onCreateConversation('New Study Conversation', projectId);
      onChange(pane.id, { activeThreadId: thread.id, messages: [] });
      setSendError('');
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Could not create a saved study conversation.');
    }
  };

  const deleteConversation = async () => {
    if (!activeThread || isSending || !window.confirm(`Delete “${activeThread.title}”? This cannot be undone.`)) return;
    try {
      await onDeleteConversation(activeThread);
      onChange(pane.id, { activeThreadId: '', messages: [] });
      setSendError('');
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Could not delete the conversation.');
    }
  };

  const openFolder = async () => {
    try {
      const result = await api.ide.pickFolder(pane.folderPath || undefined);
      if (result.cancelled) return;
      if (!result.ok || !result.path) {
        setLoadError(result.error || 'Could not open the folder picker.');
        return;
      }
      const resources = getStudyResources(await api.files.listFiles(result.path));
      onChange(pane.id, {
        folderPath: result.path,
        folderOpened: true,
        resources,
        activePath: resources.some((resource) => resource.path === pane.activePath)
          ? pane.activePath
          : resources[0]?.path || '',
        libraryOpen: true,
      });
      setLoadError(resources.length ? '' : 'No supported study files were found in this folder.');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not read the selected folder.');
    }
  };

  const openFile = async () => {
    try {
      const result = await api.ide.pickFile(pane.folderPath || parentDirectory(pane.activePath));
      if (result.cancelled) return;
      if (!result.ok || !result.path) {
        setLoadError(result.error || 'Could not open the file picker.');
        return;
      }
      const fallback: StudyResource = {
        name: result.path.split(/[\\/]/).pop() || 'Study file',
        path: result.path,
        ext: (result.path.match(/\.[^.]+$/)?.[0] || '').toLowerCase(),
        size_bytes: 0,
      };
      const recentResources = [
        fallback,
        ...pane.recentResources.filter((resource) => resource.path !== result.path),
      ].slice(0, 12);
      const staysInFolder = pane.folderOpened && isWithinFolder(result.path, pane.folderPath);
      const folderResources = staysInFolder && !pane.resources.some((resource) => resource.path === result.path)
        ? [fallback, ...pane.resources]
        : pane.resources;
      onChange(pane.id, {
        folderPath: staysInFolder ? pane.folderPath : '',
        folderOpened: staysInFolder,
        resources: staysInFolder ? folderResources : recentResources,
        recentResources,
        activePath: result.path,
        libraryOpen: true,
      });
      setLoadError('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not open the selected file.');
    }
  };

  const prepareStudyFile = async (file: File, id: string, seed: AttachedItem) => {
    try {
      if (file.size > MAX_STUDY_ATTACHMENT_BYTES) {
        throw new Error(`${file.name} is larger than the 15 MB attachment limit.`);
      }
      const ext = (file.name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
      const isImage = SUPPORTED_IMAGE_TYPES.has(file.type.toLowerCase());
      const isBinaryDocument = BINARY_DOCUMENT_EXTENSIONS.has(ext);
      const isText = file.type.startsWith('text/') || TEXT_ATTACHMENT_EXTENSIONS.has(ext);
      if (!isImage && !isBinaryDocument && !isText) {
        throw new Error(`${file.name} is not a supported attachment. Attach an image, PDF, DOCX, or text-based file.`);
      }
      const content = await readBrowserFile(file, isImage || isBinaryDocument);
      const item: AttachedItem = {
        ...seed,
        type: file.type || (ext === '.pdf'
          ? 'application/pdf'
          : ext === '.docx'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : 'text/plain'),
        ...(isImage || isBinaryDocument ? { base64: content } : { content }),
        status: 'preparing',
      };
      updateAttachment(id, item);
      const preparation = !isImage ? await api.attachments.prepare(item) : null;
      updateAttachment(id, {
        status: 'ready',
        statusError: undefined,
        preparationMs: preparation?.preparation_ms,
      });
      retryPreparationRef.current.delete(id);
    } catch (error) {
      const message = error instanceof Error ? error.message : `Could not prepare ${file.name}.`;
      updateAttachment(id, { status: 'error', statusError: message });
      console.error(`Could not prepare Study attachment ${file.name}:`, error);
    }
  };

  const attachUltraFiles = (files: File[]) => {
    if (!isUltra || files.length === 0) return;
    setSendError('');
    const newAttachments = files.map((file, index): AttachedItem => ({
      id: `study-att-${Date.now()}-${index}`,
      name: file.name,
      type: file.type || 'text/plain',
      size: `${Math.max(1, Math.round(file.size / 1024))} KB`,
      status: 'preparing',
    }));
    updateAttachments((current) => [...current, ...newAttachments]);
    setIsReadingAttachment(false);
    files.forEach((file, index) => {
      const id = newAttachments[index].id;
      const preparation = prepareStudyFile(file, id, newAttachments[index]);
      preparationPromisesRef.current.set(id, preparation);
      retryPreparationRef.current.set(id, () => {
        updateAttachment(id, { status: 'preparing', statusError: undefined });
        const retry = prepareStudyFile(file, id, newAttachments[index]);
        preparationPromisesRef.current.set(id, retry);
      });
    });
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    if (isUltra) {
      attachUltraFiles(files);
      return;
    }

    setIsReadingAttachment(true);
    setSendError('');
    try {
      const newAttachments: AttachedItem[] = [];
      for (const file of files) {
        if (file.size > MAX_STUDY_ATTACHMENT_BYTES) {
          throw new Error(`${file.name} is larger than the 15 MB attachment limit.`);
        }
        const ext = (file.name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
        const isImage = SUPPORTED_IMAGE_TYPES.has(file.type.toLowerCase());
        const isBinaryDocument = BINARY_DOCUMENT_EXTENSIONS.has(ext);
        const isText = file.type.startsWith('text/') || TEXT_ATTACHMENT_EXTENSIONS.has(ext);
        if (!isImage && !isBinaryDocument && !isText) {
          throw new Error(`${file.name} is not a supported attachment. Attach an image, PDF, DOCX, or text-based file.`);
        }
        newAttachments.push({
          id: `study-att-${Date.now()}-${newAttachments.length}`,
          name: file.name,
          type: file.type || (ext === '.pdf'
            ? 'application/pdf'
            : ext === '.docx'
              ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              : 'text/plain'),
          size: `${Math.max(1, Math.round(file.size / 1024))} KB`,
          ...(isImage || isBinaryDocument
            ? { base64: await readBrowserFile(file, true) }
            : { content: await readBrowserFile(file, false) }),
        });
      }
      updateAttachments((current) => [...current, ...newAttachments]);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Could not attach the selected file.');
    } finally {
      setIsReadingAttachment(false);
    }
  };

  const preparePickedFolder = async (path: string, id: string) => {
    try {
      const manifest = await api.attachments.prepareFolder(path);
      const notes = [
        ...(manifest.skipped?.length ? [`Skipped: ${manifest.skipped.join(', ')}`] : []),
        manifest.cap_message,
      ].filter(Boolean);
      updateAttachment(id, {
        type: 'application/x-zeno-folder',
        size: `${manifest.file_count || 0} files`,
        status: 'ready',
        statusError: undefined,
        preparationNote: notes.join(' '),
        folder_session_id: manifest.session_id,
        folder_path: path,
        preparationMs: manifest.preparation_ms,
      });
      retryPreparationRef.current.delete(id);
    } catch (error) {
      updateAttachment(id, {
        status: 'error',
        statusError: error instanceof Error ? error.message : 'Could not prepare the selected folder.',
      });
      console.error('Could not prepare the selected Study folder:', error);
    }
  };

  const handleAttachFolder = async () => {
    try {
      const selectedFolder = await api.ide.pickFolder();
      if (selectedFolder.cancelled) return;
      if (!selectedFolder.ok || !selectedFolder.path) {
        throw new Error(selectedFolder.error || 'Could not select a folder.');
      }
      const folderPath = selectedFolder.path;
      const name = folderPath.split(/[\\/]/).filter(Boolean).pop() || folderPath;
      const id = `study-folder-${Date.now()}`;
      updateAttachments((current) => [...current, {
        id,
        name,
        type: 'application/x-zeno-folder',
        size: 'Preparing',
        status: 'preparing',
        folder_path: folderPath,
      }]);
      const preparation = preparePickedFolder(folderPath, id);
      preparationPromisesRef.current.set(id, preparation);
      retryPreparationRef.current.set(id, () => {
        updateAttachment(id, { status: 'preparing', statusError: undefined });
        const retry = preparePickedFolder(folderPath, id);
        preparationPromisesRef.current.set(id, retry);
      });
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Could not attach the selected folder.');
    }
  };

  const handleSelectScreenshot = async (target: ScreenTarget) => {
    setIsCapturingScreen(true);
    setSendError('');
    try {
      const screenshot = await api.screen.capture(target.id, target.name);
      if (!screenshot?.base64 || screenshot.status === 'failed') {
        throw new Error(`Could not capture ${target.name}. Check that it is still open and try again.`);
      }
      updateAttachments((current) => [...current, {
        id: `study-shot-${Date.now()}`,
        name: `${target.name}.png`,
        type: 'image/png',
        size: screenshot.size || 'Screenshot',
        base64: screenshot.base64,
        ...(isUltra ? { status: 'ready' as const } : {}),
      }]);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Could not capture the selected screenshot.');
      throw error;
    } finally {
      setIsCapturingScreen(false);
    }
  };

  const sendMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    const message = draft.trim();
    if (!threadsLoaded || (!message && !attachments.length) || folderAttachmentError || isSending || sendPreparationLockRef.current
      || (isReadingAttachment && !isUltra) || isCapturingScreen
      || (attachments.length === 0 && studySource && (isReferenceLoading || !studySourceText))) return;
    const waitForPreparation = isUltra && attachments.some((attachment) => attachment.status === 'preparing');
    if (waitForPreparation) {
      sendPreparationLockRef.current = true;
      setIsSending(true);
    }
    if (waitForPreparation) {
      await Promise.all(
        attachments
          .filter((attachment) => attachment.status === 'preparing')
          .map((attachment) => preparationPromisesRef.current.get(attachment.id))
          .filter((promise): promise is Promise<void> => Boolean(promise))
      );
    }
    const outgoingAttachments = [...attachmentsRef.current];
    if (!message && !outgoingAttachments.length) {
      if (waitForPreparation) {
        setIsSending(false);
        sendPreparationLockRef.current = false;
      }
      return;
    }
    const userMessage: StudyMessage = {
      id: `study-message-${Date.now()}`,
      role: 'user',
      content: message || 'Please review the attached material.',
      timestamp: new Date().toISOString(),
      attachments: outgoingAttachments,
    };
    setIsSending(true);
    setSendError('');
    let receivedReply = false;
    try {
      let thread = activeThread;
      if (!thread) thread = await onCreateConversation(studyConversationTitle([userMessage]), projectId);

      const nextMessages = [...pane.messages, userMessage];
      onChange(pane.id, { activeThreadId: thread.id, messages: nextMessages });
      setDraft('');
      thread = await onUpdateConversation({
        ...thread,
        source: 'study',
        title: thread.messages.length === 0 ? studyConversationTitle(nextMessages) : thread.title,
        messages: assistantMessagesFromStudy(nextMessages),
      });

      const reference = studySource
        ? {
            name: studySource.name,
            path: studySource.path,
            content: studySourceText,
          }
        : undefined;
      streamActiveRef.current = true;
      streamTextRef.current = '';
      setSendStatus('Working');
      setStreamPreview('');
      const response = await api.assistant.sendMessage({
        message: userMessage.content,
      history: studyHistory(pane.messages),
        model: activeModel,
        thinkingLevel: 'Medium',
        customApiKey: apiKey,
        mode: 'chat',
        toolsEnabled: true,
        pinnedTools: webResearchEnabled ? ['web_search'] : [],
        attachments: outgoingAttachments,
        threadId: thread.id,
        projectId: thread.project_id || projectId || undefined,
        studyContext: reference,
      });
      receivedReply = true;
      streamActiveRef.current = false;
      streamTextRef.current = '';
      setStreamPreview('');
      if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
      updateAttachments([]);
      const assistantMessage: StudyMessage = {
        id: `study-message-${Date.now()}`,
        role: 'assistant',
        content: response.reply,
        timestamp: new Date().toISOString(),
      };
      const fullMessages = [...nextMessages, assistantMessage];
      onChange(pane.id, {
        messages: fullMessages,
      });
      thread = await onUpdateConversation({
        ...thread,
        source: 'study',
        messages: assistantMessagesFromStudy(fullMessages),
      });
      if (fullMessages.length >= COMPACT_MESSAGE_THRESHOLD) {
        setSendStatus('Compacting earlier conversation context');
        const olderMessages = fullMessages.slice(0, -RECENT_MESSAGE_COUNT);
        const compacted = await api.assistant.compactConversation({
          messages: assistantMessagesFromStudy(olderMessages).map(({ role, content }) => ({ role, content })),
          model: activeModel,
          customApiKey: apiKey,
        });
        if (compacted.error || !compacted.summary?.trim()) {
          throw new Error(compacted.error || 'The conversation summary was empty.');
        }
        const summaryMessage: StudyMessage = {
          id: `study-summary-${Date.now()}`,
          role: 'system',
          content: `${SUMMARY_PREFIX}\n${compacted.summary.trim()}`,
          timestamp: new Date().toISOString(),
        };
        const compactedMessages = [summaryMessage, ...fullMessages.slice(-RECENT_MESSAGE_COUNT)];
        onChange(pane.id, { messages: compactedMessages });
        await onUpdateConversation({
          ...thread,
          source: 'study',
          messages: assistantMessagesFromStudy(compactedMessages),
        });
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unexpected error.';
      setSendError(receivedReply
        ? `The answer was received, but the conversation could not be saved or compacted: ${detail}`
        : `Thistle could not answer this question: ${detail}`);
    } finally {
      streamActiveRef.current = false;
      streamTextRef.current = '';
      setStreamPreview('');
      if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
      setIsSending(false);
      if (waitForPreparation) sendPreparationLockRef.current = false;
    }
  };

  const isPdf = Boolean(
    selected && fileData && (
      selected.ext === '.pdf'
      || fileData.ext?.toLowerCase() === '.pdf'
      || fileData.viewer_kind === 'pdf'
      || fileData.mime_type === 'application/pdf'
    ),
  );

  const reader = useMemo(() => {
    if (!selected || !fileData) return null;
    if (isPdf) {
      return (
        <PdfViewer
          key={selected.path}
          base64={fileData.base64}
          extractedText={fileData.text}
          pageCount={fileData.page_count}
        />
      );
    }
    if (fileData?.viewer_kind === 'markdown' && typeof fileData.text === 'string') {
      return <MarkdownViewer key={selected.path} initialText={fileData.text} fileName={selected.name} />;
    }
    if (fileData?.viewer_kind === 'image' && fileData.base64) {
      return (
        <div className="study-reader-content grid h-full w-full place-items-center">
          <img src={`data:${fileData.mime_type || 'image/png'};base64,${fileData.base64}`} alt={selected.name} />
        </div>
      );
    }
    const text = fileText(fileData);
    if (text) {
      return <pre className="study-reader-content">{text}</pre>;
    }
    return (
      <div className="study-empty">
        <h2>{selected.name}</h2>
        <p>This file can be used as a study reference, but it has no text the viewer can display.</p>
      </div>
    );
  }, [fileData, selected, isPdf]);

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStartRef.current = { x: event.clientX, width: pane.libraryWidth };
    setIsResizingLibrary(true);
  };
  const resizeLibrary = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = resizeStartRef.current;
    if (!start) return;
    onChange(pane.id, {
      libraryWidth: Math.max(140, Math.min(420, start.width + event.clientX - start.x)),
    });
  };
  const stopResize = () => {
    resizeStartRef.current = null;
    setIsResizingLibrary(false);
  };

  const folderName = pane.folderPath.split(/[\\/]/).filter(Boolean).pop() || '';
  const headName = selected?.name || folderName || 'Nothing open';
  const sourceBlocked = Boolean(studySource && (isReferenceLoading || !studySourceText));
  const folderAttachmentError = attachments.some((attachment) =>
    attachment.type === 'application/x-zeno-folder' && attachment.status === 'error'
  );
  const readerShowsPdf = isPdf && !isLoading && !loadError && Boolean(reader);

  return (
    <section
      className={`study-pane ${isResizingLibrary ? 'resizing' : ''}`}
      aria-label={`${pane.id === 'left' ? 'First' : 'Second'} study pane`}
      style={{ '--study-library-width': `${pane.libraryWidth}px` } as React.CSSProperties}
    >
      <div className="study-pane-head">
        <div className="study-toggle" role="group" aria-label="Pane mode">
          <button type="button" aria-pressed={pane.mode === 'study'} onClick={() => setMode('study')}>
            Read
          </button>
          <button type="button" aria-pressed={pane.mode === 'chat'} onClick={() => setMode('chat')}>
            Ask
          </button>
        </div>

        <div
          className={`study-name ${selected || folderName ? '' : 'none'}`}
          title={selected?.path || pane.folderPath || ''}
        >
          {headName}
        </div>

        <div className="study-actions">
          {displayedResources.length > 0 && (
            <button
              className={`study-icon ${pane.libraryOpen ? 'on' : ''}`}
              type="button"
              onClick={() => onChange(pane.id, { libraryOpen: !pane.libraryOpen })}
              aria-label={pane.libraryOpen ? 'Close file list' : 'Open file list'}
              aria-expanded={pane.libraryOpen}
              title={pane.libraryOpen ? 'Close file list' : 'Open file list'}
            >
              {pane.libraryOpen ? <PanelLeftClose size={15} strokeWidth={1.75} /> : <PanelLeftOpen size={15} strokeWidth={1.75} />}
            </button>
          )}
          <button className="study-icon" type="button" onClick={openFile} title="Open a file" aria-label="Open a file">
            <FilePlus2 size={15} strokeWidth={1.75} />
          </button>
          <button className="study-icon" type="button" onClick={openFolder} title="Open a folder" aria-label="Open a folder">
            <FolderOpen size={15} strokeWidth={1.75} />
          </button>
          {trailing && (
            <>
              <span className="study-sep" aria-hidden="true" />
              {trailing}
            </>
          )}
        </div>
      </div>

      <div className={`study-content ${pane.mode !== 'study' ? 'hidden' : ''}`}>
        {pane.libraryOpen && displayedResources.length > 0 && (
          <>
            <nav className="study-library" aria-label={pane.folderOpened ? 'Study files in folder' : 'Recently opened files'}>
              <div className="study-library-title">{pane.folderOpened ? 'In this folder' : 'Recent files'}</div>
              {displayedResources.map((resource) => (
                <button
                  type="button"
                  key={resource.path}
                  className="study-resource"
                  aria-current={resource.path === pane.activePath}
                  title={resource.path}
                  onClick={() => onChange(pane.id, { activePath: resource.path })}
                >
                  {resource.ext === '.pdf' ? <BookOpen size={14} strokeWidth={1.75} /> : <FileText size={14} strokeWidth={1.75} />}
                  <span>{resource.name}</span>
                </button>
              ))}
            </nav>
            <div
              className="study-library-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize file list"
              aria-valuenow={pane.libraryWidth}
              tabIndex={0}
              onPointerDown={startResize}
              onPointerMove={resizeLibrary}
              onPointerUp={stopResize}
              onPointerCancel={stopResize}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const change = event.key === 'ArrowRight' ? 16 : -16;
                onChange(pane.id, { libraryWidth: Math.max(140, Math.min(420, pane.libraryWidth + change)) });
              }}
            />
          </>
        )}
        {selected ? (
          <div className={`study-reader ${readerShowsPdf ? 'pdf' : ''}`}>
            {isLoading ? (
              <div className="study-reader-status">Opening...</div>
            ) : loadError ? (
              <div className="study-reader-status" role="alert">{loadError}</div>
            ) : reader ? (
              <React.Suspense fallback={<div className="study-reader-status">Preparing reader...</div>}>
                {reader}
              </React.Suspense>
            ) : (
              <div className="study-reader-status" role="alert">
                The viewer returned nothing for this file. Open it again or pick another one.
              </div>
            )}
          </div>
        ) : (
          <div className="study-empty">
            <h2>Open something to study</h2>
            <p>Choose a book, or a folder of materials. Supported files appear in a list so you can switch between them.</p>
            {loadError && <p role="alert" style={{ color: '#ff5a98' }}>{loadError}</p>}
            <div className="study-empty-actions">
              <button className="study-button primary" type="button" onClick={openFile}>Open file</button>
              <button className="study-button" type="button" onClick={openFolder}>Open folder</button>
            </div>
          </div>
        )}
      </div>

      <div className={`study-chat ${pane.mode !== 'chat' ? 'hidden' : ''}`}>
        <div className="study-chat-toolbar">
          <select
            value={pane.activeThreadId}
            onChange={(event) => selectConversation(event.target.value)}
            disabled={!threadsLoaded || isSending}
            aria-label="Saved conversations"
          >
            <option value="">Select a saved conversation</option>
            {conversationList.map((thread) => (
              <option key={thread.id} value={thread.id}>{thread.title || 'Untitled conversation'}</option>
            ))}
          </select>
          <button
            className="study-chat-tool"
            type="button"
            onClick={() => void createConversation()}
            disabled={!threadsLoaded || isSending}
            title="Create a saved conversation"
          >
            <Plus size={14} /> New
          </button>
          <button
            className="study-chat-tool danger"
            type="button"
            onClick={() => void deleteConversation()}
            disabled={!activeThread || isSending}
            aria-label="Delete selected conversation"
            title="Delete selected conversation"
          >
            <Trash2 size={14} />
          </button>
        </div>
        <label className="study-source">
          <span>Answer using</span>
          <select
            value={pane.studyReferencePath === '__none__' ? '__none__' : studySource?.path || ''}
            onChange={(event) => onChange(pane.id, { studyReferencePath: event.target.value })}
            aria-label="Study source for Thistle"
          >
            <option value="__none__">No study source</option>
            {referenceResources.map((resource) => (
              <option key={resource.path} value={resource.path}>{resource.name}</option>
            ))}
          </select>
        </label>
        <div className="study-messages" aria-live="polite">
          {pane.messages.length === 0 && (
            <div className="study-hint">
              <strong>Ask as you read</strong>
              {studySource
                ? `${studySource.name} is attached as the study source.`
                : 'Open a book or folder to give answers something to draw on.'}
            </div>
          )}
          {pane.messages.map((message, index) => (
            <div className={`study-message ${message.role === 'user' ? 'user' : 'assistant'}`} key={message.id || `${index}-${message.role}`}>
              {message.role !== 'user'
                ? <div className="markdown-content study-answer" dangerouslySetInnerHTML={{ __html: renderStudyAnswer(message.content) }} />
                : message.content}
                {message.attachments && message.attachments.length > 0 && (
                <div className="study-message-attachments">
                  {message.attachments.map((attachment) => (
                    <span key={attachment.id}>{attachment.name}</span>
                  ))}
                </div>
              )}
            </div>
          ))}
          {isSending && streamPreview && (
            <div
              className="study-message assistant"
              role="status"
              dangerouslySetInnerHTML={{ __html: renderStreamingMarkdown(streamPreview) }}
            />
          )}
          {isSending && !streamPreview && (
            <div className="study-message study-working" role="status">
              <span className="study-dot" />
              {sendStatus}
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
        {sendError && <div className="study-error" role="alert">{sendError}</div>}
        {attachments.length > 0 && (
          <div className="study-attachment-list" aria-label="Attachments to send">
            {attachments.map((attachment) => (
              <span className="study-attachment" key={attachment.id}>
                <Paperclip size={12} />
                <span className="study-attachment-name" title={attachment.name}>{attachment.name}</span>
                {attachment.status === 'preparing' && (
                  <span className="study-attachment-status">
                    Reading {attachments.findIndex((item) => item.id === attachment.id) + 1} of {attachments.length}
                  </span>
                )}
                {attachment.status === 'ready' && <span className="study-attachment-status">Ready</span>}
                {attachment.status === 'error' && (
                  <span className="study-attachment-status study-attachment-error" title={attachment.statusError}>
                    Error
                    <button
                      type="button"
                      onClick={() => retryPreparationRef.current.get(attachment.id)?.()}
                    >
                      Retry
                    </button>
                  </span>
                )}
                {attachment.preparationNote && (
                  <span className="study-attachment-status" title={attachment.preparationNote}>
                    {attachment.preparationNote}
                  </span>
                )}
                <button
                  type="button"
                  className="study-attachment-remove"
                  aria-label={`Remove ${attachment.name}`}
                  onClick={() => updateAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
        <form
          className="study-composer"
          onSubmit={sendMessage}
          onDragOver={(event) => {
            if (isUltra && event.dataTransfer.types.includes('Files')) event.preventDefault();
          }}
          onDrop={(event) => {
            if (!isUltra || event.dataTransfer.files.length === 0) return;
            event.preventDefault();
            attachUltraFiles(Array.from(event.dataTransfer.files));
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            multiple
            accept="image/*,.pdf,.docx,.txt,.md,.mdx,.rst,.csv,.tsv,.json,.jsonl,.xml,.html,.htm,.css,.js,.jsx,.ts,.tsx,.py,.java,.c,.cpp,.h,.sql,.yaml,.yml,.toml,.log"
            onChange={handleFileUpload}
          />
          <button
            type="button"
            className="study-composer-action"
            onClick={() => fileInputRef.current?.click()}
            disabled={isReadingAttachment || isSending}
            aria-label="Attach files"
            title="Attach images, documents, or text files"
          >
            <Paperclip size={16} />
          </button>
          {isUltra && (
            <button
              type="button"
              className="study-composer-action"
              onClick={handleAttachFolder}
              disabled={isSending}
              aria-label="Attach folder"
              title="Attach a folder"
            >
              <FolderOpen size={16} />
            </button>
          )}
          <button
            type="button"
            className="study-composer-action"
            onClick={() => setShowScreenshotModal(true)}
            disabled={isCapturingScreen || isSending}
            aria-label="Attach screenshot"
            title="Capture and attach a screen, window, or browser tab"
          >
            <Camera size={16} />
          </button>
          <textarea
            value={draft}
            disabled={focusSession.active}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            rows={1}
            placeholder={
              focusSession.active
                ? 'Focus Mode is on — AI is unavailable until you submit'
                : studySource
                  ? `Ask about ${studySource.name}`
                  : 'Ask a question'
            }
            aria-label="Message about your study material"
          />
          {focusSession.active && (
            <span className="inline-flex items-center gap-1 px-2 text-xs text-flare-300" title="AI is locked during Focus Mode">
              <Lock size={13} />
            </span>
          )}
          <button
            type="button"
            className="study-research"
            disabled={focusSession.active}
            aria-pressed={webResearchEnabled}
            title={webResearchEnabled ? 'Prioritize live web research for this study chat' : 'Web research is not pinned'}
            aria-label={webResearchEnabled ? 'Turn off prioritized web research' : 'Turn on prioritized web research'}
            onClick={() => setWebResearchEnabled((enabled) => !enabled)}
          >
            <Globe2 size={14} />
            Web {webResearchEnabled ? 'On' : 'Off'}
          </button>
          <button
            className="study-send"
            type="submit"
            disabled={focusSession.active || (!draft.trim() && attachments.length === 0) || folderAttachmentError || isSending || isReadingAttachment || isCapturingScreen || (attachments.length === 0 && sourceBlocked)}
            aria-label="Send"
            title={sourceBlocked ? 'Loading the study source' : isReadingAttachment ? 'Reading attachments' : 'Send'}
          >
            <ArrowUp size={17} strokeWidth={2} />
          </button>
        </form>
      </div>
      <ScreenshotTargetModal
        isOpen={showScreenshotModal}
        onClose={() => setShowScreenshotModal(false)}
        onSelectTarget={handleSelectScreenshot}
        isCapturing={isCapturingScreen}
      />
    </section>
  );
};

export const StudyPage: React.FC<StudyPageProps> = ({
  activeModel,
  apiKey,
  projectId,
  isImmersive,
  onImmersiveChange,
  threads,
  threadsLoaded,
  onCreateConversation,
  onUpdateConversation,
  onDeleteConversation,
}) => {
  const initial = useMemo(readStoredPanes, []);
  const [panes, setPanes] = useState(initial.panes);
  const [isSplit, setIsSplit] = useState(initial.split);
  const [splitRatio, setSplitRatio] = useState(initial.splitRatio);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [modeError, setModeError] = useState('');
  const [studyChatsReady, setStudyChatsReady] = useState(false);
  const migrationStartedRef = useRef(false);
  const panesRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!threadsLoaded || migrationStartedRef.current) return;
    migrationStartedRef.current = true;
    const migrateStudyChats = async () => {
      try {
        for (const pane of panes) {
          let thread = threads.find((item) => item.id === pane.activeThreadId);
          if (!thread && pane.messages.length > 0) {
            thread = await onCreateConversation(studyConversationTitle(pane.messages), projectId);
            thread = await onUpdateConversation({
              ...thread,
              source: 'study',
              messages: assistantMessagesFromStudy(pane.messages),
            });
          }
          setPanes((current) => current.map((item) =>
            item.id === pane.id
              ? {
                  ...item,
                  activeThreadId: thread?.id || '',
                  messages: thread ? studyMessagesFromThread(thread.messages || []) : [],
                }
              : item,
          ));
        }
        setStudyChatsReady(true);
      } catch (error) {
        setModeError(error instanceof Error
          ? `Could not restore the previous study chat: ${error.message}`
          : 'Could not restore the previous study chat.');
        if (!panes.some((pane) => pane.messages.length > 0)) setStudyChatsReady(true);
      }
    };
    void migrateStudyChats();
  }, [threadsLoaded]);

  useEffect(() => {
    if (!studyChatsReady) return;
    try {
      const persisted = panes.map(({
        id,
        mode,
        folderPath,
        folderOpened,
        recentResources,
        activePath,
        studyReferencePath,
        activeThreadId,
        libraryOpen,
        libraryWidth,
      }) => ({
        id,
        mode,
        folderPath,
        folderOpened,
        recentResources: recentResources.slice(0, 12),
        activePath,
        studyReferencePath,
        activeThreadId,
        libraryOpen,
        libraryWidth,
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ panes: persisted, split: isSplit, splitRatio }));
    } catch (error) {
      console.warn('Could not persist study workspace:', error);
    }
  }, [panes, isSplit, splitRatio, studyChatsReady]);

  useEffect(() => {
    panes.forEach((pane) => {
      if (!pane.folderOpened || !pane.folderPath || pane.resources.length) return;
      api.files.listFiles(pane.folderPath)
        .then((files) => {
          const resources = getStudyResources(files);
          setPanes((current) => current.map((item) =>
            item.id === pane.id
              ? { ...item, resources, activePath: item.activePath || resources[0]?.path || '' }
              : item,
          ));
        })
        .catch((error: unknown) => {
          console.error('Could not restore study folder:', error);
        });
    });
  }, [panes[0].folderPath, panes[1].folderPath]);

  // Errors from Study Mode clear themselves
  useEffect(() => {
    if (!modeError) return;
    const timer = window.setTimeout(() => setModeError(''), 5000);
    return () => window.clearTimeout(timer);
  }, [modeError]);

  const changePane = (id: StudyPaneState['id'], patch: Partial<StudyPaneState>) => {
    setPanes((current) => current.map((pane) => pane.id === id ? { ...pane, ...patch } : pane));
  };
  const referenceResources = useMemo(
    () => [...new Map<string, StudyResource>(
      panes.flatMap((pane) => [...pane.resources, ...pane.recentResources])
        .map((resource) => [resource.path, resource] as const),
    ).values()],
    [panes],
  );
  const leftResource = [...panes[0].resources, ...panes[0].recentResources]
    .find((resource) => resource.path === panes[0].activePath) || null;
  const rightResource = [...panes[1].resources, ...panes[1].recentResources]
    .find((resource) => resource.path === panes[1].activePath) || null;

  const setImmersive = async (enabled: boolean) => {
    setModeError('');
    try {
      await api.study.setImmersiveMode(enabled);
      onImmersiveChange(enabled);
    } catch (error) {
      setModeError(error instanceof Error ? error.message : 'Could not change Study Mode.');
    }
  };

  // ---- draggable divider between the two panes ----
  const dividerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDraggingSplit(true);
  };
  const dividerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit || !panesRef.current) return;
    const rect = panesRef.current.getBoundingClientRect();
    const usable = rect.width - 8;
    if (usable <= 0) return;
    setSplitRatio(clampSplit((event.clientX - rect.left - 4) / usable));
  };
  const dividerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    setIsDraggingSplit(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {}
  };

  // Layout controls live in the last visible pane's header, so they cost no extra row.
  const trailing = (
    <>
      <button
        type="button"
        className={`study-icon ${isSplit ? 'on' : ''}`}
        onClick={() => setIsSplit((value) => !value)}
        aria-pressed={isSplit}
        aria-label={isSplit ? 'Use a single pane' : 'Split into two panes'}
        title={isSplit ? 'Single pane' : 'Split screen'}
      >
        <ColumnsIcon />
      </button>
      <button
        type="button"
        className={`study-icon ${isImmersive ? 'on' : ''}`}
        onClick={() => setImmersive(!isImmersive)}
        aria-pressed={isImmersive}
        aria-label={isImmersive ? 'Exit Study Mode' : 'Enter Study Mode'}
        title={isImmersive ? 'Exit Study Mode' : 'Enter Study Mode'}
      >
        {isImmersive ? <Minimize size={15} strokeWidth={1.75} /> : <Expand size={15} strokeWidth={1.75} />}
      </button>
    </>
  );

  return (
    <div className={`study ${isImmersive ? 'immersive' : ''}`}>
      <style>{css}</style>
      <div className="flex flex-col-reverse md:flex-row flex-1 min-h-0 overflow-hidden">
      <main
        ref={panesRef}
        className={`study-panes ${isSplit ? 'split' : ''} ${isDraggingSplit ? 'dragging' : ''}`}
        style={isSplit
          ? ({ '--split-left': `${splitRatio}fr`, '--split-right': `${1 - splitRatio}fr` } as React.CSSProperties)
          : undefined}
      >
        <StudyPane
          pane={panes[0]}
          activeModel={activeModel}
          apiKey={apiKey}
          projectId={projectId}
          threads={threads}
          threadsLoaded={threadsLoaded}
          onCreateConversation={onCreateConversation}
          onUpdateConversation={onUpdateConversation}
          onDeleteConversation={onDeleteConversation}
          referenceResources={referenceResources}
          inheritedResource={rightResource}
          trailing={isSplit ? undefined : trailing}
          onChange={changePane}
        />
        {isSplit && (
          <>
            <div
              className="study-divider"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize panes. Double-click to reset."
              aria-valuemin={Math.round(MIN_SPLIT * 100)}
              aria-valuemax={Math.round(MAX_SPLIT * 100)}
              aria-valuenow={Math.round(splitRatio * 100)}
              tabIndex={0}
              onPointerDown={dividerDown}
              onPointerMove={dividerMove}
              onPointerUp={dividerUp}
              onPointerCancel={dividerUp}
              onDoubleClick={() => setSplitRatio(0.5)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  setSplitRatio((value) => clampSplit(value - 0.02));
                } else if (event.key === 'ArrowRight') {
                  event.preventDefault();
                  setSplitRatio((value) => clampSplit(value + 0.02));
                } else if (event.key === 'Home') {
                  event.preventDefault();
                  setSplitRatio(0.5);
                }
              }}
            />
            <StudyPane
              pane={panes[1]}
              activeModel={activeModel}
              apiKey={apiKey}
              projectId={projectId}
              threads={threads}
              threadsLoaded={threadsLoaded}
              onCreateConversation={onCreateConversation}
              onUpdateConversation={onUpdateConversation}
              onDeleteConversation={onDeleteConversation}
              referenceResources={referenceResources}
              inheritedResource={leftResource}
              trailing={trailing}
              onChange={changePane}
            />
          </>
        )}
      </main>
      <StudyToolsPanel />
      </div>
      {modeError && <div className="study-toast" role="alert">{modeError}</div>}
    </div>
  );
};

export default StudyPage;