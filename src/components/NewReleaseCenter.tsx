import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  FileJson,
  GitMerge,
  History,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';

interface NewReleaseCenterProps {
  onPlayItem: (pathOrUrl: string) => void;
}

type TestStatus = 'PASS' | 'FAIL' | 'WARNING' | 'PENDING';

interface TestCaseResult {
  id: string;
  name: string;
  group: string;
  status: TestStatus;
  durationMs: number;
  checkedAt: string;
  details: string;
  failureInfo?: {
    problem: string;
    cause: string;
    affectedFeature: string;
    solution: string;
    retestResult: TestStatus;
    retestDetails: string;
  };
}

interface CompleteTestReport {
  id: string;
  runAt: string;
  trigger: string;
  summary: {
    total: number;
    PASS: number;
    FAIL: number;
    WARNING: number;
    PENDING: number;
  };
  regressionPassed: boolean;
  comparison: {
    mainDataCount: number;
    newRelease7dCount: number;
    newReleaseItemsCount: number;
    overlapCount: number;
    separationVerified: boolean;
  };
  tests: TestCaseResult[];
}

function formatCountdown(mergeAtIso: string, nowMs: number) {
  const targetMs = new Date(mergeAtIso).getTime();
  const remainingMs = Math.max(0, targetMs - nowMs);
  if (remainingMs === 0) return '0d 00h 00m 00s (Ready for Merge)';
  const days = Math.floor(remainingMs / (24 * 60 * 60 * 1000));
  const hours = Math.floor((remainingMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  const minutes = Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000));
  const seconds = Math.floor((remainingMs % (60 * 1000)) / 1000);
  return `${days}d ${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
}

export const NewReleaseCenter: React.FC<NewReleaseCenterProps> = ({ onPlayItem }) => {
  const [subTab, setSubTab] = useState<'releases' | 'report' | 'merge'>('releases');
  const [overview, setOverview] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [actionLoading, setActionLoading] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [copiedId, setCopiedId] = useState<string>('');
  const [expandedReleaseId, setExpandedReleaseId] = useState<string>('');
  const [confirmRestoreFile, setConfirmRestoreFile] = useState<string>('');

  // Manual Release Record form
  const [newTitle, setNewTitle] = useState<string>('');
  const [newDesc, setNewDesc] = useState<string>('');
  const [newPath, setNewPath] = useState<string>('');

  // Live 1-second ticker for per-release 7-day countdown timers
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      const resp = await fetch('/api/new-release/overview');
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setOverview(data);
      if (!expandedReleaseId && data.releases?.length) {
        setExpandedReleaseId(data.releases[0].id);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to load New Release data');
    } finally {
      setLoading(false);
    }
  }, [expandedReleaseId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(''), 2000);
  };

  const handleSyncLive = async () => {
    setActionLoading('sync');
    setErrorMessage('');
    setStatusMessage('');
    try {
      const resp = await fetch('/api/new-release/sync', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setStatusMessage(data.message);
      await loadOverview();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Live sync failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleRunTests = async () => {
    setActionLoading('tests');
    setErrorMessage('');
    setStatusMessage('');
    try {
      const resp = await fetch('/api/new-release/run-tests', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      const s = data.report.summary;
      setStatusMessage(
        `Auto-Testing & Regression completed: ${s.PASS} PASS, ${s.FAIL} FAIL, ${s.WARNING} WARNING, ${s.PENDING} PENDING`
      );
      setSubTab('report');
      await loadOverview();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Test suite failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleMergeDue = async () => {
    setActionLoading('merge');
    setErrorMessage('');
    setStatusMessage('');
    try {
      const resp = await fetch('/api/new-release/merge-due', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setStatusMessage(
        data.mergedNow > 0
          ? `Merged ${data.mergedNow} 7-day release(s) safely into Main Data after pre-merge backup.`
          : 'No releases have completed their 7-day window yet. Active releases remain isolated.'
      );
      await loadOverview();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Merge check failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleCreateBackup = async () => {
    setActionLoading('backup');
    setErrorMessage('');
    setStatusMessage('');
    try {
      const resp = await fetch('/api/new-release/backup', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setStatusMessage(`Backup created: ${data.backup.fileName}`);
      await loadOverview();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Backup creation failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleRestoreBackup = async (fileName: string) => {
    setActionLoading('restore');
    setErrorMessage('');
    setStatusMessage('');
    try {
      const resp = await fetch('/api/new-release/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setConfirmRestoreFile('');
      setStatusMessage(`Data safely restored from ${fileName}`);
      await loadOverview();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Restore failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleRecordRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setActionLoading('record');
    setErrorMessage('');
    setStatusMessage('');
    try {
      const resp = await fetch('/api/new-release/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDesc.trim(),
          itemPath: newPath.trim(),
          category: newPath.trim() ? 'catalog-release' : 'feature-update',
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setNewTitle('');
      setNewDesc('');
      setNewPath('');
      setStatusMessage(`Saved new release "${data.release.title}" with 7-day isolation timer.`);
      await loadOverview();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to record release');
    } finally {
      setActionLoading('');
    }
  };

  const [downloadingFormat, setDownloadingFormat] = useState<string>('');

  const handleDownloadReleaseFile = async (format: 'zip' | 'json') => {
    setDownloadingFormat(format);
    try {
      const resp = await fetch(`/api/new-release/download?format=${format}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = format === 'zip' ? 'hdplay4u-last-7-days-complete-data.zip' : 'hdplay4u-last-7-days-data.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(`Download failed: ${err?.message || 'Server error'}`);
    } finally {
      setDownloadingFormat('');
    }
  };

  const statusBadge = (status: TestStatus) => {
    switch (status) {
      case 'PASS':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[11px] font-mono font-bold">
            <CheckCircle2 className="w-3 h-3" /> PASS
          </span>
        );
      case 'FAIL':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 text-[11px] font-mono font-bold">
            <XCircle className="w-3 h-3" /> FAIL
          </span>
        );
      case 'WARNING':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 text-[11px] font-mono font-bold">
            <AlertTriangle className="w-3 h-3" /> WARNING
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[11px] font-mono font-bold">
            <Clock className="w-3 h-3" /> PENDING
          </span>
        );
    }
  };

  if (loading && !overview) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
        <Loader2 className="w-7 h-7 text-amber-400 animate-spin" />
        <span className="text-xs">Loading 7-Day New Release Store &amp; Running Initial Safety Verification...</span>
      </div>
    );
  }

  const summary = overview?.summary || {};
  const report: CompleteTestReport | null = overview?.latestTestReport || null;
  const releases: any[] = overview?.releases || [];
  const mergeHistory: any[] = overview?.mergeHistory || [];
  const backups: any[] = overview?.backups || [];

  return (
    <div className="flex flex-col gap-5">
      {/* Top Hero & One-Click Complete 7-Day Downloads */}
      <div className="bg-slate-900 border border-amber-500/30 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-400" />
              NEW RELEASE — 7 Days Data Management, Auto-Testing &amp; Safe Merge
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Last 7 days releases stay strictly isolated from Main Data with individual 7-day countdown timers,
              Extracted Live HLS Streams, White-Label JSON API Output, and pre-merge backups.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => handleDownloadReleaseFile('zip')}
              disabled={Boolean(downloadingFormat)}
              className="flex items-center gap-2 px-4 py-2.5 bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs transition shadow-lg shadow-amber-500/10"
            >
              {downloadingFormat === 'zip' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
              <span>{downloadingFormat === 'zip' ? 'DOWNLOADING ZIP...' : 'DOWNLOAD LAST 7 DAYS – COMPLETE DATA (.ZIP)'}</span>
            </button>
            <button
              onClick={() => handleDownloadReleaseFile('json')}
              disabled={Boolean(downloadingFormat)}
              className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs transition"
            >
              {downloadingFormat === 'json' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileJson className="w-4 h-4" />}
              <span>{downloadingFormat === 'json' ? 'DOWNLOADING JSON...' : 'Complete Original .JSON'}</span>
            </button>
          </div>
        </div>

        {/* Control Toolbar */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
          <button
            onClick={handleSyncLive}
            disabled={Boolean(actionLoading)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${actionLoading === 'sync' ? 'animate-spin' : ''}`} />
            <span>Sync New Live Releases</span>
          </button>

          <button
            onClick={handleRunTests}
            disabled={Boolean(actionLoading)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-indigo-500 hover:bg-indigo-400 text-white rounded-xl text-xs font-semibold disabled:opacity-50"
          >
            {actionLoading === 'tests' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            <span>Run Full Auto-Tests + Regression</span>
          </button>

          <button
            onClick={handleMergeDue}
            disabled={Boolean(actionLoading)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold disabled:opacity-50"
          >
            <GitMerge className="w-3.5 h-3.5 text-emerald-400" />
            <span>Check &amp; Merge 7-Day Due Releases</span>
          </button>

          <button
            onClick={handleCreateBackup}
            disabled={Boolean(actionLoading)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold disabled:opacity-50"
          >
            <Database className="w-3.5 h-3.5 text-sky-400" />
            <span>Create Backup Snapshot</span>
          </button>
        </div>

        {statusMessage && (
          <div className="bg-emerald-950/40 border border-emerald-500/30 rounded-xl px-4 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}
        {errorMessage && (
          <div className="bg-rose-950/40 border border-rose-500/40 rounded-xl px-4 py-2.5 text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-400">Last 7 Days Releases</div>
            <div className="text-lg font-bold text-amber-400 mt-0.5">{summary.last7DaysReleasesCount ?? 0}</div>
          </div>
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-400">New Isolated Items</div>
            <div className="text-lg font-bold text-white mt-0.5">{summary.activeNewItemsCount ?? 0}</div>
          </div>
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-400">Main Data (Separate)</div>
            <div className="text-lg font-bold text-emerald-400 mt-0.5">
              {summary.mainDataCount ?? 0} {summary.separationVerified ? '• Safe' : ''}
            </div>
          </div>
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-400">Latest Auto-Tests</div>
            <div className="text-sm font-bold text-white mt-1 font-mono">
              {report ? `${report.summary.PASS}/${report.summary.total} PASS` : '—'}
            </div>
          </div>
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-400">Verified Backups</div>
            <div className="text-lg font-bold text-sky-400 mt-0.5">{summary.backupsCount ?? 0}</div>
          </div>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap gap-2 bg-slate-900 border border-slate-800 p-1.5 rounded-xl w-fit">
        <button
          onClick={() => setSubTab('releases')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
            subTab === 'releases' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>7-Day Releases &amp; Timers ({releases.length})</span>
        </button>
        <button
          onClick={() => setSubTab('report')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
            subTab === 'report' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>TEST REPORT ({report ? `${report.summary.PASS} PASS / ${report.summary.FAIL} FAIL` : 'Run'})</span>
        </button>
        <button
          onClick={() => setSubTab('merge')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
            subTab === 'merge' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Auto-Merge History &amp; Backups ({mergeHistory.length} / {backups.length})</span>
        </button>
      </div>

      {/* SUBTAB 1: 7-DAY RELEASES & INDIVIDUAL TIMERS */}
      {subTab === 'releases' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Release list */}
          <div className="lg:col-span-2 space-y-4">
            {releases.map((rel) => {
              const isOpen = expandedReleaseId === rel.id;
              return (
                <div
                  key={rel.id}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-mono uppercase">
                          {rel.category}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                            rel.status === 'merged'
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : rel.status === 'merge-failed'
                                ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                                : 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                          }`}
                        >
                          {rel.status}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-white">{rel.title}</h3>
                      <p className="text-xs text-slate-400">{rel.description}</p>
                    </div>

                    <div className="bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-right shrink-0">
                      <div className="text-[10px] uppercase text-slate-400">7-Day Merge Timer</div>
                      <div className="text-xs font-mono font-bold text-amber-400 mt-0.5">
                        {rel.status === 'merged'
                          ? `Merged at ${new Date(rel.mergedAt).toLocaleString()}`
                          : formatCountdown(rel.mergeAt, nowMs)}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        Released: {new Date(rel.releasedAt).toLocaleString()}
                      </div>
                    </div>
                  </div>

                  {/* Release stats & toggle */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 text-xs">
                    <div className="flex flex-wrap gap-3 text-slate-300">
                      <span>Items: <strong>{rel.items?.length || 0}</strong></span>
                      <span>Extracted HLS Streams: <strong>{rel.extractedLiveHlsStreams?.length || 0}</strong></span>
                      <span>White-Label Outputs: <strong>{rel.whiteLabelJsonApiOutputs?.length || 0}</strong></span>
                    </div>
                    <button
                      onClick={() => setExpandedReleaseId(isOpen ? '' : rel.id)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium"
                    >
                      {isOpen ? 'Hide Details' : 'Inspect Items, HLS URLs & White-Label JSON'}
                    </button>
                  </div>

                  {isOpen && (
                    <div className="space-y-4 pt-3 border-t border-slate-800">
                      {rel.changes?.length > 0 && (
                        <div>
                          <div className="text-[11px] font-semibold text-slate-300 mb-1.5">Changes &amp; Records</div>
                          <ul className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1 text-[11px] font-mono text-slate-300 max-h-36 overflow-y-auto">
                            {rel.changes.map((c: string, i: number) => (
                              <li key={i}>• {c}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {rel.items?.length > 0 && (
                        <div>
                          <div className="text-[11px] font-semibold text-slate-300 mb-1.5">
                            New Isolated Items ({rel.items.length})
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                            {rel.items.map((it: any) => (
                              <div
                                key={it.path}
                                className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-white truncate">{it.title}</div>
                                  <div className="text-[10px] font-mono text-slate-400">
                                    {it.type.toUpperCase()} • {it.year || 'Live'} • {it.path}
                                  </div>
                                </div>
                                <button
                                  onClick={() => onPlayItem(it.path)}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-slate-950 text-[11px] font-bold shrink-0 flex items-center gap-1"
                                >
                                  <Play className="w-3 h-3 fill-current" /> Play
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {rel.extractedLiveHlsStreams?.length > 0 && (
                        <div>
                          <div className="text-[11px] font-semibold text-emerald-400 mb-1.5">
                            Extracted Live HLS Streams URLs ({rel.extractedLiveHlsStreams.length})
                          </div>
                          <div className="space-y-1.5">
                            {rel.extractedLiveHlsStreams.map((st: any, idx: number) => (
                              <div
                                key={idx}
                                className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-white">
                                    {st.itemTitle} ({st.label})
                                  </div>
                                  <code className="text-[10px] font-mono text-emerald-400 block truncate">
                                    {st.proxyM3u8Url}
                                  </code>
                                  <code className="text-[10px] font-mono text-amber-400 block truncate">
                                    Raw: {st.rawM3u8Url}
                                  </code>
                                </div>
                                <button
                                  onClick={() => copyText(`st-${rel.id}-${idx}`, st.proxyM3u8Url)}
                                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-[11px] shrink-0"
                                >
                                  {copiedId === `st-${rel.id}-${idx}` ? 'Copied!' : 'Copy'}
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {rel.whiteLabelJsonApiOutputs?.length > 0 && (
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="text-[11px] font-semibold text-indigo-300">
                              White-Label JSON API Output ({rel.whiteLabelJsonApiOutputs.length})
                            </span>
                            <button
                              onClick={() =>
                                copyText(`wl-${rel.id}`, JSON.stringify(rel.whiteLabelJsonApiOutputs, null, 2))
                              }
                              className="text-[11px] text-indigo-400 hover:underline flex items-center gap-1"
                            >
                              {copiedId === `wl-${rel.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedId === `wl-${rel.id}` ? 'Copied!' : 'Copy JSON'}</span>
                            </button>
                          </div>
                          <pre className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-[10px] font-mono text-indigo-300 overflow-x-auto max-h-48">
                            {JSON.stringify(rel.whiteLabelJsonApiOutputs, null, 2)}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Right Column: Record New Release Form */}
          <div className="space-y-5">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-amber-400" />
                Add / Record New Release (7-Day Timer)
              </h3>
              <p className="text-xs text-slate-400">
                Save any new release or feature update into isolated 7-day storage. Optionally enter a real hdplay4u.tv path to extract its Live HLS &amp; White-Label JSON.
              </p>
              <form onSubmit={handleRecordRelease} className="space-y-3">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Release / Update Title *</label>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. New Action Release Batch"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Optional hdplay4u.tv Path or URL</label>
                  <input
                    type="text"
                    value={newPath}
                    onChange={(e) => setNewPath(e.target.value)}
                    placeholder="/watch/tt0126029 or /series/tt12004706"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Description / Change Notes</label>
                  <textarea
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    rows={3}
                    placeholder="Details of this new release..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400 resize-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={actionLoading === 'record'}
                  className="w-full py-2.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-xl text-xs flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {actionLoading === 'record' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  <span>Save to 7-Day New Release Store</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: COMPLETE TEST REPORT */}
      {subTab === 'report' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                COMPLETE AUTOMATIC &amp; REGRESSION TEST REPORT
              </h3>
              {report && (
                <p className="text-xs text-slate-400 mt-0.5">
                  Executed at <strong className="text-slate-200">{new Date(report.runAt).toLocaleString()}</strong> • Trigger: <span className="font-mono">{report.trigger}</span>
                </p>
              )}
            </div>

            {report && (
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-bold">
                  PASS: {report.summary.PASS}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-400 border border-rose-500/30 font-bold">
                  FAIL: {report.summary.FAIL}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/30 font-bold">
                  WARNING: {report.summary.WARNING}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 border border-slate-700 font-bold">
                  PENDING: {report.summary.PENDING}
                </span>
              </div>
            )}
          </div>

          {report?.comparison && (
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-slate-400 text-[11px]">Main Data Count</div>
                <div className="font-bold text-white">{report.comparison.mainDataCount}</div>
              </div>
              <div>
                <div className="text-slate-400 text-[11px]">New Release 7-Day Items</div>
                <div className="font-bold text-amber-400">{report.comparison.newReleaseItemsCount}</div>
              </div>
              <div>
                <div className="text-slate-400 text-[11px]">Overlap Count</div>
                <div className="font-bold text-emerald-400">{report.comparison.overlapCount}</div>
              </div>
              <div>
                <div className="text-slate-400 text-[11px]">Old/New Separation</div>
                <div className="font-bold text-emerald-400">
                  {report.comparison.separationVerified ? 'VERIFIED SAFE' : 'CHECK OVERLAP'}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            {(report?.tests || []).map((t) => (
              <div
                key={t.id}
                className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {statusBadge(t.status)}
                    <span className="text-xs font-bold text-white">{t.name}</span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800">
                      {t.group}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">
                    {t.durationMs}ms • {new Date(t.checkedAt).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-xs text-slate-300">{t.details}</p>

                {t.failureInfo && (
                  <div className="mt-2 bg-rose-950/30 border border-rose-500/30 rounded-xl p-3 text-xs space-y-1 text-rose-200">
                    <div><strong>Problem:</strong> {t.failureInfo.problem}</div>
                    <div><strong>Cause:</strong> {t.failureInfo.cause}</div>
                    <div><strong>Affected Feature:</strong> {t.failureInfo.affectedFeature}</div>
                    <div><strong>Solution:</strong> {t.failureInfo.solution}</div>
                    <div className="flex items-center gap-2 pt-1">
                      <strong>Retest Result:</strong> {statusBadge(t.failureInfo.retestResult)}
                      <span className="text-slate-300">{t.failureInfo.retestDetails}</span>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUBTAB 3: AUTO-MERGE HISTORY & BACKUPS */}
      {subTab === 'merge' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Merge History */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <GitMerge className="w-4 h-4 text-emerald-400" />
              7-Day Auto-Merge History ({mergeHistory.length})
            </h3>
            <p className="text-xs text-slate-400">
              Every merge runs pre-merge backup + duplicate skip + non-overwriting append to Main Data.
            </p>
            {mergeHistory.length === 0 ? (
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-6 text-center text-xs text-slate-400">
                No expired 7-day merges have run yet. Active releases will auto-merge when their 7-day timer finishes.
              </div>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {mergeHistory.map((m) => (
                  <div key={m.id} className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white">{m.releaseTitle}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                          m.status === 'SUCCESS'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : m.status === 'FAILED'
                              ? 'bg-rose-500/15 text-rose-400'
                              : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {m.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {new Date(m.attemptedAt).toLocaleString()} • Added: {m.itemsAdded} • Duplicates Skipped: {m.duplicatesSkipped} • Main Preserved: {m.existingPreservedCount}
                    </div>
                    {m.backupFile && (
                      <div className="text-[10px] font-mono text-sky-400">Pre-Merge Backup: {m.backupFile}</div>
                    )}
                    {m.error && <div className="text-[11px] text-rose-400">Error: {m.error}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Backups & Recovery */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-sky-400" />
              Verified Backups &amp; Recovery ({backups.length})
            </h3>
            <p className="text-xs text-slate-400">
              Snapshots include Main Data, 7-Day New Releases, and Merge History for instant rollback.
            </p>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {backups.map((b) => (
                <div
                  key={b.fileName}
                  className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-white truncate">{b.fileName}</div>
                    <div className="text-[10px] text-slate-400">
                      {new Date(b.createdAt).toLocaleString()} • {(b.sizeBytes / 1024).toFixed(1)} KB
                    </div>
                  </div>
                  {confirmRestoreFile === b.fileName ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleRestoreBackup(b.fileName)}
                        className="px-2.5 py-1 bg-rose-500 text-slate-950 font-bold rounded-lg text-[11px]"
                      >
                        Confirm Restore
                      </button>
                      <button
                        onClick={() => setConfirmRestoreFile('')}
                        className="px-2 py-1 bg-slate-800 text-slate-300 rounded-lg text-[11px]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmRestoreFile(b.fileName)}
                      className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-sky-300 rounded-lg text-[11px] font-medium"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
