import { useEffect, useState } from 'react';
import { api } from '../../services/api';

type TurnMetrics = {
  attach_extract_ms: number;
  prompt_build_ms: number;
  retrieval_ms: number;
  time_to_first_token_ms: number | null;
  total_ms: number;
  prompt_tokens: number;
  tools_sent: number;
  model_round_trips: number;
  cache: string;
};

const formatMs = (value: number | null) => value === null ? 'n/a' : `${Math.round(value)} ms`;

export function UltraTimingOverlay({ isUltra }: { isUltra: boolean }) {
  const [visible, setVisible] = useState(false);
  const [metrics, setMetrics] = useState<TurnMetrics | null>(null);

  useEffect(() => {
    if (!import.meta.env.DEV || !isUltra) {
      setVisible(false);
      void api.assistant.setTimingOverlayVisible(false);
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        setVisible((current) => {
          const next = !current;
          void api.assistant.setTimingOverlayVisible(next);
          return next;
        });
      }
    };
    const handleMetrics = (event: Event) => {
      setMetrics((event as CustomEvent<TurnMetrics>).detail);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('zeno:ultra-timing', handleMetrics);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('zeno:ultra-timing', handleMetrics);
      void api.assistant.setTimingOverlayVisible(false);
    };
  }, [isUltra]);

  if (!import.meta.env.DEV || !isUltra || !visible) return null;

  const rows: [string, string][] = metrics ? [
    ['Attach / extract', formatMs(metrics.attach_extract_ms)],
    ['Prompt build', formatMs(metrics.prompt_build_ms)],
    ['Retrieval', formatMs(metrics.retrieval_ms)],
    ['Time to first token', formatMs(metrics.time_to_first_token_ms)],
    ['Total', formatMs(metrics.total_ms)],
    ['Prompt tokens', String(metrics.prompt_tokens)],
    ['Tools sent', String(metrics.tools_sent)],
    ['Model round trips', String(metrics.model_round_trips)],
    ['Prompt cache', metrics.cache],
  ] : [];

  return (
    <aside
      aria-label="Ultra timing diagnostics"
      style={{
        position: 'fixed',
        zIndex: 10000,
        top: 12,
        right: 12,
        width: 280,
        padding: 12,
        border: '1px solid rgba(255,255,255,.2)',
        borderRadius: 8,
        background: 'rgba(10,10,12,.94)',
        color: '#f4f4f5',
        boxShadow: '0 8px 32px rgba(0,0,0,.4)',
        font: '12px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace',
      }}
    >
      <header style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, fontWeight: 700 }}>
        <span>Ultra timing · last turn</span>
        <button type="button" onClick={() => {
          setVisible(false);
          void api.assistant.setTimingOverlayVisible(false);
        }} aria-label="Close timing overlay">×</button>
      </header>
      {rows.length ? rows.map(([label, value]) => (
        <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
          <span style={{ color: '#a1a1aa' }}>{label}</span>
          <span>{value}</span>
        </div>
      )) : <div style={{ color: '#a1a1aa' }}>Waiting for the next turn…</div>}
      <footer style={{ marginTop: 8, color: '#71717a' }}>Ctrl+Shift+P to toggle</footer>
    </aside>
  );
}
