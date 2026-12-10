import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import {
  OllamaInstallJobStatus,
  OllamaInstallReadiness,
  OllamaModelInfo,
  OllamaScanResult,
} from '../../types';
import { api } from '../../services/api';
import { PerformanceMode, setPerformanceMode } from '../../ui/lite';
import { mascotBus } from '../../mascot/bus';

interface OllamaSetupPanelProps {
  activeModel: string;
  ollamaHost: string;
  autoOptimize: boolean;
  scanResult: OllamaScanResult | null;
  onScanComplete: (result: OllamaScanResult) => void;
  onSelectModel: (modelWithPrefix: string) => Promise<void>;
  onChangeHost: (host: string) => void;
  onToggleAutoOptimize: (enabled: boolean) => void;
  isModelLocked?: boolean;
  onAskZenoHelp?: (prompt: string) => void;
}

/* ──────────────────────────────────────────────────────────────
   Design tokens (all colours come from the existing CSS variables
   so every theme keeps working)
   ────────────────────────────────────────────────────────────── */
const COLOR = {
  good: '#22c55e',
  warn: '#f59e0b',
  bad: '#ef4444',
  accent: 'var(--accent, #84cc16)',
};

const MONO = 'JetBrains Mono, monospace';

const tint = (hex: string, alpha: number) => {
  // hex like #22c55e -> rgba
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

const S: Record<string, React.CSSProperties> = {
  stack: { display: 'flex', flexDirection: 'column', gap: 14 },
  panel: {
    padding: '14px 16px',
    borderRadius: 12,
    border: '1px solid var(--line)',
    background: 'var(--bg)',
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '10px 12px',
    borderRadius: 10,
    border: '1px solid var(--line)',
    background: 'var(--surface-1)',
  },
  headRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  title: { display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13 },
  btnInner: { display: 'inline-flex', alignItems: 'center', gap: 6 },
  small: { fontSize: 12 },
  tiny: { fontSize: 11 },
};

const getTagColor = (status?: string) =>
  status === 'optimal' ? COLOR.good : status === 'tight' ? COLOR.warn : COLOR.bad;

const getTagLabel = (status?: string) =>
  status === 'optimal' ? 'Optimal' : status === 'tight' ? 'Tight fit' : 'Too heavy';

const getScoreColor = (score: number) =>
  score >= 70 ? COLOR.good : score >= 40 ? COLOR.warn : COLOR.bad;

const toGb = (bytes: number) => (bytes / 1024 ** 3).toFixed(2);

/* ──────────────────────────────────────────────────────────────
   Small presentational helpers
   ────────────────────────────────────────────────────────────── */
const Pill: React.FC<{
  color?: string;
  mono?: boolean;
  title?: string;
  children: React.ReactNode;
}> = ({ color, mono, title, children }) => (
  <span
    title={title}
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      fontSize: 11,
      fontWeight: 600,
      lineHeight: 1.5,
      padding: '1px 8px',
      borderRadius: 999,
      whiteSpace: 'nowrap',
      border: `1px solid ${color || 'var(--line)'}`,
      color: color || 'var(--text-2)',
      background: color ? tint(color.startsWith('#') ? color : COLOR.good, 0.08) : 'var(--surface-1)',
      fontFamily: mono ? MONO : undefined,
    }}
  >
    {children}
  </span>
);

const Meter: React.FC<{
  value: number | null;
  color?: string;
  height?: number;
  label: string;
}> = ({ value, color = COLOR.accent, height = 6, label }) => {
  const pct = value === null ? 25 : Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(pct)}
      style={{
        height,
        borderRadius: 999,
        background: 'var(--surface-2, rgba(255,255,255,0.08))',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          width: `${Math.max(3, pct)}%`,
          height: '100%',
          borderRadius: 999,
          background: color,
          transition: 'width 240ms ease',
        }}
      />
    </div>
  );
};

const PanelTitle: React.FC<{
  icon: React.ReactNode;
  title: string;
  hint?: string;
  aside?: React.ReactNode;
}> = ({ icon, title, hint, aside }) => (
  <div style={S.headRow}>
    <div style={{ minWidth: 0 }}>
      <div style={S.title}>
        {icon}
        {title}
      </div>
      {hint && (
        <p className="set-help" style={{ ...S.tiny, marginTop: 2 }}>
          {hint}
        </p>
      )}
    </div>
    {aside}
  </div>
);

const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div
    style={{
      padding: '8px 10px',
      borderRadius: 8,
      border: '1px solid var(--line)',
      background: 'var(--surface-1)',
      minWidth: 0,
    }}
  >
    <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{label}</div>
    <div
      style={{
        fontSize: 12,
        fontWeight: 600,
        color: 'var(--text)',
        marginTop: 2,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}
      title={typeof value === 'string' ? value : undefined}
    >
      {value}
    </div>
  </div>
);

