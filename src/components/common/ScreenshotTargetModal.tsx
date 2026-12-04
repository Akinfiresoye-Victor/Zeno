import React, { useState, useEffect, useRef } from 'react';
import { ScreenTarget } from '../../types';
import { api } from '../../services/api';

interface ScreenshotTargetModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectTarget: (target: ScreenTarget) => Promise<void>;
  isCapturing?: boolean;
}

const css = `
.shot { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(0,0,0,.72); color: var(--text); font: 400 14px/21px 'Hanken Grotesk Variable', 'Hanken Grotesk', 'Segoe UI', sans-serif; }
.shot-sheet { display: flex; flex-direction: column; width: 100%; max-width: 560px; max-height: 85vh; overflow: hidden; background: var(--bg); border: 1px solid var(--line-strong); border-radius: 14px; outline: none; }
.shot-head, .shot-foot { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; }
.shot-head h2 { margin: 0; font: 700 22px/28px 'Bricolage Grotesque Variable', 'Bricolage Grotesque', 'Segoe UI', sans-serif; font-variation-settings: 'wdth' 82; }
.shot-foot { border-top: 1px solid var(--line); color: var(--text-2); font-size: 12px; font-variant-numeric: tabular-nums; }
.shot-search { box-sizing: border-box; width: calc(100% - 32px); height: 36px; margin: 0 16px; border: 0; border-bottom: 1px solid var(--line); background: transparent; color: var(--text); font: inherit; }
.shot-search:focus { border-bottom-color: var(--line-strong); }
.shot-search::placeholder { color: var(--text-3); }
.shot-tabs { display: flex; gap: 16px; padding: 8px 16px 0; border-bottom: 1px solid var(--line); }
.shot-tabs button { padding: 6px 0; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--text-2); font: inherit; cursor: pointer; }
.shot-tabs button[aria-pressed='true'] { border-bottom-color: var(--text); color: var(--text); }
.shot-list { flex: 1; min-height: 200px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.shot-row { display: flex; width: 100%; align-items: center; gap: 12px; padding: 12px 16px; border: 0; border-bottom: 1px solid var(--line); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.shot-row:hover:not(:disabled) { background: var(--surface-2); }
.shot-row:disabled { cursor: default; }
.shot-row svg { flex-shrink: 0; color: var(--text-2); }
.shot-info { flex: 1; min-width: 0; }
.shot-info span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.shot-info span + span, .shot-action { color: var(--text-2); font-size: 12px; }
.shot-note { margin: 0; padding: 24px 16px; color: var(--text-2); }
.shot-error { margin: 0; padding: 8px 16px; border-left: 2px solid #FF2E7E; background: var(--surface-1); }
.shot-btn { height: 36px; padding: 0 14px; border: 1px solid var(--line-strong); border-radius: 6px; background: transparent; color: var(--text); font: inherit; font-weight: 600; cursor: pointer; }
.shot-btn:hover:not(:disabled) { background: var(--surface-2); }
.shot-btn:disabled { color: var(--text-3); cursor: default; }
.shot button:focus-visible, .shot-search:focus-visible { outline: 2px solid var(--text); outline-offset: -2px; }
`;

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'browser_tab', label: 'Browser tabs' },
  { id: 'app_window', label: 'App windows' },
  { id: 'display', label: 'Displays' },
] as const;

const ICON_PATHS: Record<string, string> = {
  display: 'M2 3h16v11H2zM7 17h6M10 14v3',
  browser_tab: 'M10 2a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM2 10h16M10 2l-3 4v8l3 4 3-4V6z',
  app_window: 'M2 4h16v12H2zM2 8h16',
};

export const ScreenshotTargetModal: React.FC<ScreenshotTargetModalProps> = ({
  isOpen,
  onClose,
  onSelectTarget,
  isCapturing = false,
}) => {
  const [targets, setTargets] = useState<ScreenTarget[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<'all' | 'display' | 'browser_tab' | 'app_window'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [capturingId, setCapturingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const busy = isCapturing || capturingId !== null;

  const loadTargets = async () => {
    setIsLoading(true);
    setError('');
    try {
      const list = await api.screen.getTargets();
      setTargets(list);
    } catch (err) {
      console.error('Failed to load screen targets:', err);
      setError('Could not list open windows. Select Refresh to try again.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    loadTargets();
    setSearchQuery('');
    setCapturingId(null);
    searchRef.current?.focus();
    return () => previous?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const filteredTargets = targets.filter((t) => {
    const matchesCategory = selectedCategory === 'all' || t.type === selectedCategory;
    const matchesQuery =
      !searchQuery ||
      t.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.description.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesQuery;
  });

  const handleCapture = async (target: ScreenTarget) => {
    if (busy) return;
    setCapturingId(target.id);
    setError('');
    try {
      await onSelectTarget(target);
      onClose();
    } catch (err) {
      console.error('Failed to capture target:', err);
      setError(`Could not capture ${target.name}. Check that it is still open, then try again.`);
    } finally {
      setCapturingId(null);
    }
  };

  return (
    <div
      className="shot"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <style>{css}</style>
      <div className="shot-sheet" role="dialog" aria-modal="true" aria-labelledby="shot-title">
        <div className="shot-head">
          <h2 id="shot-title">Capture a screen or window</h2>
          <button type="button" className="shot-btn" onClick={loadTargets} disabled={isLoading || busy}>
            Refresh
          </button>
        </div>

        <input
          ref={searchRef}
          type="text"
          className="shot-search"
          aria-label="Search windows, tabs and displays"
          placeholder="Search windows, tabs and displays"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />

        <div className="shot-tabs">
          {CATEGORIES.map((cat) => (
            <button key={cat.id} type="button" aria-pressed={selectedCategory === cat.id} onClick={() => setSelectedCategory(cat.id)}>
              {cat.label}
            </button>
          ))}
        </div>

        {error && <p className="shot-error" role="alert">{error}</p>}

        {isLoading ? (
          <div className="shot-list" role="status">
            <p className="shot-note">Looking for open windows and tabs</p>
          </div>
        ) : filteredTargets.length === 0 ? (
          <div className="shot-list">
            <p className="shot-note">Nothing matches. Clear the search or refresh the list.</p>
          </div>
        ) : (
          <ul className="shot-list">
            {filteredTargets.map((target) => (
              <li key={target.id}>
                <button type="button" className="shot-row" disabled={busy} onClick={() => handleCapture(target)}>
                  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" aria-hidden="true">
                    <path d={ICON_PATHS[target.type] ?? ICON_PATHS.app_window} />
                  </svg>
                  <span className="shot-info">
                    <span>{target.name}</span>
                    <span>{target.description}</span>
                  </span>
                  <span className="shot-action">{capturingId === target.id ? 'Capturing' : 'Capture'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="shot-foot">
          <span>{filteredTargets.length} {filteredTargets.length === 1 ? 'target' : 'targets'}</span>
          <button type="button" className="shot-btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};