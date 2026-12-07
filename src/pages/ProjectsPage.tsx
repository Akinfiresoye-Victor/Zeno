import { Grid2X2, Link2, List, Plus, Search, Star, Trash2, Upload } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { projectsApi } from '../services/projectsApi';
import type { KnowledgeItem, Project } from '../types/projects';
import type { AssistantThread } from '../types';
import { api } from '../services/api';

interface ProjectsPageProps {
  isActive: boolean;
  onOpenChat: (projectId: string, threadId?: string) => void;
  onOpenFile: (path: string, lineRange?: [number, number]) => void;
}

const DISPLAY = `'Bricolage Grotesque Variable','Bricolage Grotesque','Segoe UI',system-ui,sans-serif`;

// Scoped with a "pj-" prefix so nothing here can leak into other pages.
const css = `
.pj{height:100%;width:100%;overflow-y:auto;color:var(--pj-text);
--pj-text:var(--text,#fff);--pj-text-2:var(--text-2,rgba(255,255,255,.64));--pj-text-3:var(--text-3,rgba(255,255,255,.4));
--pj-line:var(--line,rgba(255,255,255,.1));--pj-line-strong:var(--line-strong,rgba(255,255,255,.22));
--pj-bg:var(--bg,#000);--pj-s1:var(--surface-1,rgba(255,255,255,.04));--pj-s2:var(--surface-2,rgba(255,255,255,.07));--pj-s3:var(--surface-3,rgba(255,255,255,.11))}
.pj-wrap{max-width:1080px;margin:0 auto;padding:40px 40px 64px}

.pj-head{display:flex;align-items:center;gap:16px}
.pj-title{margin:0;font:700 30px/1 ${DISPLAY};letter-spacing:-.03em}
.pj-controls{display:flex;align-items:center;gap:8px;margin-left:auto}

.pj-search{display:flex;align-items:center;gap:8px;flex:1;max-width:360px;padding:7px 4px;border-bottom:1px solid var(--pj-line-strong);color:var(--pj-text-2);transition:border-color .12s}
.pj-search:focus-within{border-bottom-color:var(--pj-text)}
.pj-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--pj-text);font-size:13px}
.pj-search input::placeholder{color:var(--pj-text-3)}

.pj-seg{display:flex;padding:2px;border-radius:6px;background:var(--pj-s1)}
.pj-seg button{display:grid;place-items:center;width:32px;height:32px;border:0;border-radius:4px;background:transparent;color:var(--pj-text-2);cursor:pointer;transition:background .12s,color .12s}
.pj-seg button:hover{color:var(--pj-text)}
.pj-seg button.active{background:var(--pj-s3);color:var(--pj-text)}

.pj-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:36px;padding:0 14px;border:1px solid var(--pj-line-strong);border-radius:6px;background:transparent;color:var(--pj-text);font-family:inherit;font-weight:500;font-size:13px;line-height:1;cursor:pointer;transition:background .12s,opacity .12s,color .12s}
.pj-btn:hover{background:var(--pj-s2)}
.pj-btn.primary{border-color:transparent;background:var(--pj-text);color:var(--pj-bg);font-weight:600}
.pj-btn.primary:hover{opacity:.9;background:var(--pj-text)}
.pj-btn.ghost{border-color:transparent;color:var(--pj-text-2)}
.pj-btn.ghost:hover{color:var(--pj-text)}
.pj-btn.sm{height:30px;padding:0 10px;font-size:12px}
.pj-btn.icon{width:30px;padding:0}
.pj-btn.danger:hover{color:#ff5a98}
.pj-btn:disabled{opacity:.35;cursor:not-allowed}

.pj-tabs{display:flex;align-items:center;gap:24px;margin-top:20px;border-bottom:1px solid var(--pj-line)}
.pj-tab{margin-bottom:-1px;padding:10px 0;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--pj-text-2);font-family:inherit;font-weight:500;font-size:13px;line-height:1;cursor:pointer;transition:color .12s}
.pj-tab:hover{color:var(--pj-text)}
.pj-tab.active{border-bottom-color:var(--pj-text);color:var(--pj-text)}
.pj-sort{margin-left:auto;border:0;background:transparent;color:var(--pj-text-2);font-size:13px;cursor:pointer}
.pj-sort option{background:var(--pj-bg);color:var(--pj-text)}

.pj-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px;margin-top:24px}
.pj-grid.list{grid-template-columns:1fr;gap:0}

.pj-tile{display:flex;flex-direction:column;min-height:168px;padding:18px;border:1px solid var(--pj-line);border-radius:6px;background:transparent;color:var(--pj-text);text-align:left;cursor:pointer;transition:border-color .12s,background .12s}
.pj-tile:hover{border-color:var(--pj-line-strong);background:var(--pj-s1)}
.pj-mono{display:grid;place-items:center;flex-shrink:0;width:32px;height:32px;border:1px solid var(--pj-line-strong);border-radius:6px;font:700 15px/1 ${DISPLAY};text-transform:uppercase}
.pj-body{display:block;min-width:0;margin-top:18px}
.pj-name{display:flex;align-items:center;gap:7px;font:600 17px/1.25 ${DISPLAY};letter-spacing:-.01em}
.pj-name span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pj-desc{display:-webkit-box;margin-top:4px;overflow:hidden;color:var(--pj-text-2);font-size:13px;line-height:1.5;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.pj-meta{display:flex;gap:16px;margin-top:auto;padding-top:16px;color:var(--pj-text-3);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
.pj-star{color:#ffc233;fill:#ffc233;flex-shrink:0}

.pj-grid.list .pj-tile{flex-direction:row;align-items:center;gap:16px;min-height:0;padding:14px 4px;border:0;border-bottom:1px solid var(--pj-line);border-radius:0}
.pj-grid.list .pj-tile:hover{background:var(--pj-s1)}
.pj-grid.list .pj-body{flex:1;margin-top:0}
.pj-grid.list .pj-meta{margin-top:0;padding-top:0}

.pj-loading{display:flex;align-items:center;gap:10px;margin-top:32px;color:var(--pj-text-2);font-size:13px}
.pj-dot{width:6px;height:6px;border-radius:50%;background:var(--pj-text-3);flex-shrink:0}
.pj-dot.live{background:#ff5a1f;animation:pj-pulse 1.6s ease-in-out infinite}
.pj-dot.ready{background:#c8ff3d}
.pj-dot.indexing{background:#ffc233;animation:pj-pulse 1.6s ease-in-out infinite}
.pj-dot.error{background:#ff2e7e}
@keyframes pj-pulse{0%,100%{opacity:1}50%{opacity:.35}}

.pj-empty{padding-top:7vh}
.pj-empty h2{margin:0;font:700 28px/1.1 ${DISPLAY};letter-spacing:-.02em}
.pj-empty p{max-width:52ch;margin:10px 0 22px;color:var(--pj-text-2);font-size:14px;line-height:1.6}

.pj-dhead{display:flex;align-items:center;justify-content:space-between;gap:12px}
.pj-dtitle{display:flex;align-items:center;gap:16px;margin-top:28px}
.pj-dtitle .pj-mono{width:48px;height:48px;font-size:21px}
.pj-dtitle h1{margin:0;font:700 32px/1.05 ${DISPLAY};letter-spacing:-.03em}
.pj-dtitle p{margin:6px 0 0;max-width:60ch;color:var(--pj-text-2);font-size:14px;line-height:1.5}
.pj-cols{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:48px;margin-top:36px}
.pj-col{min-width:0}
.pj-sec{padding:20px 0 24px;border-top:1px solid var(--pj-line)}
.pj-sech{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.pj-sec h3{margin:0;font:600 17px/1.2 ${DISPLAY};letter-spacing:-.01em}
.pj-row{display:flex;align-items:center;justify-content:space-between;gap:12px;color:var(--pj-text-2);font-size:13px}

.pj-area,.pj-field input{width:100%;color:var(--pj-text);font-family:inherit;font-weight:400;font-size:14px;line-height:1.6;outline:0;transition:border-color .12s}
.pj-area{min-height:150px;padding:12px;border:1px solid var(--pj-line);border-radius:6px;background:transparent;resize:vertical}
.pj-area:focus{border-color:var(--pj-text-2)}
.pj-area::placeholder,.pj-field input::placeholder{color:var(--pj-text-3)}
.pj-save{margin-top:10px}

.pj-cap{height:2px;overflow:hidden;background:var(--pj-s3)}
.pj-cap div{height:100%;background:linear-gradient(100deg,#ff5a1f,#ff2e7e 52%,#ffc233)}
.pj-capt{margin-top:8px;color:var(--pj-text-3);font-size:12px;font-variant-numeric:tabular-nums}
.pj-adds{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 6px}
.pj-krow{display:flex;align-items:center;gap:12px;padding:10px 0;border-top:1px solid var(--pj-line)}
.pj-kname{flex:1;min-width:0;overflow:hidden;border:0;background:transparent;color:var(--pj-text);font:400 12.5px/1.4 'JetBrains Mono',ui-monospace,Consolas,monospace;text-align:left;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.pj-kname:hover{text-decoration:underline;text-decoration-color:var(--pj-line-strong);text-underline-offset:3px}
.pj-status{display:flex;align-items:center;gap:6px;color:var(--pj-text-2);font-size:12px}
.pj-progress{height:3px;margin:12px 0;background:var(--pj-s3);overflow:hidden}
.pj-progress div{height:100%;background:#ff5a1f;transition:width .15s}
.pj-chatrow{display:flex;align-items:center;gap:8px;padding:10px 0;border-top:1px solid var(--pj-line)}
.pj-chatrow>button:first-child{flex:1;min-width:0;overflow:hidden;border:0;background:transparent;color:var(--pj-text);text-align:left;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.pj-chatsearch{width:100%;margin:12px 0;padding:8px 0;border:0;border-bottom:1px solid var(--pj-line-strong);outline:0;background:transparent;color:var(--pj-text);font:inherit}
.pj-blend{margin:8px 0 0;color:var(--pj-text-3);font-size:12px}

.pj-scrim{position:fixed;inset:0;z-index:40;display:grid;place-items:center;padding:20px;background:rgba(0,0,0,.72)}
.pj-dialog{width:min(520px,100%);padding:24px;border:1px solid var(--pj-line-strong);border-radius:14px;background:var(--pj-bg)}
.pj-dialog h2{margin:0 0 18px;font:700 22px/1.1 ${DISPLAY};letter-spacing:-.02em}
.pj-field{display:flex;flex-direction:column;gap:6px;margin:16px 0}
.pj-field label,.pj-lab{color:var(--pj-text);font-size:13px;font-weight:500}
.pj-field input{padding:7px 2px;border:0;border-bottom:1px solid var(--pj-line-strong);background:transparent}
.pj-field input:focus{border-bottom-color:var(--pj-text)}
.pj-field .pj-area{min-height:84px}
.pj-tpls{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
.pj-tpl{height:32px;padding:0 12px;border:1px solid var(--pj-line);border-radius:6px;background:transparent;color:var(--pj-text-2);font-family:inherit;font-weight:500;font-size:13px;line-height:1;cursor:pointer;transition:border-color .12s,color .12s}
.pj-tpl:hover{color:var(--pj-text)}
.pj-tpl.active{border-color:var(--pj-text);background:var(--pj-s2);color:var(--pj-text)}
.pj-hint{margin:10px 0 0;color:var(--pj-text-3);font-size:12px;line-height:1.5}
.pj-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:24px}

.pj-toast{position:fixed;right:24px;bottom:20px;z-index:50;padding:10px 14px;border:1px solid var(--pj-line-strong);border-radius:6px;background:var(--pj-bg);color:var(--pj-text);font-size:13px}

@media(max-width:900px){.pj-cols{grid-template-columns:1fr;gap:0}.pj-wrap{padding:28px 20px 48px}}
@media(prefers-reduced-motion:reduce){.pj-dot.live,.pj-dot.indexing{animation:none}}

.pj-starts{max-width:640px;margin-top:44px}
.pj-startsh{padding-bottom:8px;border-bottom:1px solid var(--pj-line);color:var(--pj-text-2);font-size:13px;font-weight:500}
.pj-start{display:grid;grid-template-columns:110px minmax(0,1fr);align-items:baseline;gap:16px;width:100%;padding:14px 4px;border:0;border-bottom:1px solid var(--pj-line);background:transparent;color:var(--pj-text);text-align:left;cursor:pointer;transition:background .12s}
.pj-start:hover{background:var(--pj-s1)}
.pj-startn{font:600 15px/1.3 ${DISPLAY};letter-spacing:-.01em}
.pj-startd{overflow:hidden;color:var(--pj-text-2);font-size:13px;text-overflow:ellipsis;white-space:nowrap}
`;