/** One model suggestion row, reused by the warning card, the empty state and the catalog. */
const RecommendationRow: React.FC<{
  name: string;
  score?: number;
  status?: string;
  meta?: string;
  description?: string;
  action: React.ReactNode;
}> = ({ name, score, status, meta, description, action }) => (
  <div style={S.row}>
    <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, fontWeight: 600 }}>
        <code>{name}</code>
        {typeof score === 'number' && (
          <Pill mono color={getScoreColor(score)} title="Performance score for your hardware">
            {score}%
          </Pill>
        )}
        {status && <Pill color={getTagColor(status)}>{getTagLabel(status)}</Pill>}
      </div>
      {meta && <div style={{ fontSize: 11, color: 'var(--text-2)' }}>{meta}</div>}
      {description && (
        <div className="set-help" style={S.tiny}>
          {description}
        </div>
      )}
    </div>
    <div style={{ flexShrink: 0 }}>{action}</div>
  </div>
);

/* ──────────────────────────────────────────────────────────────
   Component
   ────────────────────────────────────────────────────────────── */
export const OllamaSetupPanel: React.FC<OllamaSetupPanelProps> = ({
  activeModel,
  ollamaHost,
  autoOptimize,
  scanResult,
  onScanComplete,
  onSelectModel,
  onChangeHost,
  onToggleAutoOptimize,
  isModelLocked = false,
  onAskZenoHelp,
}) => {
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanStage, setScanStage] = useState('');
  const [scanError, setScanError] = useState('');
  const [isStartingService, setIsStartingService] = useState(false);
  const [pullingModel, setPullingModel] = useState<string | null>(null);
  const [pullStatus, setPullStatus] = useState('');
  const [pullPercent, setPullPercent] = useState<number | null>(null);
  const [checkingModel, setCheckingModel] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<OllamaInstallReadiness | null>(null);
  const [installJob, setInstallJob] = useState<OllamaInstallJobStatus | null>(null);
  const [customPullName, setCustomPullName] = useState('');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [acknowledgedHeavyModel, setAcknowledgedHeavyModel] = useState<string | null>(null);
  const [showOtherModels, setShowOtherModels] = useState(false);
  const hasAttemptedInitialScanRef = useRef(false);

  useEffect(() => {
    const w = window as any;
    w.__onOllamaProgress = (evt: { percent?: number; stage?: string }) => {
      if (typeof evt?.percent === 'number') setScanProgress(evt.percent);
      if (evt?.stage) setScanStage(evt.stage);
    };
    w.__onOllamaPullProgress = (evt: { model?: string; status?: string; percent?: number | null }) => {
      if (evt?.status) setPullStatus(evt.status);
      if (typeof evt?.percent === 'number') setPullPercent(evt.percent);
    };
    return () => {
      delete w.__onOllamaProgress;
      delete w.__onOllamaPullProgress;
    };
  }, []);

  // Escape closes the confirmation dialog (but never an install in progress)
  useEffect(() => {
    if (!pendingConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingConfirm(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingConfirm]);

  const runConnectAndScan = useCallback(async () => {
    setIsScanning(true);
    setScanError('');
    setScanProgress(8);
    setScanStage('Initializing Ollama connection & hardware scan...');
    try {
      const res = await api.ollama.connectAndScan({
        host: ollamaHost,
        model: activeModel,
        autoOptimize,
      });
      setScanProgress(100);
      setScanStage(res.status.running ? 'Connected & calibrated.' : 'Scan complete.');
      onScanComplete(res);
      if (autoOptimize && res.optimization?.recommended_perf_mode) {
        const mode = res.optimization.recommended_perf_mode as PerformanceMode;
        setPerformanceMode(mode);
        await api.ollama.applyOptimization(mode).catch(() => {});
        mascotBus.emit({ type: 'lite_toggled', enabled: mode === 'low' || mode === 'medium' });
      }
    } catch (err: any) {
      setScanError(err?.message || 'Could not scan Ollama connection.');
    } finally {
      setIsScanning(false);
    }
  }, [ollamaHost, activeModel, autoOptimize, onScanComplete]);

  // Auto-run scan at most once on first mount if we don't have a scanResult yet
  useEffect(() => {
    if (hasAttemptedInitialScanRef.current) return;
    if (!scanResult && !isScanning) {
      hasAttemptedInitialScanRef.current = true;
      void runConnectAndScan();
    }
  }, [scanResult, isScanning, runConnectAndScan]);

  const handleStartService = async () => {
    setIsStartingService(true);
    setScanError('');
    try {
      const res = await api.ollama.startService(ollamaHost);
      if (!res.ok) {
        setScanError(res.error || 'Could not start Ollama service.');
      } else {
        await runConnectAndScan();
      }
    } catch (err: any) {
      setScanError(err?.message || 'Failed to start Ollama.');
    } finally {
      setIsStartingService(false);
    }
  };

  const handlePullModel = async (modelName: string) => {
    const clean = modelName.trim();
    if (!clean || checkingModel || installJob?.status === 'downloading' || installJob?.status === 'needs_confirm') return;
    setCheckingModel(clean);
    setScanError('');
    setPendingConfirm(null);
    try {
      const readiness = await api.ollama.checkInstallReadiness(clean, ollamaHost);
      if (!readiness.can_install) {
        setScanError(readiness.error || `Cannot install ${clean}.`);
        return;
      }
      setPendingConfirm(readiness);
    } catch (err: any) {
      setScanError(err?.message || `Could not verify ${clean} with Ollama.`);
    } finally {
      setCheckingModel(null);
    }
  };

  const handleConfirmInstall = async () => {
    const targetModel = pendingConfirm?.model;
    if (!targetModel) return;
    setPendingConfirm(null);
    setScanError('');
    setPullingModel(targetModel);
    try {
      const job = await api.ollama.startModelInstall(targetModel, ollamaHost);
      if (!job.ok) {
        setScanError(job.error || `Could not start download for ${targetModel}.`);
        setPullingModel(null);
        return;
      }
      setInstallJob(job);
      setCustomPullName('');
    } catch (err: any) {
      setScanError(err?.message || `Could not start download for ${targetModel}.`);
      setPullingModel(null);
    }
  };

  const handleStartAppInstall = async () => {
    setScanError('');
    try {
      const job = await api.ollama.startAppInstall();
      if (!job.ok) {
        setScanError(job.error || 'Could not start Ollama installer.');
        return;
      }
      setInstallJob(job);
    } catch (err: any) {
      setScanError(err?.message || 'Could not start Ollama installer.');
    }
  };

  const handleRespondPrompt = async (answer: string) => {
    if (!installJob) return;
    try {
      const updated = await api.ollama.respondInstallPrompt(installJob.job_id, answer);
      setInstallJob(updated);
    } catch (err: any) {
      setScanError(err?.message || 'Could not send response.');
    }
  };

  const handleCancelInstall = async () => {
    if (!installJob) return;
    try {
      const updated = await api.ollama.cancelInstall(installJob.job_id);
      setInstallJob(updated);
      setPullingModel(null);
    } catch {}
  };

  // Poll active background install job (model pull or Ollama app install) inside ZenoThistle
  const activeJobId = installJob?.job_id || '';
  const activeJobStatus = installJob?.status || '';
  useEffect(() => {
    if (!activeJobId) return;
    const isActive =
      activeJobStatus === 'checking' ||
      activeJobStatus === 'needs_confirm' ||
      activeJobStatus === 'downloading' ||
      activeJobStatus === 'verifying';
    if (!isActive) return;

    const timer = window.setInterval(async () => {
      try {
        const next = await api.ollama.getInstallStatus(activeJobId);
        if (!next?.ok) return;
        setInstallJob(next);
        setPullStatus(next.stage);
        setPullPercent(next.percent);
        if (next.status === 'done') {
          setPullingModel(null);
          await runConnectAndScan();
          if (next.kind === 'model' && next.target) {
            await onSelectModel(`ollama:${next.target}`);
          }
        } else if (next.status === 'error' || next.status === 'cancelled') {
          setPullingModel(null);
          if (next.error) setScanError(next.error);
        }
      } catch {}
    }, 500);

    return () => window.clearInterval(timer);
  }, [activeJobId, activeJobStatus, runConnectAndScan, onSelectModel]);

  const handleSelectInstalledModel = async (model: OllamaModelInfo) => {
    const fullId = `ollama:${model.name}`;
    setAcknowledgedHeavyModel(null);
    await onSelectModel(fullId);
    try {
      const updated = await api.ollama.getOptimization({
        model: fullId,
        host: ollamaHost,
        autoOptimize,
      });
      if (scanResult && updated?.optimization) {
        onScanComplete({
          ...scanResult,
          activeModel: fullId,
          optimization: updated.optimization,
        });
        if (autoOptimize && updated.optimization.recommended_perf_mode) {
          const mode = updated.optimization.recommended_perf_mode as PerformanceMode;
          setPerformanceMode(mode);
          await api.ollama.applyOptimization(mode).catch(() => {});
          if (updated.optimization.app_tweaks) {
            await api.settings.saveSettings({
              maxOutputTokens: updated.optimization.app_tweaks.max_output_tokens,
              maxFileReadChars: updated.optimization.app_tweaks.max_file_read_chars,
            }).catch(() => {});
          }
        }
      }
    } catch {
      // Ignore secondary optimization refresh errors
    }
  };

  const copyCommand = (cmd: string) => {
    if (!cmd) return;
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedCmd(cmd);
    window.setTimeout(() => setCopiedCmd(null), 2000);
  };

  const cleanActive = activeModel.startsWith('ollama:') ? activeModel.slice(7) : activeModel;
  const activeModelObj = scanResult?.models.find((m) => m.name === cleanActive) || null;
  const activeCompat = activeModelObj?.compatibility;
  const showHeavyWarning =
    activeCompat &&
    (activeCompat.status === 'too_heavy' || activeCompat.status === 'tight') &&
    acknowledgedHeavyModel !== cleanActive;

  const installBusy =
    installJob?.status === 'downloading' ||
    installJob?.status === 'needs_confirm' ||
    installJob?.status === 'checking' ||
    installJob?.status === 'verifying';

  // Connection summary shown next to the host field
  const connection = !scanResult
    ? { color: 'var(--text-3)', text: isScanning ? 'Checking…' : 'Not checked yet' }
    : !scanResult.status.installed
    ? { color: COLOR.bad, text: 'Ollama not installed' }
    : !scanResult.status.running
    ? { color: COLOR.warn, text: 'Installed, service stopped' }
    : {
        color: COLOR.good,
        text: scanResult.status.version ? `Running · v${scanResult.status.version}` : 'Running',
      };

  const pullButtonLabel = (name: string, idle: string) =>
    checkingModel === name ? 'Checking…' : pullingModel === name ? 'Pulling…' : idle;

  return (
    <div style={{ ...S.stack, marginTop: 14 }}>
      {/* ───────── Connection toolbar ───────── */}
      <div style={S.stack}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="set-field" style={{ flex: 1, minWidth: 180, marginTop: 0 }}>
            <input
              type="text"
              className="set-input"
              aria-label="Ollama Host URL"
              value={ollamaHost}
              onChange={(e) => onChangeHost(e.target.value)}
              placeholder="http://127.0.0.1:11434"
              spellCheck={false}
            />
          </div>
          <button
            type="button"
            className="set-btn set-btn-primary"
            onClick={() => void runConnectAndScan()}
            disabled={isScanning}
            style={S.btnInner}
          >
            {isScanning ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                Scanning...
              </>
            ) : (
              <>
                <RefreshCw size={13} />
                {scanResult?.status.running ? 'Re-scan & Calibrate' : 'Connect with Ollama'}
              </>
            )}
          </button>
        </div>
        <div
          role="status"
          style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-2)' }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: connection.color,
              boxShadow: scanResult?.status.running ? `0 0 0 3px ${tint(COLOR.good, 0.18)}` : undefined,
            }}
          />
          <span>{connection.text}</span>
        </div>
      </div>

      {/* ───────── Scan progress ───────── */}
      {isScanning && (
        <div style={{ ...S.panel, gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
            <span style={{ fontWeight: 600, color: 'var(--text)' }}>{scanStage || 'Connecting to Ollama...'}</span>
            <span style={{ fontFamily: MONO, color: 'var(--text-2)' }}>{scanProgress}%</span>
          </div>
          <Meter value={scanProgress} label="Scan progress" />
          <p className="set-help" style={S.small}>
            First-time connection may take a little longer while ZenoThistle scans your hardware specs,
            inspects installed models, and optimizes Ollama for your machine.
          </p>
        </div>
      )}

      {scanError && (
        <div
          role="alert"
          style={{
            padding: '10px 12px',
            borderRadius: 10,
            border: `1px solid ${tint(COLOR.bad, 0.45)}`,
            background: tint(COLOR.bad, 0.08),
            color: 'var(--text)',
            fontSize: 13,
            display: 'flex',
            gap: 8,
            alignItems: 'flex-start',
          }}
        >
          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2, color: COLOR.bad }} />
          <span>{scanError}</span>
        </div>
      )}

      {/* ───────── Modal: install confirmation + live progress ───────── */}
      {(pendingConfirm || installJob) && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 70,
            background: 'rgba(0, 0, 0, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Ollama installation"
            style={{
              width: '100%',
              maxWidth: 500,
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '20px 22px',
              borderRadius: 16,
              border: '1px solid var(--line-strong, var(--line))',
              background: 'var(--surface-1, #141414)',
              boxShadow: '0 24px 64px rgba(0,0,0,0.65)',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {pendingConfirm && (
              <>
                <div style={S.headRow}>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>
                    Install <code>{pendingConfirm.model}</code>?
                  </div>
                  {pendingConfirm.compatibility && (
                    <Pill mono color={getScoreColor(pendingConfirm.compatibility.score)}>
                      Score {pendingConfirm.compatibility.score}% · {getTagLabel(pendingConfirm.compatibility.status)}
                    </Pill>
                  )}
                </div>
                {pendingConfirm.already_installed && (
                  <div
                    style={{
                      fontSize: 12,
                      color: COLOR.warn,
                      fontWeight: 600,
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: tint(COLOR.warn, 0.08),
                      border: `1px solid ${tint(COLOR.warn, 0.4)}`,
                    }}
                  >
                    This model is already installed. Confirming will re-verify and update it.
                  </div>
                )}
                <p className="set-help" style={{ fontSize: 13, lineHeight: 1.5 }}>
                  {pendingConfirm.confirmation_reason}
                </p>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" className="set-btn set-btn-ghost" onClick={() => setPendingConfirm(null)}>
                    No, Cancel
                  </button>
                  <button
                    type="button"
                    className="set-btn set-btn-primary"
                    style={S.btnInner}
                    onClick={() => void handleConfirmInstall()}
                  >
                    <Download size={13} />
                    Yes, Install {pendingConfirm.model}
                  </button>
                </div>
              </>
            )}

            {!pendingConfirm && installJob && (
              <>
                <div style={S.headRow}>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>
                    {installJob.kind === 'app' ? 'Installing Ollama' : `Installing ${installJob.target}`}
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 700, fontFamily: MONO, color: 'var(--text-2)' }}>
                    {installJob.percent}%
                  </span>
                </div>

                <Meter
                  value={installJob.percent}
                  height={8}
                  label="Install progress"
                  color={
                    installJob.status === 'error'
                      ? COLOR.bad
                      : installJob.status === 'done'
                      ? COLOR.good
                      : COLOR.accent
                  }
                />

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-2)', gap: 8 }}>
                  <span>{installJob.stage}</span>
                  {installJob.total_bytes > 0 && (
                    <span style={{ fontFamily: MONO, whiteSpace: 'nowrap' }}>
                      {toGb(installJob.completed_bytes)} / {toGb(installJob.total_bytes)} GB
                    </span>
                  )}
                </div>

                {installJob.error && (
                  <div
                    role="alert"
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: `1px solid ${tint(COLOR.bad, 0.45)}`,
                      background: tint(COLOR.bad, 0.08),
                      fontSize: 12,
                    }}
                  >
                    {installJob.error}
                  </div>
                )}

                {installJob.prompt && (
                  <div
                    role="alert"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: `1px solid ${tint(COLOR.warn, 0.55)}`,
                      background: tint(COLOR.warn, 0.08),
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 600 }}>{installJob.prompt.message}</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {installJob.prompt.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={opt.toLowerCase().startsWith('y') ? 'set-btn set-btn-primary' : 'set-btn set-btn-ghost'}
                          onClick={() => void handleRespondPrompt(opt)}
                          style={{ fontSize: 12, padding: '5px 14px', height: 'auto' }}
                        >
                          {opt.toUpperCase() === 'Y' ? 'Yes' : opt.toUpperCase() === 'N' ? 'No' : opt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {installJob.logs.length > 0 && (
                  <div
                    style={{
                      maxHeight: 120,
                      overflowY: 'auto',
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: 'var(--bg)',
                      border: '1px solid var(--line)',
                      fontFamily: MONO,
                      fontSize: 11,
                      color: 'var(--text-2)',
                    }}
                  >
                    {installJob.logs.slice(-10).map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  {installBusy ? (
                    <button type="button" className="set-btn set-btn-ghost" onClick={() => void handleCancelInstall()}>
                      Cancel Download
                    </button>
                  ) : (
                    <button type="button" className="set-btn set-btn-primary" onClick={() => setInstallJob(null)}>
                      Done
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ───────── Hardware summary ───────── */}
      {scanResult?.specs && (
        <div style={S.panel}>
          <PanelTitle
            icon={<Cpu size={15} />}
            title={`System scan: ${scanResult.specs.tier_label}`}
            hint={scanResult.specs.tier_summary}
            aside={
              <Pill>
                {scanResult.specs.ram_total_gb} GB RAM ·{' '}
                {scanResult.specs.gpu_vram_gb > 0 ? `${scanResult.specs.gpu_vram_gb} GB VRAM` : 'CPU Mode'}
              </Pill>
            }
          />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
            <Stat
              label="CPU"
              value={`${scanResult.specs.cpu_cores_physical}C / ${scanResult.specs.cpu_cores_logical}T`}
            />
            <Stat label="Free RAM" value={`${scanResult.specs.ram_available_gb} GB`} />
            <Stat label="GPU" value={scanResult.specs.gpu_name} />
            <Stat label="Disk free" value={`${scanResult.specs.disk_free_gb} GB`} />
          </div>
        </div>
      )}

      {/* ───────── Case 1: Ollama NOT installed ───────── */}
      {scanResult && !scanResult.status.installed && (
        <div style={S.panel}>
          <PanelTitle
            icon={<Download size={15} />}
            title="Ollama is not installed yet"
            hint={`Follow these steps to install Ollama on ${scanResult.setupGuide.os}, then ZenoThistle will connect automatically.`}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="set-btn set-btn-primary"
              style={S.btnInner}
              onClick={() => void handleStartAppInstall()}
              disabled={installJob?.status === 'downloading' || installJob?.status === 'needs_confirm'}
            >
              <Download size={13} />
              Install Ollama Here
            </button>
            <button
              type="button"
              className="set-btn set-btn-ghost"
              style={S.btnInner}
              onClick={() => window.open(scanResult.setupGuide.download_url, '_blank', 'noopener,noreferrer')}
            >
              <ExternalLink size={13} />
              Download Page
            </button>
            {onAskZenoHelp && (
              <button
                type="button"
                className="set-btn set-btn-ghost"
                style={S.btnInner}
                onClick={() =>
                  onAskZenoHelp(
                    `Help me install and set up Ollama step by step on my ${scanResult.setupGuide.os} laptop (${scanResult.specs.ram_total_gb} GB RAM, ${scanResult.specs.gpu_name}). My recommended starter model is ${scanResult.setupGuide.starter_model}.`
                  )
                }
              >
                <Sparkles size={13} />
                Ask ZenoThistle to Assist
              </button>
            )}
          </div>

          <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {scanResult.setupGuide.steps.map((s) => (
              <li key={s.step} style={{ fontSize: 13 }}>
                <div style={{ fontWeight: 600 }}>{s.title}</div>
                <div className="set-help" style={S.small}>{s.detail}</div>
                {s.command && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                    <code
                      style={{
                        padding: '4px 8px',
                        borderRadius: 6,
                        background: 'var(--surface-1)',
                        border: '1px solid var(--line)',
                        fontSize: 12,
                        wordBreak: 'break-all',
                      }}
                    >
                      {s.command}
                    </code>
                    <button
                      type="button"
                      className="set-btn set-btn-ghost"
                      onClick={() => copyCommand(s.command)}
                      style={{ ...S.btnInner, padding: '3px 8px', fontSize: 11, gap: 4, height: 'auto' }}
                    >
                      <Terminal size={11} />
                      {copiedCmd === s.command ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* ───────── Case 2: installed but NOT running ───────── */}
      {scanResult && scanResult.status.installed && !scanResult.status.running && (
        <div
          style={{
            ...S.panel,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            border: `1px solid ${tint(COLOR.warn, 0.45)}`,
            background: tint(COLOR.warn, 0.08),
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>Ollama is installed, but the local service is stopped</div>
            <p className="set-help" style={S.small}>
              Start the Ollama background service so ZenoThistle can load your installed models.
            </p>
          </div>
          <button
            type="button"
            className="set-btn set-btn-primary"
            style={S.btnInner}
            onClick={handleStartService}
            disabled={isStartingService}
          >
            {isStartingService ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                Starting...
              </>
            ) : (
              <>
                <Play size={13} />
                Start Ollama Service
              </>
            )}
          </button>
        </div>
      )}

      {/* ───────── Case 3: running ───────── */}
      {scanResult && scanResult.status.running && (
        <>
          {/* Heavy model warning */}
          {showHeavyWarning && activeCompat && (
            <div
              role="alert"
              style={{
                ...S.panel,
                border: `1px solid ${tint(activeCompat.status === 'too_heavy' ? COLOR.bad : COLOR.warn, 0.55)}`,
                background: tint(activeCompat.status === 'too_heavy' ? COLOR.bad : COLOR.warn, 0.09),
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <AlertTriangle
                  size={18}
                  style={{
                    flexShrink: 0,
                    marginTop: 2,
                    color: activeCompat.status === 'too_heavy' ? COLOR.bad : COLOR.warn,
                  }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{activeCompat.headline}</div>
                  <p className="set-help" style={{ ...S.small, marginTop: 2 }}>{activeCompat.explanation}</p>
                </div>
                <button
                  type="button"
                  className="set-btn set-btn-ghost"
                  onClick={() => setAcknowledgedHeavyModel(cleanActive)}
                  style={{ fontSize: 11, padding: '4px 9px', whiteSpace: 'nowrap', height: 'auto' }}
                >
                  Use Anyway
                </button>
              </div>

              {activeCompat.recommendations.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                    Top 3 models for your {scanResult.specs.tier_label}, best first:
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {activeCompat.recommendations.map((rec) => (
                      <RecommendationRow
                        key={rec.name}
                        name={rec.name}
                        score={typeof rec.score === 'number' ? rec.score : 85}
                        status={rec.status || 'optimal'}
                        meta={`${rec.size_gb} GB${rec.speed_label ? ` · ${rec.speed_label}` : ''}`}
                        description={rec.reason}
                        action={
                          <button
                            type="button"
                            className="set-btn set-btn-primary"
                            disabled={!!pullingModel || !!checkingModel}
                            onClick={() => void handlePullModel(rec.name)}
                            style={{ ...S.btnInner, fontSize: 11, padding: '4px 10px', whiteSpace: 'nowrap', gap: 4, height: 'auto' }}
                          >
                            <Download size={11} />
                            {pullButtonLabel(rec.name, 'Download & Use')}
                          </button>
                        }
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Installed models */}
          <div style={{ ...S.panel, gap: 10 }}>
            <PanelTitle
              icon={<HardDrive size={14} />}
              title={`Installed models (${scanResult.models.length})`}
              aside={
                scanResult.status.version ? (
                  <span style={{ fontSize: 11, color: 'var(--text-3)' }}>v{scanResult.status.version}</span>
                ) : undefined
              }
            />

            {scanResult.models.length === 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <p className="set-help" style={S.small}>
                  No models installed yet. Pick one of these to start chatting locally:
                </p>
                {scanResult.setupGuide.recommendations.map((rec) => (
                  <RecommendationRow
                    key={rec.name}
                    name={rec.name}
                    meta={`${rec.size_gb} GB · ${rec.role}`}
                    description={rec.reason}
                    action={
                      <button
                        type="button"
                        className="set-btn set-btn-primary"
                        disabled={!!pullingModel || !!checkingModel}
                        onClick={() => void handlePullModel(rec.name)}
                        style={{ ...S.btnInner, fontSize: 11, padding: '4px 10px', gap: 4, height: 'auto' }}
                      >
                        <Download size={11} />
                        {pullButtonLabel(rec.name, 'Install')}
                      </button>
                    }
                  />
                ))}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {scanResult.models.map((m) => {
                  const isSelected = cleanActive === m.name;
                  const compat = m.compatibility;
                  const score = typeof compat.score === 'number' ? compat.score : 50;
                  const details = [
                    `${m.size_gb} GB`,
                    m.parameter_size,
                    m.quantization_level,
                    `~${compat.estimated_ram_gb} GB RAM`,
                    typeof compat.smoothness_score === 'number' && typeof compat.power_score === 'number'
                      ? `Smooth ${compat.smoothness_score}% · Power ${compat.power_score}%`
                      : '',
                    compat.speed_label,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <button
                      key={m.name}
                      type="button"
                      disabled={isModelLocked}
                      aria-pressed={isSelected}
                      onClick={() => void handleSelectInstalledModel(m)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        width: '100%',
                        textAlign: 'left',
                        padding: '10px 12px',
                        borderRadius: 10,
                        cursor: isModelLocked ? 'not-allowed' : 'pointer',
                        opacity: isModelLocked && !isSelected ? 0.6 : 1,
                        border: isSelected ? `1px solid ${COLOR.accent}` : '1px solid var(--line)',
                        background: isSelected ? 'var(--surface-2, rgba(132,204,22,0.08))' : 'var(--surface-1)',
                        color: 'var(--text)',
                        transition: 'border-color 150ms ease, background 150ms ease',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
                          {isSelected && <CheckCircle2 size={13} style={{ color: COLOR.accent, flexShrink: 0 }} />}
                          <code>{m.name}</code>
                          {isSelected && <span style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 500 }}>Active</span>}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-2)', marginTop: 2 }}>{details}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <Pill mono color={getScoreColor(score)} title="Performance score for your hardware (0% = cannot run, 100% = runs smoothly)">
                          {score}%
                        </Pill>
                        <Pill color={getTagColor(compat.status)}>{getTagLabel(compat.status)}</Pill>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Pull any model */}
            <div className="set-field" style={{ marginTop: 2 }}>
              <input
                type="text"
                className="set-input"
                aria-label="Ollama model name to pull"
                placeholder="Pull any Ollama model (e.g. qwen2.5:1.5b, llama3.2:3b)"
                value={customPullName}
                spellCheck={false}
                style={{ flex: 1, minWidth: 0 }}
                onChange={(e) => setCustomPullName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handlePullModel(customPullName);
                }}
              />
              <button
                type="button"
                className="set-btn set-btn-ghost"
                style={S.btnInner}
                disabled={!customPullName.trim() || !!pullingModel || !!checkingModel}
                onClick={() => void handlePullModel(customPullName)}
              >
                <Download size={13} />
                Pull
              </button>
            </div>

            {pullingModel && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <span>{pullStatus || `Downloading ${pullingModel}...`}</span>
                  {typeof pullPercent === 'number' && <span style={{ fontFamily: MONO }}>{pullPercent}%</span>}
                </div>
                <Meter value={typeof pullPercent === 'number' ? pullPercent : null} height={5} label={`Downloading ${pullingModel}`} />
              </div>
            )}
          </div>

          {/* Recommended catalog */}
          {scanResult.catalog && (
            <div style={S.panel}>
              <PanelTitle
                icon={<Sparkles size={14} />}
                title="Recommended for your laptop"
                hint="Ranked by performance score (0% = cannot run, 100% = runs smoothly)."
                aside={
                  scanResult.catalog.other_models.length > 0 ? (
                    <button
                      type="button"
                      className="set-btn set-btn-ghost"
                      aria-expanded={showOtherModels}
                      onClick={() => setShowOtherModels((v) => !v)}
                      style={{ ...S.btnInner, fontSize: 11, padding: '4px 9px', gap: 4, height: 'auto' }}
                    >
                      {showOtherModels ? (
                        <>
                          <ChevronUp size={12} />
                          Hide other models
                        </>
                      ) : (
                        <>
                          <ChevronDown size={12} />
                          View other models ({scanResult.catalog.other_models.length})
                        </>
                      )}
                    </button>
                  ) : undefined
                }
              />

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {[
                  ...scanResult.catalog.recommended_top3,
                  ...(showOtherModels ? scanResult.catalog.other_models : []),
                ].map((item) => {
                  const isInstalled = scanResult.models.some((m) => m.name === item.name);
                  const meta = [
                    `${item.size_gb} GB`,
                    typeof item.smoothness_score === 'number' && typeof item.power_score === 'number'
                      ? `Smooth ${item.smoothness_score}% · Power ${item.power_score}%`
                      : '',
                    item.speed_label,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <RecommendationRow
                      key={item.name}
                      name={item.name}
                      score={typeof item.score === 'number' ? item.score : 0}
                      status={item.status}
                      meta={meta}
                      description={`${item.role}: ${item.reason}`}
                      action={
                        isInstalled ? (
                          <button
                            type="button"
                            className="set-btn set-btn-ghost"
                            disabled={isModelLocked}
                            onClick={() => void onSelectModel(`ollama:${item.name}`)}
                            style={{ ...S.btnInner, fontSize: 11, padding: '4px 10px', gap: 4, height: 'auto' }}
                          >
                            <CheckCircle2 size={11} />
                            Use
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="set-btn set-btn-primary"
                            disabled={!!pullingModel || !!checkingModel}
                            onClick={() => void handlePullModel(item.name)}
                            style={{ ...S.btnInner, fontSize: 11, padding: '4px 10px', whiteSpace: 'nowrap', gap: 4, height: 'auto' }}
                          >
                            <Download size={11} />
                            {pullButtonLabel(item.name, 'Download & Use')}
                          </button>
                        )
                      }
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Optimization profile */}
          {scanResult.optimization && (
            <div style={{ ...S.panel, gap: 10 }}>
              <PanelTitle
                icon={<Zap size={14} />}
                title="Ollama optimization profile"
                aside={
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoOptimize}
                    onClick={() => onToggleAutoOptimize(!autoOptimize)}
                    className="set-btn set-btn-ghost"
                    style={{ fontSize: 11, padding: '3px 9px', height: 'auto' }}
                  >
                    Auto-Optimize: {autoOptimize ? 'On' : 'Off'}
                  </button>
                }
              />
              <p className="set-help" style={S.small}>{scanResult.optimization.summary}</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {scanResult.optimization.badges.map((b) => (
                  <span
                    key={b}
                    style={{
                      fontSize: 11,
                      padding: '3px 8px',
                      borderRadius: 6,
                      border: '1px solid var(--line)',
                      background: 'var(--surface-1)',
                      fontFamily: MONO,
                    }}
                  >
                    {b}
                  </span>
                ))}
              </div>

              {/* Low -> Ultra Ollama optimization tier guide */}
              <div
                style={{
                  marginTop: 4,
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                  gap: 8,
                }}
              >
                {[
                  {
                    id: 'low',
                    label: 'Low (Smart Saver)',
                    desc: '2K–4K sticky ctx, heuristic sticky routing, 75%→50% compaction, auto-unload on switch, 1 continuation.',
                  },
                  {
                    id: 'medium',
                    label: 'Medium (Balanced)',
                    desc: '4K–8K sticky ctx, proactive model warm-up, auto-unload, 75%→50% compaction, up to 2 continuations.',
                  },
                  {
                    id: 'high',
                    label: 'High (Performance)',
                    desc: '8K–12K sticky ctx, full GPU offload, 75%→45% prefix-cache compaction, warm-up, up to 3 continuations.',
                  },
                  {
                    id: 'ultra',
                    label: 'Ultra (Max Speed)',
                    desc: '16K–32K sticky ctx, 15m warm keep-alive, max history & output budget, full GPU offload, 3 continuations.',
                  },
                ].map((tier) => {
                  const isCurrent = scanResult.optimization?.recommended_perf_mode === tier.id;
                  return (
                    <div
                      key={tier.id}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: isCurrent ? `1px solid ${COLOR.accent}` : '1px solid var(--line)',
                        background: isCurrent ? 'var(--surface-2, rgba(132,204,22,0.08))' : 'var(--surface-1)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 11, fontWeight: 700 }}>
                        <span>{tier.label}</span>
                        {isCurrent && <Pill color={COLOR.good}>Active</Pill>}
                      </div>
                      <div className="set-help" style={{ fontSize: 11, marginTop: 3, lineHeight: 1.4 }}>
                        {tier.desc}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};