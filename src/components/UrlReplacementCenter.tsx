import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Database,
  Download,
  FileWarning,
  History,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Video,
  XCircle,
} from 'lucide-react';

type AuditStatus = 'PASS' | 'FAIL' | 'WARNING' | 'PENDING' | 'NOT IMPLEMENTED' | 'BLOCKED';

interface UrlReplacementCenterProps {
  onCatalogSourceChanged?: () => void;
  onPlayItem?: (pathOrUrl: string) => void;
}

function StatusBadge({ status }: { status: AuditStatus }) {
  const styles: Record<AuditStatus, string> = {
    PASS: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    FAIL: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    WARNING: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    PENDING: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    'NOT IMPLEMENTED': 'bg-slate-700/40 text-slate-300 border-slate-600/40',
    BLOCKED: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  };

  const icons: Record<AuditStatus, React.ReactNode> = {
    PASS: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
    FAIL: <XCircle className="w-3.5 h-3.5 shrink-0" />,
    WARNING: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />,
    PENDING: <Loader2 className="w-3.5 h-3.5 shrink-0" />,
    'NOT IMPLEMENTED': <FileWarning className="w-3.5 h-3.5 shrink-0" />,
    BLOCKED: <AlertCircle className="w-3.5 h-3.5 shrink-0" />,
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 ${styles[status]}`}
    >
      {icons[status]}
      <span>{status}</span>
    </span>
  );
}

export const UrlReplacementCenter: React.FC<UrlReplacementCenterProps> = ({ onCatalogSourceChanged, onPlayItem }) => {
  const [subTab, setSubTab] = useState<'replace' | 'streams' | 'audit' | 'backups'>('replace');
  const [overview, setOverview] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [actionLoading, setActionLoading] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [notification, setNotification] = useState<any>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [confirmRollbackFile, setConfirmRollbackFile] = useState<string>('');

  // Stream Checker state
  const [streamCheckLimit, setStreamCheckLimit] = useState<number>(12);
  const [streamCheckResult, setStreamCheckResult] = useState<any>(null);
  const [streamFilter, setStreamFilter] = useState<'ALL' | 'WORKING' | 'BROKEN'>('ALL');

  // URL Replacement Inputs
  const [oldUrl, setOldUrl] = useState<string>('https://hdplay4u.tv');
  const [newUrl, setNewUrl] = useState<string>('https://hdplay4u.tv/');
  const [oldProbe, setOldProbe] = useState<any>(null);
  const [newProbe, setNewProbe] = useState<any>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      const resp = await fetch('/api/url-replacement/overview');
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setOverview(data);
      if (data.urlConfig?.activeSourceUrl) {
        setOldUrl((prev) => prev || data.urlConfig.activeSourceUrl);
      }
      if (data.latestHistory?.notification && !notification) {
        setNotification(data.latestHistory.notification);
      }
      if (data.latestStreamHealth) {
        setStreamCheckResult((prev: any) => prev || data.latestStreamHealth);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to load URL Replacement data');
    } finally {
      setLoading(false);
    }
  }, [notification]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleCopyReport = async () => {
    const text = overview?.completeReportText || '';
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedKey('complete-report');
    setTimeout(() => setCopiedKey(''), 2500);
  };

  const handleProbeBoth = async () => {
    setActionLoading('probe');
    setErrorMessage('');
    try {
      const [r1, r2] = await Promise.all([
        oldUrl.trim()
          ? fetch('/api/url-replacement/probe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: oldUrl.trim() }),
            }).then((r) => r.json())
          : Promise.resolve(null),
        newUrl.trim()
          ? fetch('/api/url-replacement/probe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: newUrl.trim() }),
            }).then((r) => r.json())
          : Promise.resolve(null),
      ]);
      if (r1?.probe) setOldProbe(r1.probe);
      if (r2?.probe) setNewProbe(r2.probe);
    } catch (err: any) {
      setErrorMessage(err?.message || 'URL probe failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleRunStreamCheck = async () => {
    setActionLoading('stream-check');
    setErrorMessage('');
    try {
      const resp = await fetch('/api/url-replacement/check-streams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: streamCheckLimit }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setStreamCheckResult(data);
      await loadOverview();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Stream check failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleReplaceUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUrl.trim()) return;
    setActionLoading('replace');
    setErrorMessage('');
    try {
      const resp = await fetch('/api/url-replacement/replace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldUrl: oldUrl.trim(), newUrl: newUrl.trim() }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setNotification(data.update?.notification || null);
      setOldProbe(data.update?.oldUrlProbe || null);
      setNewProbe(data.update?.newUrlProbe || null);
      await loadOverview();
      onCatalogSourceChanged?.();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Automatic URL replacement failed');
      await loadOverview();
    } finally {
      setActionLoading('');
    }
  };

  const handleAutoSync = async () => {
    setActionLoading('sync');
    setErrorMessage('');
    try {
      const resp = await fetch('/api/url-replacement/auto-sync', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setNotification(data.update?.notification || null);
      await loadOverview();
      onCatalogSourceChanged?.();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Auto sync failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleRunAudit = async () => {
    setActionLoading('audit');
    setErrorMessage('');
    try {
      const resp = await fetch('/api/url-replacement/audit', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      await loadOverview();
      setSubTab('audit');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Complete audit failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleCreateBackup = async () => {
    setActionLoading('backup');
    setErrorMessage('');
    try {
      const resp = await fetch('/api/url-replacement/backup', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      await loadOverview();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Backup creation failed');
    } finally {
      setActionLoading('');
    }
  };

  const handleRollback = async (fileName: string) => {
    setActionLoading(`rollback-${fileName}`);
    setErrorMessage('');
    try {
      const resp = await fetch('/api/url-replacement/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setConfirmRollbackFile('');
      await loadOverview();
      onCatalogSourceChanged?.();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Rollback failed');
    } finally {
      setActionLoading('');
    }
  };

  const [downloadingZip, setDownloadingZip] = useState<boolean>(false);

  const handleDownloadZipBlob = async () => {
    setDownloadingZip(true);
    try {
      const resp = await fetch('/api/url-replacement/download?format=zip');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hdplay4u-complete-updated-data.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(`ZIP Download failed: ${err?.message || 'Server error'}`);
    } finally {
      setDownloadingZip(false);
    }
  };

  const summary = overview?.summary;
  const audit = overview?.latestAudit;
  const latestHistory = overview?.latestHistory;
  const comparison = latestHistory?.comparison;

  return (
    <div className="flex flex-col gap-6">
      {/* Top Action Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <h2 className="text-lg font-bold text-white flex items-center gap-2.5">
            <ArrowRightLeft className="w-5 h-5 text-cyan-400 shrink-0" />
            <span>Automatic URL Replacement, Stream Health Checker &amp; Audit</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span>Active URL: <span className="font-mono text-slate-200">{summary?.activeSourceUrl || 'https://hdplay4u.tv'}</span></span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums font-mono">{summary?.totalUpdatedItems ?? 0} Stored Records</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums font-mono">{summary?.backupsCount ?? 0} Verified Backups</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleDownloadZipBlob}
            disabled={downloadingZip}
            className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-lg transition whitespace-nowrap shrink-0"
          >
            {downloadingZip ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <Download className="w-4 h-4 shrink-0" />}
            <span>{downloadingZip ? 'PREPARING ZIP...' : 'DOWNLOAD COMPLETE UPDATED DATA – ZIP'}</span>
          </button>

          <button
            type="button"
            onClick={handleCopyReport}
            disabled={!overview?.completeReportText}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 border border-slate-700 text-xs font-medium rounded-lg transition whitespace-nowrap shrink-0"
          >
            {copiedKey === 'complete-report' ? (
              <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <ClipboardCopy className="w-4 h-4 shrink-0" />
            )}
            <span>{copiedKey === 'complete-report' ? 'REPORT COPIED' : 'COPY COMPLETE REPORT'}</span>
          </button>

          <button
            type="button"
            onClick={handleRunAudit}
            disabled={Boolean(actionLoading)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-lg transition whitespace-nowrap shrink-0"
          >
            {actionLoading === 'audit' ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <ShieldCheck className="w-4 h-4 shrink-0" />
            )}
            <span>Run 11 Real Tests &amp; Audit</span>
          </button>

          <button
            type="button"
            onClick={handleAutoSync}
            disabled={Boolean(actionLoading)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-slate-200 border border-slate-800 text-xs font-medium rounded-lg transition whitespace-nowrap shrink-0"
          >
            {actionLoading === 'sync' ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <RefreshCw className="w-4 h-4 shrink-0" />
            )}
            <span>Auto-Sync Active URL</span>
          </button>
        </div>
      </div>

      {/* Automatic Success Notification Banner */}
      {notification && (
        <div className="bg-slate-900 border border-emerald-500/40 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5 text-emerald-300 font-bold text-sm">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>{notification.headline}</span>
              <span className="text-slate-400 font-normal text-xs">— {notification.subtitle}</span>
            </div>
            <button
              type="button"
              onClick={handleDownloadZipBlob}
              disabled={downloadingZip}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 text-emerald-300 border border-emerald-500/30 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0"
            >
              {downloadingZip ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <Download className="w-3.5 h-3.5 shrink-0" />}
              <span>{downloadingZip ? 'डाउनलोड हो रहा है...' : 'ZIP सुरक्षित डाउनलोड करें'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="text-slate-300">
              <span className="text-slate-400">कितने नए रिकॉर्ड आए: </span>
              <span className="font-mono font-bold text-emerald-300 tabular-nums">{notification.newRecordsCount}</span>
            </div>
            <div className="text-slate-300">
              <span className="text-slate-400">कितने पुराने रिकॉर्ड बदले: </span>
              <span className="font-mono font-bold text-amber-300 tabular-nums">{notification.changedOldRecordsCount}</span>
            </div>
            <div className="text-slate-300">
              <span className="text-slate-400">कितने पहले जैसा रहे: </span>
              <span className="font-mono font-bold text-slate-200 tabular-nums">{notification.unchangedCount}</span>
            </div>
            <div className="text-slate-300 md:col-span-2">
              <span className="text-slate-400">क्या-क्या नया जोड़ा गया: </span>
              <span className="text-slate-200">
                {notification.addedSummary?.length > 0
                  ? notification.addedSummary.join(', ')
                  : 'कोई नया अलग रिकॉर्ड नहीं'}
              </span>
            </div>
            <div className="text-slate-300">
              <span className="text-slate-400">अपडेट कब हुआ: </span>
              <span className="font-mono text-slate-200 tabular-nums">{notification.updatedAt}</span>
            </div>
            <div className="text-slate-300 md:col-span-3">
              <span className="text-slate-400">क्या-क्या गायब मिला: </span>
              <span className="text-slate-200">
                {notification.missingSummary?.length > 0
                  ? notification.missingSummary.join(', ')
                  : 'कोई रिकॉर्ड गायब नहीं मिला (0 Missing)'}
              </span>
            </div>
          </div>

          <p className="text-xs text-amber-300 pt-1">{notification.zipReminder}</p>
        </div>
      )}

      {/* Real Error Alert */}
      {errorMessage && (
        <div className="bg-rose-950/40 border border-rose-500/40 rounded-xl p-4 flex items-start gap-3 text-xs text-rose-200">
          <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Operation Error</div>
            <div className="text-rose-300 mt-0.5">{errorMessage}</div>
          </div>
        </div>
      )}

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 bg-slate-900 p-1 rounded-xl border border-slate-800 w-fit">
        <button
          type="button"
          onClick={() => setSubTab('replace')}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition whitespace-nowrap shrink-0 ${
            subTab === 'replace' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
          }`}
        >
          1. URL Replace &amp; Live Diff
        </button>
        <button
          type="button"
          onClick={() => setSubTab('streams')}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition whitespace-nowrap shrink-0 ${
            subTab === 'streams' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
          }`}
        >
          2. Stream Health Folder ({streamCheckResult ? `${streamCheckResult.workingCount} OK / ${streamCheckResult.brokenCount} Broken` : 'Working vs Broken'})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('audit')}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition whitespace-nowrap shrink-0 ${
            subTab === 'audit' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
          }`}
        >
          3. 11 Real Tests &amp; System Audit ({audit ? `${audit.counts.PASS}/${audit.totalFeatures} PASS` : 'Run Audit'})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('backups')}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition whitespace-nowrap shrink-0 ${
            subTab === 'backups' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
          }`}
        >
          4. Backups, Rollback &amp; History ({summary?.backupsCount ?? 0})
        </button>
      </div>

      {/* Loading Skeleton */}
      {loading && !overview && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 flex items-center justify-center gap-3 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
          <span>Loading URL replacement state, verified storage &amp; audit metrics...</span>
        </div>
      )}

      {/* SUB-TAB 1: URL REPLACE & LIVE DIFF */}
      {overview && subTab === 'replace' && (
        <div className="flex flex-col gap-6">
          {/* Replacement Form */}
          <form onSubmit={handleReplaceUrl} className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Replace Expired URL &amp; Automatically Update Data</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Automatically probes Old URL, extracts full live data from New URL, computes Old vs New diff, creates pre-update backup, updates storage without duplicates, and verifies integrity.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300 block">
                  Old / Expired URL (Catalog Domain, Movie, Series, or Playlist)
                </label>
                <input
                  type="url"
                  value={oldUrl}
                  onChange={(e) => setOldUrl(e.target.value)}
                  placeholder="https://hdplay4u.tv"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3.5 py-2.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
                />
                {oldProbe && (
                  <div className="text-[11px] font-mono text-slate-400">
                    Probe: {oldProbe.reachable ? `HTTP ${oldProbe.httpStatus} ACTIVE` : `EXPIRED / UNREACHABLE (${oldProbe.error || oldProbe.httpStatus})`} · {oldProbe.latencyMs}ms · {oldProbe.detectedFormat}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300 block">
                  New Working URL (Mirror Catalog, Video Page, M3U, or JSON Feed)
                </label>
                <input
                  type="url"
                  required
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://hdplay4u.tv/ or https://hdplay4u.tv/watch/tt0126029"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3.5 py-2.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
                />
                {newProbe && (
                  <div className="text-[11px] font-mono text-slate-400">
                    Probe: {newProbe.reachable ? `HTTP ${newProbe.httpStatus} ACTIVE` : `UNREACHABLE (${newProbe.error || newProbe.httpStatus})`} · {newProbe.latencyMs}ms · {newProbe.detectedFormat}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={Boolean(actionLoading)}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-lg transition whitespace-nowrap shrink-0"
              >
                {actionLoading === 'replace' ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <ArrowRightLeft className="w-4 h-4 shrink-0" />
                )}
                <span>Replace Old URL &amp; Auto-Update System</span>
              </button>

              <button
                type="button"
                onClick={handleProbeBoth}
                disabled={Boolean(actionLoading)}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium rounded-lg transition whitespace-nowrap shrink-0"
              >
                {actionLoading === 'probe' ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Link2 className="w-4 h-4 shrink-0" />
                )}
                <span>Probe Old &amp; New URLs</span>
              </button>
            </div>
          </form>

          {/* Latest Comparison Report */}
          {comparison && (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <h3 className="text-sm font-semibold text-white">Old vs New Comparison Report</h3>
                <span className="text-xs font-mono text-slate-400 tabular-nums">{comparison.comparedAt}</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
                  <div className="text-slate-400">Old Records</div>
                  <div className="text-lg font-mono font-bold text-slate-200 tabular-nums mt-0.5">{comparison.oldCount}</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
                  <div className="text-slate-400">New Records</div>
                  <div className="text-lg font-mono font-bold text-cyan-300 tabular-nums mt-0.5">{comparison.newCount}</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
                  <div className="text-slate-400">Added (New)</div>
                  <div className="text-lg font-mono font-bold text-emerald-300 tabular-nums mt-0.5">{comparison.addedCount}</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
                  <div className="text-slate-400">Updated</div>
                  <div className="text-lg font-mono font-bold text-amber-300 tabular-nums mt-0.5">{comparison.updatedCount}</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
                  <div className="text-slate-400">Missing (Preserved)</div>
                  <div className="text-lg font-mono font-bold text-rose-300 tabular-nums mt-0.5">{comparison.missingCount}</div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
                  <div className="text-slate-400">Unchanged</div>
                  <div className="text-lg font-mono font-bold text-slate-300 tabular-nums mt-0.5">{comparison.unchangedCount}</div>
                </div>
              </div>

              {comparison.updatedItems?.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-amber-300">Updated Records &amp; Field Changes</div>
                  <div className="overflow-x-auto border border-slate-800 rounded-lg">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="px-3 py-2 font-medium">Title</th>
                          <th className="px-3 py-2 font-medium">Path</th>
                          <th className="px-3 py-2 font-medium">Changed Fields</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {comparison.updatedItems.slice(0, 20).map((u: any) => (
                          <tr key={u.path} className="hover:bg-slate-950/60">
                            <td className="px-3 py-2 text-slate-200 font-medium">{u.title}</td>
                            <td className="px-3 py-2 font-mono text-slate-400">{u.path}</td>
                            <td className="px-3 py-2 text-slate-300 font-mono text-[11px]">
                              {u.diffs.map((d: any) => `${d.field}: ${String(d.oldValue)} -> ${String(d.newValue)}`).join(' | ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* URL Registry Table */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-3">
            <h3 className="text-sm font-semibold text-white">Tracked URL Registry (Active vs Replaced / Expired)</h3>
            <div className="overflow-x-auto border border-slate-800 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-medium">URL</th>
                    <th className="px-3 py-2 font-medium">Role</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium text-right">HTTP</th>
                    <th className="px-3 py-2 font-medium text-right">Records</th>
                    <th className="px-3 py-2 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {(overview.urlConfig?.registry || []).map((reg: any, i: number) => (
                    <tr key={`${reg.url}-${i}`} className="hover:bg-slate-950/60">
                      <td className="px-3 py-2.5 font-mono text-slate-200">{reg.url}</td>
                      <td className="px-3 py-2.5 text-slate-400">{reg.role}</td>
                      <td className="px-3 py-2.5">
                        <StatusBadge
                          status={
                            reg.status === 'ACTIVE'
                              ? 'PASS'
                              : reg.status === 'UNREACHABLE' || reg.status === 'EXPIRED'
                                ? 'WARNING'
                                : 'PASS'
                          }
                        />
                        <span className="ml-2 text-[11px] font-mono text-slate-400">{reg.status}</span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-right tabular-nums text-slate-300">{reg.httpStatus ?? '—'}</td>
                      <td className="px-3 py-2.5 font-mono text-right tabular-nums text-slate-300">{reg.recordCount}</td>
                      <td className="px-3 py-2.5 text-slate-400">{reg.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: STREAM HEALTH CHECKER (WORKING VS BROKEN) */}
      {overview && subTab === 'streams' && (
        <div className="flex flex-col gap-6">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Video className="w-4 h-4 text-cyan-400" />
                  <span>Stream URLs Health &amp; Availability Checker</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Live probe testing for each stored movie/series to determine whether upstream HLS streams are currently ACTIVE (WORKING) or EXPIRED/BROKEN.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>Batch Limit:</span>
                  <select
                    value={streamCheckLimit}
                    onChange={(e) => setStreamCheckLimit(Number(e.target.value))}
                    className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    <option value={6}>6 Titles</option>
                    <option value={12}>12 Titles</option>
                    <option value={20}>20 Titles</option>
                    <option value={25}>25 Titles</option>
                    <option value={50}>50 Titles</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleRunStreamCheck}
                  disabled={Boolean(actionLoading)}
                  className="inline-flex items-center gap-2 px-5 py-2 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-lg transition whitespace-nowrap shrink-0"
                >
                  {actionLoading === 'stream-check' ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Video className="w-4 h-4 shrink-0" />
                  )}
                  <span>{actionLoading === 'stream-check' ? 'Checking Streams Live...' : 'Check Stream URLs Live'}</span>
                </button>
              </div>
            </div>

            {/* Dedicated Folder Banner & Downloads */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <div className="font-semibold text-slate-200 flex items-center gap-2">
                  <Archive className="w-4 h-4 text-cyan-400" />
                  <span>Saved Folder: <code className="font-mono text-cyan-300">data/url-replacement/stream-health/</code></span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Separated lists persisted automatically in <code className="text-slate-300">working-streams.json</code> &amp; <code className="text-slate-300">broken-streams.json</code> (also bundled inside the ZIP folder <code className="text-slate-300">stream-health/</code>).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href="/api/url-replacement/download?format=working-streams"
                  download="working-streams.json"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 rounded-lg text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Working Streams JSON</span>
                </a>
                <a
                  href="/api/url-replacement/download?format=broken-streams"
                  download="broken-streams.json"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 rounded-lg text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Broken Streams JSON</span>
                </a>
                <a
                  href="/api/url-replacement/download?format=stream-health"
                  download="stream-health-complete-report.json"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Full Health Report JSON</span>
                </a>
              </div>
            </div>

            {!streamCheckResult && (
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-6 text-center space-y-2 text-xs text-slate-400">
                <p>No live stream check has been run yet. Click <strong className="text-cyan-300">Check Stream URLs Live</strong> above to test upstream HLS playlists with Referer verification and sort Working vs Broken URLs into this folder.</p>
              </div>
            )}

            {streamCheckResult && (
              <div className="space-y-4 pt-2">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400">Total Checked</div>
                    <div className="text-lg font-mono font-bold text-white tabular-nums mt-0.5">{streamCheckResult.totalChecked}</div>
                  </div>
                  <div className="bg-slate-950 border border-emerald-500/30 rounded-lg p-3">
                    <div className="text-emerald-400">Working (Active)</div>
                    <div className="text-lg font-mono font-bold text-emerald-300 tabular-nums mt-0.5">{streamCheckResult.workingCount}</div>
                  </div>
                  <div className="bg-slate-950 border border-rose-500/30 rounded-lg p-3">
                    <div className="text-rose-400">Broken (Expired)</div>
                    <div className="text-lg font-mono font-bold text-rose-300 tabular-nums mt-0.5">{streamCheckResult.brokenCount}</div>
                  </div>
                  <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400">Checked At</div>
                    <div className="text-[11px] font-mono text-slate-300 truncate mt-1">{streamCheckResult.checkedAt}</div>
                  </div>
                </div>

                {/* Filter Pills */}
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setStreamFilter('ALL')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      streamFilter === 'ALL'
                        ? 'bg-cyan-500 text-slate-950'
                        : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    All Streams ({streamCheckResult.results.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStreamFilter('WORKING')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      streamFilter === 'WORKING'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-slate-950 border border-slate-800 text-emerald-400 hover:text-emerald-300'
                    }`}
                  >
                    Working Only ({streamCheckResult.workingCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStreamFilter('BROKEN')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      streamFilter === 'BROKEN'
                        ? 'bg-rose-500 text-slate-950'
                        : 'bg-slate-950 border border-slate-800 text-rose-400 hover:text-rose-300'
                    }`}
                  >
                    Broken / Expired ({streamCheckResult.brokenCount})
                  </button>
                </div>

                <div className="overflow-x-auto border border-slate-800 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-3 py-2 font-medium">Title &amp; Path</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium text-right">HTTP</th>
                        <th className="px-3 py-2 font-medium text-right">Latency</th>
                        <th className="px-3 py-2 font-medium">Stream / Error Details</th>
                        <th className="px-3 py-2 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {streamCheckResult.results
                        .filter((r: any) => streamFilter === 'ALL' || r.status === streamFilter)
                        .map((r: any) => (
                          <tr key={r.path} className="hover:bg-slate-950/60">
                            <td className="px-3 py-2.5">
                              <div className="font-semibold text-slate-200">{r.title}</div>
                              <div className="font-mono text-[11px] text-slate-400">{r.path}</div>
                            </td>
                            <td className="px-3 py-2.5">
                              <StatusBadge status={r.status === 'WORKING' ? 'PASS' : 'FAIL'} />
                            </td>
                            <td className="px-3 py-2.5 font-mono text-right tabular-nums text-slate-300">
                              {r.httpStatus ?? '—'}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-right tabular-nums text-slate-400">
                              {r.latencyMs}ms
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] space-y-1">
                              {r.error && (
                                <div className="text-rose-400">{r.error}</div>
                              )}
                              {r.streamUrl ? (
                                <span className="text-cyan-400 truncate block max-w-xs" title={r.streamUrl}>
                                  {r.streamUrl}
                                </span>
                              ) : !r.error ? (
                                <span className="text-rose-400">No stream URL</span>
                              ) : null}
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              {r.status === 'WORKING' && onPlayItem && (
                                <button
                                  type="button"
                                  onClick={() => onPlayItem(r.path)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 rounded text-[11px] font-semibold"
                                >
                                  <Play className="w-3 h-3" />
                                  <span>Play</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: 11 REAL TESTS & COMPLETE SYSTEM AUDIT */}
      {overview && subTab === 'audit' && (
        <div className="flex flex-col gap-6">
          {!audit ? (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center space-y-3">
              <p className="text-xs text-slate-400">
                No audit report has been executed yet. Click the button below to run all 11 real tests live and audit every button, API, URL, and storage store.
              </p>
              <button
                type="button"
                onClick={handleRunAudit}
                disabled={Boolean(actionLoading)}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs rounded-lg transition"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Execute All 11 Real Tests &amp; System Audit Now</span>
              </button>
            </div>
          ) : (
            <>
              {/* Audit Summary Counts */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-white">Complete System Audit Summary</h3>
                    <p className="text-xs text-slate-400 mt-0.5">{audit.honestSummary}</p>
                  </div>
                  <span className="text-xs font-mono text-slate-400 tabular-nums">{audit.dateFormatted}</span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
                  <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
                    <div className="text-slate-400">Total Audited</div>
                    <div className="text-lg font-mono font-bold text-white tabular-nums mt-0.5">{audit.totalFeatures}</div>
                  </div>
                  <div className="bg-slate-950 border border-emerald-500/30 rounded-lg p-3">
                    <div className="text-emerald-400">PASS</div>
                    <div className="text-lg font-mono font-bold text-emerald-300 tabular-nums mt-0.5">{audit.counts.PASS}</div>
                  </div>
                  <div className="bg-slate-950 border border-rose-500/30 rounded-lg p-3">
                    <div className="text-rose-400">FAIL</div>
                    <div className="text-lg font-mono font-bold text-rose-300 tabular-nums mt-0.5">{audit.counts.FAIL}</div>
                  </div>
                  <div className="bg-slate-950 border border-amber-500/30 rounded-lg p-3">
                    <div className="text-amber-400">WARNING</div>
                    <div className="text-lg font-mono font-bold text-amber-300 tabular-nums mt-0.5">{audit.counts.WARNING}</div>
                  </div>
                  <div className="bg-slate-950 border border-sky-500/30 rounded-lg p-3">
                    <div className="text-sky-400">PENDING</div>
                    <div className="text-lg font-mono font-bold text-sky-300 tabular-nums mt-0.5">{audit.counts.PENDING}</div>
                  </div>
                  <div className="bg-slate-950 border border-slate-700 rounded-lg p-3">
                    <div className="text-slate-400">NOT IMPL.</div>
                    <div className="text-lg font-mono font-bold text-slate-300 tabular-nums mt-0.5">{audit.counts.NOT_IMPLEMENTED}</div>
                  </div>
                  <div className="bg-slate-950 border border-purple-500/30 rounded-lg p-3">
                    <div className="text-purple-400">BLOCKED</div>
                    <div className="text-lg font-mono font-bold text-purple-300 tabular-nums mt-0.5">{audit.counts.BLOCKED}</div>
                  </div>
                </div>
              </div>

              {/* 11 Real Automated Test Categories */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-3">
                <h3 className="text-sm font-semibold text-white">11 Real Automatic Testing Categories</h3>
                <div className="overflow-x-auto border border-slate-800 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-3 py-2 font-medium">Category &amp; Test</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium text-right">Time</th>
                        <th className="px-3 py-2 font-medium">Observed Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {audit.tests.map((t: any) => (
                        <tr key={t.id} className="hover:bg-slate-950/60">
                          <td className="px-3 py-2.5">
                            <div className="font-medium text-slate-200">{t.category}</div>
                            <div className="text-[11px] text-slate-400">{t.name}</div>
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusBadge status={t.status} />
                          </td>
                          <td className="px-3 py-2.5 font-mono text-right tabular-nums text-slate-400">{t.durationMs}ms</td>
                          <td className="px-3 py-2.5 text-slate-300">
                            <div>{t.details}</div>
                            {t.cause && (
                              <div className="text-[11px] text-rose-300 mt-1">
                                Cause: {t.cause} · Affected: {t.affectedFeature} · Solution: {t.solution}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Full System Audit Matrix */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-3">
                <h3 className="text-sm font-semibold text-white">Complete Feature, Button, API, URL &amp; Storage Matrix</h3>
                <div className="overflow-x-auto border border-slate-800 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-3 py-2 font-medium">Area</th>
                        <th className="px-3 py-2 font-medium">Feature / Component</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Audit Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {audit.auditMatrix.map((row: any) => (
                        <tr key={row.id} className="hover:bg-slate-950/60">
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-400">{row.area}</td>
                          <td className="px-3 py-2 font-medium text-slate-200">{row.name}</td>
                          <td className="px-3 py-2">
                            <StatusBadge status={row.status} />
                          </td>
                          <td className="px-3 py-2 text-slate-300">{row.details}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 4: BACKUPS, ROLLBACK & HISTORY */}
      {overview && subTab === 'backups' && (
        <div className="flex flex-col gap-6">
          {/* Verified Backups & Rollback */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Archive className="w-4 h-4 text-cyan-400" />
                  <span>Verified Pre-Update Backups &amp; Safe Rollback</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Every URL replacement creates a SHA-256 verified snapshot before modifying state.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCreateBackup}
                disabled={Boolean(actionLoading)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium rounded-lg transition whitespace-nowrap shrink-0"
              >
                {actionLoading === 'backup' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
                <span>Create Backup Now</span>
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-800 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-medium">Backup File</th>
                    <th className="px-3 py-2 font-medium">Reason</th>
                    <th className="px-3 py-2 font-medium">SHA-256</th>
                    <th className="px-3 py-2 font-medium text-right">Size</th>
                    <th className="px-3 py-2 font-medium text-right">Rollback</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {(overview.backups || []).map((b: any) => (
                    <tr key={b.fileName} className="hover:bg-slate-950/60">
                      <td className="px-3 py-2.5 font-mono text-slate-200">{b.fileName}</td>
                      <td className="px-3 py-2.5 text-slate-400">{b.reason}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400">{b.checksum?.slice(0, 16)}...</td>
                      <td className="px-3 py-2.5 font-mono text-right tabular-nums text-slate-300">
                        {(b.sizeBytes / 1024).toFixed(1)} KB
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {confirmRollbackFile === b.fileName ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRollback(b.fileName)}
                              disabled={Boolean(actionLoading)}
                              className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold rounded text-[11px]"
                            >
                              Confirm Restore
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRollbackFile('')}
                              className="px-2 py-1 bg-slate-800 text-slate-300 rounded text-[11px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRollbackFile(b.fileName)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[11px]"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Rollback</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Update History */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <History className="w-4 h-4 text-cyan-400" />
              <span>URL Replacement &amp; Automatic Data Update History</span>
            </h3>
            {(!overview.history || overview.history.length === 0) ? (
              <p className="text-xs text-slate-400">No URL replacement updates executed yet.</p>
            ) : (
              <div className="overflow-x-auto border border-slate-800 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-3 py-2 font-medium">Timestamp</th>
                      <th className="px-3 py-2 font-medium">Old -&gt; New URL</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium text-right">Diff (+ / ~ / - / =)</th>
                      <th className="px-3 py-2 font-medium">Backup</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {overview.history.map((h: any) => (
                      <tr key={h.id} className="hover:bg-slate-950/60">
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400 tabular-nums">{h.executedAt}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-200">
                          {h.oldUrl} -&gt; {h.newUrl}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge status={h.status === 'SUCCESS' ? 'PASS' : 'FAIL'} />
                        </td>
                        <td className="px-3 py-2.5 font-mono text-right tabular-nums text-slate-300">
                          +{h.comparison.addedCount} / ~{h.comparison.updatedCount} / -{h.comparison.missingCount} / ={h.comparison.unchangedCount}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400">{h.backupFile}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