const templates: Record<string, string> = {
  Blank: '',
  Coding: 'You are working in a coding repository. Follow repository conventions, run tests with permission, and cite file paths and line ranges.',
  Research: 'Conduct rigorous research. Compare findings, distinguish evidence from opinion, and cite every source.',
  Writing: 'Match the tone and style of the uploaded writing samples. Preserve the author intent and revise clearly.',
  Study: 'Explain concepts simply, use examples, ask check-for-understanding questions, and quiz me after each section.',
};

const initialOf = (name: string) => (name.trim()[0] || '?');

export const ProjectsPage: React.FC<ProjectsPageProps> = ({ isActive, onOpenChat, onOpenFile }) => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(() => localStorage.getItem('zeno-last-project'));
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'starred' | 'archived'>('all');
  const [sort, setSort] = useState<'recent' | 'name' | 'created'>('recent');
  const [view, setView] = useState<'grid' | 'list'>(() => localStorage.getItem('zeno-project-view') === 'list' ? 'list' : 'grid');
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [template, setTemplate] = useState('Blank');
  const [knowledge, setKnowledge] = useState<KnowledgeItem[]>([]);
  const [memory, setMemory] = useState('');
  const [autoMemory, setAutoMemory] = useState('');
  const [recentProjectContext, setRecentProjectContext] = useState('');
  const [instructions, setInstructions] = useState('');
  const [toast, setToast] = useState('');
  const [projectThreads, setProjectThreads] = useState<AssistantThread[]>([]);
  const [chatQuery, setChatQuery] = useState('');
  const [folderChoice, setFolderChoice] = useState<string | null>(null);
  const [ingestionJob, setIngestionJob] = useState<{
    id: string; status: 'queued' | 'running' | 'completed' | 'error';
    total: number; completed: number; current: string; error: string;
  } | null>(null);

  const refresh = async () => {
    setLoading(true);
    try {
      setProjects(await projectsApi.list({
        starred: filter === 'starred' ? true : undefined,
        archived: filter === 'archived' ? true : undefined,
        search: query,
        sort,
      }));
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not load projects');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (isActive) void refresh(); }, [isActive, filter, sort]);
  useEffect(() => {
    const timer = window.setTimeout(() => { if (isActive) void refresh(); }, 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!selectedId || !isActive) return;
    localStorage.setItem('zeno-last-project', selectedId);
    void projectsApi.knowledge(selectedId).then(setKnowledge);
    void projectsApi.memoryGet(selectedId).then((m) => setMemory(m.text));
    void projectsApi.autoMemoryGet(selectedId).then((m) => {
      setAutoMemory(m.text);
      setRecentProjectContext(m.recent_context);
    });
    void projectsApi.get(selectedId).then((p) => setInstructions(p.instructions || ''));
    void projectsApi.threads(selectedId).then(setProjectThreads);
  }, [selectedId, isActive]);

  useEffect(() => {
    if (!selectedId || !ingestionJob || ['completed', 'error'].includes(ingestionJob.status)) return;
    let active = true;
    const poll = async () => {
      try {
        const job = await projectsApi.job(ingestionJob.id);
        if (!active) return;
        setIngestionJob(job);
        setKnowledge(await projectsApi.knowledge(selectedId));
        if (job.status === 'completed') {
          setToast('Knowledge added successfully');
          setProjectThreads(await projectsApi.threads(selectedId));
        } else if (job.status === 'error') {
          setToast(job.error || 'Knowledge upload failed');
          setKnowledge(await projectsApi.knowledge(selectedId));
        }
      } catch (error) {
        if (active) setToast(error instanceof Error ? error.message : 'Could not check upload progress');
      }
    };
    const timer = window.setInterval(() => { void poll(); }, 750);
    void poll();
    return () => { active = false; window.clearInterval(timer); };
  }, [selectedId, ingestionJob?.id, ingestionJob?.status]);

  useEffect(() => {
    if (!ingestionJob || !['completed', 'error'].includes(ingestionJob.status)) return;
    const timer = window.setTimeout(() => setIngestionJob(null), 8000);
    return () => window.clearTimeout(timer);
  }, [ingestionJob?.status, ingestionJob?.id]);

  // Toasts clear themselves
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isActive) return;
      const el = event.target as HTMLElement;
      const typing =
        el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;

      if (event.key === 'Escape') {
        if (dialog) setDialog(false);
        else if (selectedId && !typing) setSelectedId(null);
        return;
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (selectedId) return;
      if (event.key === '/') {
        event.preventDefault();
        document.querySelector<HTMLInputElement>('.pj-search input')?.focus();
      }
      if (event.key.toLowerCase() === 'n') setDialog(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, selectedId, dialog]);

  const selected = useMemo(() => projects.find((p) => p.id === selectedId) || null, [projects, selectedId]);
  const tokensUsed = knowledge.reduce((sum, item) => sum + (item.token_estimate || 0), 0);

  const createProject = async () => {
    if (!name.trim()) return;
    try {
      const project = await projectsApi.create({
        name: name.trim(),
        description: description.trim(),
        icon: 'folder',
        color: '#ff5a1f',
        instructions: templates[template],
      });
      setDialog(false);
      setName('');
      setDescription('');
      setTemplate('Blank');
      await refresh();
      setSelectedId(project.id);
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not create project');
    }
  };

  const updateSelected = async (patch: Partial<Project>) => {
    if (!selected) return;
    try {
      const updated = await projectsApi.update(selected.id, patch);
      await refresh();
      if ('instructions' in patch) setInstructions(updated.instructions || '');
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not save project changes');
    }
  };

  const deleteSelected = async () => {
    if (!selected) return;
    const confirmed = window.confirm(
      `Delete "${selected.name}" and its stored project files? Original linked folders will not be deleted. This cannot be undone.`,
    );
    if (!confirmed) return;
    try {
      const result = await projectsApi.delete(selected.id);
      if (!result.ok) throw new Error('Project could not be found or deleted.');
      setProjects((current) => current.filter((project) => project.id !== selected.id));
      setSelectedId(null);
      localStorage.removeItem('zeno-last-project');
      setKnowledge([]);
      setProjectThreads([]);
      setToast('Project deleted');
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not delete project');
    }
  };

  const addFiles = async () => {
    if (!selected) return;
    try {
      const result = await projectsApi.nativeFiles();
      if (!result.ok) { setToast(result.error || 'Could not open file dialog'); return; }
      if (!result.paths.length) return;
      const job = await projectsApi.addFiles(selected.id, result.paths);
      if (!job.ok || !job.job_id) { setToast(job.error || 'Could not start file upload'); return; }
      setIngestionJob({ id: job.job_id, status: 'queued', total: result.paths.length, completed: 0, current: 'Preparing files', error: '' });
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not add selected files');
    }
  };

  const addFolder = async () => {
    if (!selected) return;
    try {
      const result = await projectsApi.nativeFolder();
      if (!result.ok || !result.path) { setToast(result.error || 'Could not open folder dialog'); return; }
      setFolderChoice(result.path);
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not choose a folder');
    }
  };

  const startFolderIngestion = async (mode: 'copy' | 'link') => {
    if (!selected || !folderChoice) return;
    try {
      const result = await projectsApi.addFolder(selected.id, folderChoice, mode);
      if (!result.ok || typeof result.job_id !== 'string') {
        setToast(typeof result.error === 'string' ? result.error : 'Could not start folder upload');
        return;
      }
      setFolderChoice(null);
      setIngestionJob({
        id: result.job_id, status: 'queued', total: 0, completed: 0,
        current: 'Scanning folder', error: '',
      });
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not start folder upload');
    }
  };

  const removeKnowledge = async (item: KnowledgeItem) => {
    try {
      await projectsApi.removeKnowledge(item.id);
      setKnowledge((items) => items.filter((entry) => entry.id !== item.id));
      setToast('Knowledge item removed');
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not remove knowledge item');
    }
  };

  // ------------------------------------------------------------ Detail
  if (selected) {
    return (
      <div className="pj">
        <style>{css}</style>
        <div className="pj-wrap">
          <div className="pj-dhead">
            <button className="pj-btn ghost" type="button" onClick={() => setSelectedId(null)}>Back to projects</button>
            <div className="pj-controls">
              <button
                className="pj-btn"
                type="button"
                aria-pressed={selected.starred}
                onClick={() => void updateSelected({ starred: !selected.starred })}
              >
                <Star size={14} strokeWidth={1.75} className={selected.starred ? 'pj-star' : ''} />
                {selected.starred ? 'Starred' : 'Star'}
              </button>
              <button
                className="pj-btn danger"
                type="button"
                onClick={() => void deleteSelected()}
                aria-label={`Delete project ${selected.name}`}
              >
                <Trash2 size={14} strokeWidth={1.75} />
                Delete project
              </button>
              <button className="pj-btn primary" type="button" onClick={() => onOpenChat(selected.id)}>Start a chat</button>
            </div>
          </div>

          <div className="pj-dtitle">
            <span className="pj-mono">{initialOf(selected.name)}</span>
            <div>
              <h1>{selected.name}</h1>
              {selected.description && <p>{selected.description}</p>}
            </div>
          </div>

          <div className="pj-cols">
            <div className="pj-col">
              <section className="pj-sec">
                <h3 style={{ marginBottom: 12 }}>Chats</h3>
                <div className="pj-row">
                  <span>{selected.chat_count || 0} linked {selected.chat_count === 1 ? 'conversation' : 'conversations'}</span>
                  <button className="pj-btn sm" type="button" onClick={() => onOpenChat(selected.id)}>Open chat</button>
                </div>
                <input
                  className="pj-chatsearch"
                  aria-label="Search project conversations"
                  placeholder="Search project conversations"
                  value={chatQuery}
                  onChange={(event) => setChatQuery(event.target.value)}
                />
                {projectThreads
                  .filter((thread) => thread.title.toLowerCase().includes(chatQuery.trim().toLowerCase()))
                  .map((thread) => (
                    <div className="pj-chatrow" key={thread.id}>
                      <button type="button" onClick={() => onOpenChat(selected.id, thread.id)}>{thread.title}</button>
                      <button
                        className="pj-btn ghost sm"
                        type="button"
                        aria-label={`Rename ${thread.title}`}
                        onClick={async () => {
                          const title = window.prompt('Rename conversation', thread.title)?.trim();
                          if (!title) return;
                          await projectsApi.renameThread(thread.id, title);
                          setProjectThreads(await projectsApi.threads(selected.id));
                        }}
                      >Rename</button>
                      <button
                        className="pj-btn ghost danger icon sm"
                        type="button"
                        aria-label={`Delete ${thread.title}`}
                        onClick={async () => {
                          if (!window.confirm(`Delete “${thread.title}”? This cannot be undone.`)) return;
                          await api.assistant.deleteThread(thread.id);
                          await projectsApi.unlinkThread(selected.id, thread.id);
                          setProjectThreads(await projectsApi.threads(selected.id));
                          setToast('Conversation deleted');
                        }}
                      ><Trash2 size={13} strokeWidth={1.75} /></button>
                    </div>
                  ))}
                {!projectThreads.length && <p className="pj-blend">Project conversations will appear here.</p>}
              </section>

              <section className="pj-sec">
                <h3 style={{ marginBottom: 12 }}>Memory</h3>
                <textarea
                  className="pj-area"
                  aria-label="Project memory"
                  value={memory}
                  onChange={(event) => setMemory(event.target.value)}
                  placeholder="Facts Zeno should remember in this project"
                />
                <p className="pj-blend">Project memory gets 70% of the memory context; general memory gets 30%.</p>
                <details style={{ marginTop: 10 }}>
                  <summary className="pj-blend" style={{ cursor: 'pointer' }}>Auto-saved from project chats</summary>
                  <p className="pj-blend" style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>
                    {autoMemory || 'No project notes have been learned from chats yet.'}
                  </p>
                </details>
                <details style={{ marginTop: 8 }}>
                  <summary className="pj-blend" style={{ cursor: 'pointer' }}>Latest exchange for new chats</summary>
                  <p className="pj-blend" style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>
                    {recentProjectContext || 'A recent project exchange will appear here.'}
                  </p>
                </details>
                <button
                  className="pj-btn pj-save"
                  type="button"
                  onClick={async () => { await projectsApi.memorySet(selected.id, memory); setToast('Memory saved'); }}
                >
                  Save memory
                </button>
              </section>
            </div>

            <div className="pj-col">
              <section className="pj-sec">
                <div className="pj-sech">
                  <h3>Instructions</h3>
                  <button className="pj-btn sm" type="button" onClick={() => void updateSelected({ instructions })}>Save</button>
                </div>
                <textarea
                  className="pj-area"
                  aria-label="Project instructions"
                  value={instructions}
                  onChange={(event) => setInstructions(event.target.value)}
                  placeholder="How Zeno should behave in this project"
                />
              </section>

              <section className="pj-sec">
                <h3 style={{ marginBottom: 12 }}>Knowledge</h3>
                <div className="pj-cap"><div style={{ width: `${Math.min(100, tokensUsed / 1280)}%` }} /></div>
                <div className="pj-capt">{tokensUsed.toLocaleString()} estimated tokens</div>
                <div className="pj-adds">
                  <button className="pj-btn sm" type="button" onClick={addFiles}><Upload size={13} strokeWidth={1.75} /> Add files</button>
                  <button className="pj-btn sm" type="button" onClick={addFolder}><Link2 size={13} strokeWidth={1.75} /> Add folder</button>
                </div>
                {ingestionJob && (
                  <div role="status" aria-live="polite">
                    <div className="pj-row">
                      <span>{ingestionJob.status === 'completed' ? 'Upload complete' : ingestionJob.status === 'error' ? 'Upload failed' : `Uploading ${ingestionJob.current || 'files'}...`}</span>
                      <span>{ingestionJob.total > 0 ? `${ingestionJob.completed}/${ingestionJob.total}` : 'Scanning'}</span>
                    </div>
                    <div className="pj-progress">
                      <div style={{ width: `${ingestionJob.status === 'completed' ? 100 : ingestionJob.total ? Math.min(99, ingestionJob.completed / ingestionJob.total * 100) : ingestionJob.status === 'running' ? 8 : 0}%` }} />
                    </div>
                    {ingestionJob.status === 'error' && <p className="pj-blend" role="alert">{ingestionJob.error}</p>}
                  </div>
                )}
                {knowledge.map((item) => (
                  <div className="pj-krow" key={item.id}>
                    <button
                      className="pj-kname"
                      type="button"
                      title={item.name}
                      onClick={() => item.stored_path && onOpenFile(item.stored_path)}
                    >
                      {item.name}
                    </button>
                    <span className="pj-status">
                      <span className={`pj-dot ${item.status === 'ready' ? 'ready' : item.status === 'indexing' ? 'indexing' : item.status === 'error' ? 'error' : ''}`} />
                      {item.status}
                    </span>
                    <button
                      className="pj-btn ghost danger icon sm"
                      type="button"
                      aria-label={`Remove ${item.name}`}
                      onClick={() => void removeKnowledge(item)}
                    >
                      <Trash2 size={13} strokeWidth={1.75} />
                    </button>
                  </div>
                ))}
              </section>
            </div>
          </div>
        </div>
        {toast && <div role="status" className="pj-toast">{toast}</div>}
        {folderChoice && (
          <div className="pj-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setFolderChoice(null); }}>
            <div className="pj-dialog" role="dialog" aria-modal="true" aria-labelledby="folder-mode-title">
              <h2 id="folder-mode-title">Add folder to {selected.name}</h2>
              <p className="pj-hint">{folderChoice}</p>
              <p className="pj-hint">Copy snapshot keeps a read-only copy inside this project. Link live indexes the folder in place and can be synced later.</p>
              <div className="pj-actions">
                <button className="pj-btn" type="button" onClick={() => setFolderChoice(null)}>Cancel</button>
                <button className="pj-btn" type="button" onClick={() => void startFolderIngestion('link')}>Link live</button>
                <button className="pj-btn primary" type="button" onClick={() => void startFolderIngestion('copy')}>Copy snapshot</button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ------------------------------------------------------------ List
  return (
    <div className="pj">
      <style>{css}</style>
      <div className="pj-wrap">
        <div className="pj-head">
          <label className="pj-search">
            <Search size={14} strokeWidth={1.75} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search projects"
              aria-label="Search projects"
            />
          </label>
          <div className="pj-controls">
            <div className="pj-seg">
              <button type="button" className={view === 'grid' ? 'active' : ''} aria-label="Grid view" onClick={() => { setView('grid'); localStorage.setItem('zeno-project-view', 'grid'); }}><Grid2X2 size={15} strokeWidth={1.75} /></button>
              <button type="button" className={view === 'list' ? 'active' : ''} aria-label="List view" onClick={() => { setView('list'); localStorage.setItem('zeno-project-view', 'list'); }}><List size={15} strokeWidth={1.75} /></button>
            </div>
            <button className="pj-btn primary" type="button" onClick={() => setDialog(true)}><Plus size={15} strokeWidth={2} /> New project</button>
          </div>
        </div>

        <div className="pj-tabs" role="tablist" aria-label="Filter projects">
          {(['all', 'starred', 'archived'] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={filter === item}
              className={`pj-tab ${filter === item ? 'active' : ''}`}
              onClick={() => setFilter(item)}
            >
              {item[0].toUpperCase() + item.slice(1)}
            </button>
          ))}
          <select
            className="pj-sort"
            aria-label="Sort projects"
            value={sort}
            onChange={(event) => setSort(event.target.value as 'recent' | 'name' | 'created')}
          >
            <option value="recent">Recent</option>
            <option value="name">Name</option>
            <option value="created">Created</option>
          </select>
        </div>

        {loading ? (
          <div className="pj-loading" role="status"><span className="pj-dot live" />Loading projects</div>
        ) : projects.length === 0 ? (
          <div className="pj-empty">
            {filter === 'all' && !query.trim() ? (
              <>
                <h2>Start your first project</h2>
                <p>A project keeps instructions, knowledge and chats for one piece of work together.</p>
                <button className="pj-btn primary" type="button" onClick={() => setDialog(true)}>Create a project</button>
                <div className="pj-starts">
                  <div className="pj-startsh">Or begin from a template</div>
                  {['Coding', 'Research', 'Writing', 'Study'].map((item) => (
                    <button
                      key={item}
                      type="button"
                      className="pj-start"
                      onClick={() => { setTemplate(item); setDialog(true); }}
                    >
                      <span className="pj-startn">{item}</span>
                      <span className="pj-startd">{templates[item]}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <h2>
                  {query.trim()
                    ? `No projects match “${query.trim()}”.`
                    : filter === 'starred'
                      ? 'No starred projects.'
                      : 'Nothing archived.'}
                </h2>
              </>
            )}
          </div>
        ) : (
          <div className={`pj-grid ${view === 'list' ? 'list' : ''}`}>
            {projects.map((project) => (
              <button className="pj-tile" type="button" key={project.id} onClick={() => setSelectedId(project.id)}>
                <span className="pj-mono">{initialOf(project.name)}</span>
                <span className="pj-body">
                  <span className="pj-name">
                    <span>{project.name}</span>
                    {project.starred && <Star size={13} strokeWidth={1.75} className="pj-star" aria-label="Starred" />}
                  </span>
                  <span className="pj-desc">{project.description || 'No description'}</span>
                </span>
                <span className="pj-meta">
                  <span>{project.knowledge_count || 0} knowledge</span>
                  <span>{project.chat_count || 0} chats</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {dialog && (
        <div className="pj-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDialog(false); }}>
          <div className="pj-dialog" role="dialog" aria-modal="true" aria-labelledby="new-project-title">
            <h2 id="new-project-title">New project</h2>
            <div className="pj-field">
              <label htmlFor="pj-name">Name</label>
              <input
                id="pj-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') void createProject(); }}
                placeholder="Project name"
                autoFocus
              />
            </div>
            <div className="pj-field">
              <label htmlFor="pj-desc">Description</label>
              <textarea
                id="pj-desc"
                className="pj-area"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What is this project for?"
              />
            </div>
            <div>
              <span className="pj-lab">Starting point</span>
              <div className="pj-tpls">
                {Object.keys(templates).map((item) => (
                  <button
                    type="button"
                    key={item}
                    aria-pressed={template === item}
                    className={`pj-tpl ${template === item ? 'active' : ''}`}
                    onClick={() => setTemplate(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
              {templates[template] && <p className="pj-hint">{templates[template]}</p>}
            </div>
            <div className="pj-actions">
              <button className="pj-btn" type="button" onClick={() => setDialog(false)}>Cancel</button>
              <button className="pj-btn primary" type="button" onClick={() => void createProject()} disabled={!name.trim()}>Create</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div role="status" className="pj-toast">{toast}</div>}
    </div>
  );
};