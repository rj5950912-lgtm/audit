import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  Filter,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface WorkingStreamEntry {
  id: string;
  title: string;
  letter: string;
  type: 'movie' | 'series';
  year: string;
  quality: string;
  poster: string;
  genres: string[];
  langs: string[];
  path: string;
  sourceUrl: string;
  status: 'WORKING';
  httpStatus: number | null;
  latencyMs: number;
  checkedAt: string;
  directStreamUrl: string;
  extractApiUrl?: string;
  playableProxyUrl: string;
  onDemandStreamUrl: string;
  requiresReferer: string;
}

interface LetterSlot {
  letter: string;
  catalogCount: number;
  checkedCount: number;
  workingCount: number;
  brokenCount: number;
  m3uUrl: string;
  m3uDownloadUrl: string;
  jsonUrl: string;
  jsonDownloadUrl: string;
}

interface ScanState {
  scanning: boolean;
  letter: string;
  total: number;
  completed: number;
  workingCount: number;
  brokenCount: number;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string;
}

interface WorkingStreamsStatusResponse {
  ok: boolean;
  generatedAt: string;
  source: string;
  filter: {
    letter: string;
    type: string;
    q: string;
    urlMode: 'proxy' | 'direct' | 'ondemand';
  };
  scanState: ScanState;
  summary: {
    totalCatalogTitles: number;
    totalCheckedStreams: number;
    totalWorkingStreams: number;
    totalBrokenStreams: number;
    filteredWorkingCount: number;
    workingByLetter: Record<string, number>;
  };
  aToZ: Record<string, LetterSlot>;
  byLetter: Record<string, WorkingStreamEntry[]>;
  workingStreams: WorkingStreamEntry[];
}

interface WorkingStreamsAtoZSectionProps {
  onPlayItem?: (pathOrUrl: string) => void;
}

const LETTERS_ORDER = [
  'ALL',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '#',
];

export const WorkingStreamsAtoZSection: React.FC<WorkingStreamsAtoZSectionProps> = ({ onPlayItem }) => {
  const [selectedLetter, setSelectedLetter] = useState<string>('ALL');
  const [selectedType, setSelectedType] = useState<'ALL' | 'movie' | 'series'>('ALL');
  const [urlMode, setUrlMode] = useState<'proxy' | 'direct' | 'ondemand'>('proxy');
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [visibleLimit, setVisibleLimit] = useState<number>(80);

  const [data, setData] = useState<WorkingStreamsStatusResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [scanningLetter, setScanningLetter] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');

  const [previewKind, setPreviewKind] = useState<'m3u' | 'json' | null>(null);
  const [previewText, setPreviewText] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);

  const [epPreIndex, setEpPreIndex] = useState<{
    totalEpisodes: number;
    readyCount: number;
    pendingCount: number;
    failedCount: number;
    progressPct: number;
    running: boolean;
    mode: string;
    autoRefreshIntervalMinutes: number;
    ttlHours: number;
    lastSavedAt: string | null;
  } | null>(null);
  const [epPreIndexTriggering, setEpPreIndexTriggering] = useState<boolean>(false);

  const buildQueryString = useCallback(
    (overrideLetter?: string, extra?: Record<string, string>) => {
      const p = new URLSearchParams({
        letter: overrideLetter ?? selectedLetter,
        type: selectedType,
        q: searchQuery,
        urlMode,
      });
      if (extra) {
        for (const [k, v] of Object.entries(extra)) {
          p.set(k, v);
        }
      }
      return p.toString();
    },
    [selectedLetter, selectedType, searchQuery, urlMode]
  );

  const loadStatus = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg('');
      try {
        const resp = await fetch(`/api/url-replacement/working-streams/status?${buildQueryString()}`);
        const json = await resp.json();
        if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`);
        setData(json);
      } catch (err: any) {
        setErrorMsg(err?.message || 'Failed to load working streams status');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [buildQueryString]
  );

  const loadEpisodePreIndexStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/episodes/preindex/status');
      const json = await resp.json();
      if (resp.ok && json.ok) {
        setEpPreIndex(json);
      }
    } catch {
      // non-fatal status check
    }
  }, []);

  useEffect(() => {
    loadStatus(false);
    loadEpisodePreIndexStatus();
  }, [loadStatus, loadEpisodePreIndexStatus]);

  // Poll automatically while full A-Z background scan or episode pre-index is active
  useEffect(() => {
    if (!data?.scanState?.scanning && !epPreIndex?.running) return;
    const timer = setInterval(() => {
      if (data?.scanState?.scanning) loadStatus(true);
      if (epPreIndex?.running) loadEpisodePreIndexStatus();
    }, 2000);
    return () => clearInterval(timer);
  }, [data?.scanState?.scanning, epPreIndex?.running, loadStatus, loadEpisodePreIndexStatus]);

  const handleRunEpisodePreIndex = async (forceRefreshAll = false) => {
    setEpPreIndexTriggering(true);
    try {
      const resp = await fetch('/api/episodes/preindex/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRefreshAll }),
      });
      const json = await resp.json();
      if (resp.ok && json.ok) {
        setEpPreIndex(json);
      }
    } catch {
      // handled silently
    } finally {
      setEpPreIndexTriggering(false);
    }
  };

  const [downloadingZip, setDownloadingZip] = useState<boolean>(false);

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  const handleDownloadZip = async () => {
    setDownloadingZip(true);
    try {
      const resp = await fetch('/api/url-replacement/working-streams/export.zip');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hdplay4u-working-streams-A-to-Z-with-API.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(`API Folder ZIP download failed: ${err?.message || 'Server error'}`);
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleScanLetterOrAll = async (letter: string, mode: 'all' | 'letter') => {
    setScanningLetter(mode === 'all' ? 'ALL' : letter);
    setErrorMsg('');
    try {
      const resp = await fetch('/api/url-replacement/working-streams/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ letter, mode }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`);
      await loadStatus(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Stream verification scan failed');
    } finally {
      setScanningLetter('');
    }
  };

  const handleOpenPreview = async (kind: 'm3u' | 'json') => {
    setPreviewKind(kind);
    setPreviewLoading(true);
    setPreviewText('');
    setErrorMsg('');
    try {
      const endpoint =
        kind === 'm3u'
          ? `/api/url-replacement/working-streams/export.m3u?${buildQueryString()}`
          : `/api/url-replacement/working-streams/export.json?${buildQueryString()}`;
      const resp = await fetch(endpoint);
      const text = await resp.text();
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      setPreviewText(text);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load preview');
    } finally {
      setPreviewLoading(false);
    }
  };

  const activeM3uDownloadHref = useMemo(
    () => `/api/url-replacement/working-streams/export.m3u?${buildQueryString(undefined, { download: '1' })}`,
    [buildQueryString]
  );

  const activeJsonDownloadHref = useMemo(
    () => `/api/url-replacement/working-streams/export.json?${buildQueryString(undefined, { download: '1' })}`,
    [buildQueryString]
  );

  const activeM3uShareUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/api/url-replacement/working-streams/export.m3u?${buildQueryString()}`;
  }, [buildQueryString]);

  const activeJsonShareUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/api/url-replacement/working-streams/export.json?${buildQueryString()}`;
  }, [buildQueryString]);

  const summary = data?.summary;
  const scanState = data?.scanState;
  const scanPct =
    scanState && scanState.total > 0 ? Math.min(100, Math.round((scanState.completed / scanState.total) * 100)) : 0;

  return (
    <div className="flex flex-col gap-5">
      {/* Header Banner */}
      <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold uppercase tracking-wider">
              <Radio className="w-3.5 h-3.5" />
              <span>Active Working Streams • A to Z Section</span>
            </span>
            {data?.source && (
              <span className="text-[11px] font-mono text-slate-400">Source: {data.source}</span>
            )}
          </div>
          <h2 className="text-lg font-bold text-white">
            Live Verified Working Stream URLs — A to Z M3U &amp; JSON Download Center
          </h2>
          <p className="text-xs text-slate-400 max-w-3xl">
            Includes only active <code className="text-emerald-300">WORKING</code> streams verified live for valid{' '}
            <code className="text-slate-200">#EXTM3U</code> HLS manifests (dead/broken URLs are excluded), sorted A–Z for
            single-letter or complete catalog M3U &amp; JSON download.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => handleScanLetterOrAll('ALL', 'all')}
            disabled={Boolean(scanState?.scanning) || scanningLetter !== ''}
            className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs transition disabled:opacity-50"
          >
            {scanState?.scanning || scanningLetter === 'ALL' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
            <span>
              {scanState?.scanning
                ? `Scanning All (${scanState.completed}/${scanState.total})...`
                : `Verify All A–Z (${summary?.totalCatalogTitles ?? 0} Titles)`}
            </span>
          </button>

          {selectedLetter !== 'ALL' && (
            <button
              onClick={() => handleScanLetterOrAll(selectedLetter, 'letter')}
              disabled={Boolean(scanState?.scanning) || scanningLetter !== ''}
              className="flex items-center gap-2 px-3.5 py-2.5 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 rounded-xl text-xs font-semibold transition disabled:opacity-50"
            >
              {scanningLetter === selectedLetter ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Verify Letter {selectedLetter} Live</span>
            </button>
          )}

          <button
            onClick={() => loadStatus(false)}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-medium transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Live Background Scan Progress */}
      {scanState?.scanning && (
        <div className="bg-slate-900 border border-emerald-500/40 rounded-2xl p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-emerald-300 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Live A–Z Stream Verification in Progress ({scanState.completed} / {scanState.total} checked • {scanPct}%)
            </span>
            <span className="font-mono text-slate-300">
              Working: <strong className="text-emerald-400">{scanState.workingCount}</strong> | Broken:{' '}
              <strong className="text-rose-400">{scanState.brokenCount}</strong>
            </span>
          </div>
          <div className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${scanPct}%` }}
            />
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-950/60 border border-rose-500/40 text-rose-200 rounded-2xl p-3.5 text-xs flex items-center gap-2">
          <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 4 Summary Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 uppercase font-semibold">Total A–Z Catalog</div>
          <div className="text-2xl font-bold text-white mt-1">{summary?.totalCatalogTitles ?? 0}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Movies &amp; Web Series</div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 uppercase font-semibold">Live Checked</div>
          <div className="text-2xl font-bold text-cyan-300 mt-1">{summary?.totalCheckedStreams ?? 0}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Verified with #EXTM3U check</div>
        </div>
        <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-4">
          <div className="text-[11px] text-emerald-300 uppercase font-semibold">Working Streams (Ready)</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1">{summary?.totalWorkingStreams ?? 0}</div>
          <div className="text-[11px] text-emerald-400/70 mt-0.5">Included in .M3U &amp; .JSON exports</div>
        </div>
        <div className="bg-slate-900 border border-rose-500/25 rounded-2xl p-4">
          <div className="text-[11px] text-rose-300 uppercase font-semibold">Broken / Filtered Out</div>
          <div className="text-2xl font-bold text-rose-400 mt-1">{summary?.totalBrokenStreams ?? 0}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Excluded from working exports</div>
        </div>
      </div>

      {/* Episode 2..N Background Pre-Indexing & Auto-Refresh Status */}
      {epPreIndex && (
        <div className="bg-slate-900 border border-indigo-500/30 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-white">
              {epPreIndex.running ? (
                <Loader2 className="w-4 h-4 text-indigo-400 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-indigo-400" />
              )}
              <span>
                Episode 2..N Direct CDN Pre-Index &amp; Auto-Refresh ({epPreIndex.readyCount} / {epPreIndex.totalEpisodes} Episodes Ready • {epPreIndex.progressPct}%)
              </span>
              <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[10px] font-mono">
                Auto-Refresh: {epPreIndex.autoRefreshIntervalMinutes}m • TTL {epPreIndex.ttlHours}h
              </span>
            </div>
            <div className="text-[11px] text-slate-400">
              Pre-indexes Episode 2..N direct CDN URLs in background batches and refreshes before expiry or HTTP 403/404.
              {epPreIndex.pendingCount > 0 && ` Pending: ${epPreIndex.pendingCount}`}
              {epPreIndex.failedCount > 0 && ` • Retrying Failed: ${epPreIndex.failedCount}`}
            </div>
            {epPreIndex.running && (
              <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800 mt-1">
                <div
                  className="h-full bg-indigo-500 transition-all duration-300"
                  style={{ width: `${epPreIndex.progressPct}%` }}
                />
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleRunEpisodePreIndex(false)}
              disabled={epPreIndex.running || epPreIndexTriggering}
              className="flex items-center gap-1.5 px-3 py-2 bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-200 rounded-xl text-xs font-semibold transition disabled:opacity-50"
            >
              {epPreIndex.running || epPreIndexTriggering ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{epPreIndex.running ? 'Pre-Indexing...' : 'Sync Missing Episodes'}</span>
            </button>
            <button
              onClick={() => handleRunEpisodePreIndex(true)}
              disabled={epPreIndex.running || epPreIndexTriggering}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-medium transition disabled:opacity-50"
            >
              <span>Force Refresh All</span>
            </button>
          </div>
        </div>
      )}

      {/* Download & Filter Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              <button
                onClick={() => setUrlMode('proxy')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  urlMode === 'proxy' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                Playable Proxy (/api/hls)
              </button>
              <button
                onClick={() => setUrlMode('ondemand')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  urlMode === 'ondemand' ? 'bg-indigo-400 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                Always-Fresh Resolver (/api/stream.m3u8)
              </button>
              <button
                onClick={() => setUrlMode('direct')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  urlMode === 'direct' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                Direct CDN .m3u8
              </button>
            </div>

            <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              {(['ALL', 'movie', 'series'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setSelectedType(t)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold uppercase transition ${
                    selectedType === t ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t === 'ALL' ? 'All Types' : t}
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearchQuery(searchInput);
            }}
            className="flex items-center gap-2 flex-1 max-w-md"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Filter working streams (title, path, CDN)..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-medium"
            >
              Filter
            </button>
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSearchQuery('');
                }}
                className="px-2.5 py-2 bg-slate-950 border border-slate-800 text-slate-400 hover:text-white rounded-xl text-xs"
              >
                Clear
              </button>
            )}
          </form>
        </div>

        {/* Main Download Buttons for Current Selection */}
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>
                Selected Export: {selectedLetter === 'ALL' ? 'Complete A–Z' : `Letter ${selectedLetter}`} (
                {summary?.filteredWorkingCount ?? 0} Active Working Streams)
              </span>
            </div>
            <div className="text-[11px] text-slate-400">
              {urlMode === 'proxy'
                ? 'M3U contains playable /api/hls URLs (works directly in VLC, IPTV apps, and browsers without Referer).'
                : urlMode === 'ondemand'
                  ? 'M3U contains /api/stream.m3u8 live resolver links (auto-extracts fresh CDN URL every time you play).'
                  : 'M3U contains direct upstream .m3u8 links with #EXTVLCOPT:http-referrer headers.'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={activeM3uDownloadHref}
              className="flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs transition"
            >
              <Download className="w-4 h-4" />
              <span>Download Working .M3U</span>
            </a>

            <a
              href={activeJsonDownloadHref}
              className="flex items-center gap-2 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-xl text-xs transition"
            >
              <FileJson className="w-4 h-4" />
              <span>Download Working .JSON</span>
            </a>

            <button
              onClick={handleDownloadZip}
              disabled={downloadingZip}
              className="flex items-center gap-2 px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-xl text-xs transition disabled:opacity-50"
              title="Includes all A-Z Working Streams (.M3U & .JSON) + Movies, Web Series, Seasons & Episodes with API links"
            >
              {downloadingZip ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
              <span>{downloadingZip ? 'Building & Downloading ZIP...' : 'Download A–Z + API (.ZIP)'}</span>
            </button>

            <button
              onClick={() => copyText('m3u-url', activeM3uShareUrl)}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-medium"
            >
              {copiedKey === 'm3u-url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'm3u-url' ? 'Copied .M3U URL' : 'Copy .M3U URL'}</span>
            </button>

            <button
              onClick={() => copyText('json-url', activeJsonShareUrl)}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-medium"
            >
              {copiedKey === 'json-url' ? <Check className="w-3.5 h-3.5 text-cyan-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'json-url' ? 'Copied .JSON URL' : 'Copy .JSON URL'}</span>
            </button>

            <button
              onClick={() => handleOpenPreview('m3u')}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-900 border border-slate-700 hover:border-emerald-500/50 text-emerald-300 rounded-xl text-xs font-medium"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Preview .M3U</span>
            </button>

            <button
              onClick={() => handleOpenPreview('json')}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-900 border border-slate-700 hover:border-cyan-500/50 text-cyan-300 rounded-xl text-xs font-medium"
            >
              <FileJson className="w-3.5 h-3.5" />
              <span>Preview .JSON</span>
            </button>
          </div>
        </div>

        {/* Live Preview Box */}
        {previewKind && (
          <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-mono font-bold text-emerald-300">
                Live {previewKind.toUpperCase()} Preview ({selectedLetter === 'ALL' ? 'A-to-Z' : `Letter ${selectedLetter}`})
              </span>
              <div className="flex items-center gap-2">
                {previewText && (
                  <button
                    onClick={() => copyText('preview-body', previewText)}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-[11px]"
                  >
                    {copiedKey === 'preview-body' ? 'Copied!' : 'Copy Content'}
                  </button>
                )}
                <button
                  onClick={() => setPreviewKind(null)}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[11px]"
                >
                  Close
                </button>
              </div>
            </div>
            {previewLoading ? (
              <div className="p-6 text-xs text-slate-400 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Generating live {previewKind.toUpperCase()} output...</span>
              </div>
            ) : (
              <pre className="p-4 text-[11px] font-mono text-emerald-300 overflow-x-auto max-h-72 leading-relaxed">
                {previewText}
              </pre>
            )}
          </div>
        )}
      </div>

      {/* A-Z Letter Grid */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Filter className="w-4 h-4 text-emerald-400" />
            <span>A to Z Per-Letter Working Stream Downloads (.M3U &amp; .JSON)</span>
          </h3>
          <span className="text-[11px] text-slate-400">
            Click <strong>Verify</strong> on any letter to check its live streams now, then download .M3U or .JSON
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7 gap-2.5">
          {LETTERS_ORDER.map((letter) => {
            const slot = data?.aToZ?.[letter];
            const isSelected = selectedLetter === letter;
            const workingCount = slot?.workingCount ?? 0;
            const catalogCount = slot?.catalogCount ?? 0;
            const checkedCount = slot?.checkedCount ?? 0;
            const qLetter = encodeURIComponent(letter);
            const letterM3u = `/api/url-replacement/working-streams/export.m3u?letter=${qLetter}&type=${selectedType}&urlMode=${urlMode}&download=1`;
            const letterJson = `/api/url-replacement/working-streams/export.json?letter=${qLetter}&type=${selectedType}&urlMode=${urlMode}&download=1`;

            return (
              <div
                key={letter}
                className={`rounded-xl border p-3 flex flex-col justify-between gap-2 transition ${
                  isSelected
                    ? 'bg-emerald-500/10 border-emerald-400'
                    : workingCount > 0
                    ? 'bg-slate-950 border-emerald-500/30 hover:border-emerald-400/60'
                    : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <button
                    onClick={() => setSelectedLetter(letter)}
                    className="text-left group"
                    title={`Filter list by ${letter}`}
                  >
                    <span className="text-sm font-mono font-bold text-white group-hover:text-emerald-300">
                      {letter}
                    </span>
                  </button>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                      workingCount > 0 ? 'bg-emerald-500/20 text-emerald-300 font-bold' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {workingCount} OK
                  </span>
                </div>

                <div className="text-[10px] text-slate-500 font-mono">
                  {checkedCount}/{catalogCount} checked
                </div>

                <div className="flex items-center gap-1 pt-1 border-t border-slate-800/80">
                  <a
                    href={letterM3u}
                    className="flex-1 text-center py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 text-[10px] font-bold transition"
                    title={`Download ${letter} Working .M3U`}
                  >
                    .M3U
                  </a>
                  <a
                    href={letterJson}
                    className="flex-1 text-center py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/30 text-cyan-300 text-[10px] font-bold transition"
                    title={`Download ${letter} Working .JSON`}
                  >
                    .JSON
                  </a>
                  {letter !== 'ALL' && (
                    <button
                      onClick={() => handleScanLetterOrAll(letter, 'letter')}
                      disabled={Boolean(scanState?.scanning) || scanningLetter !== ''}
                      className="px-1.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-semibold disabled:opacity-40"
                      title={`Verify live streams starting with ${letter}`}
                    >
                      {scanningLetter === letter ? '...' : 'Scan'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Verified Active Working Streams List (A-Z) */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">
              Verified Active Working Stream URLs ({data?.workingStreams?.length ?? 0})
            </h3>
            <span className="text-[11px] font-mono text-slate-400">Sorted A–Z</span>
          </div>
          <span className="text-[11px] text-slate-400">
            Showing active <code className="text-emerald-300">.m3u8</code> streams for{' '}
            <strong className="text-white">{selectedLetter === 'ALL' ? 'A–Z' : `Letter ${selectedLetter}`}</strong>
          </span>
        </div>

        {loading && !data ? (
          <div className="p-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading A–Z verified working streams...</span>
          </div>
        ) : !data?.workingStreams?.length ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-xs text-slate-400">
              No verified <code className="text-emerald-300">WORKING</code> stream URLs saved for{' '}
              <strong>{selectedLetter === 'ALL' ? 'current filter' : `Letter ${selectedLetter}`}</strong> yet.
            </p>
            {selectedLetter !== 'ALL' ? (
              <button
                onClick={() => handleScanLetterOrAll(selectedLetter, 'letter')}
                disabled={Boolean(scanState?.scanning) || scanningLetter !== ''}
                className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Verify Letter {selectedLetter} Live Now</span>
              </button>
            ) : (
              <button
                onClick={() => handleScanLetterOrAll('ALL', 'all')}
                disabled={Boolean(scanState?.scanning) || scanningLetter !== ''}
                className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Verify All A–Z Streams Now</span>
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {data.workingStreams.slice(0, visibleLimit).map((item) => (
              <div
                key={item.path}
                className="p-4 hover:bg-slate-800/30 transition flex flex-col lg:flex-row lg:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <span className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {item.letter}
                  </span>

                  {item.poster && (
                    <img
                      src={item.poster}
                      alt={item.title}
                      className="w-10 h-14 object-cover rounded-md border border-slate-800 shrink-0 hidden sm:block"
                      loading="lazy"
                    />
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-white">{item.title}</span>
                      {item.year && <span className="text-[11px] text-slate-400">({item.year})</span>}
                      {item.quality && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">
                          {item.quality}
                        </span>
                      )}
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono font-bold">
                        WORKING • HTTP {item.httpStatus ?? 200} • {item.latencyMs}ms
                      </span>
                      <span className="text-[10px] uppercase font-mono text-slate-500">{item.type}</span>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-1.5 text-[11px] font-mono">
                      <div className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 min-w-0">
                        <span className="text-slate-400 truncate" title={item.playableProxyUrl}>
                          <strong className="text-emerald-400">Proxy:</strong> {item.playableProxyUrl}
                        </span>
                        <button
                          onClick={() => copyText(`p-${item.path}`, item.playableProxyUrl)}
                          className="text-emerald-300 hover:text-emerald-200 shrink-0 text-[10px] font-semibold"
                        >
                          {copiedKey === `p-${item.path}` ? 'Copied!' : 'Copy'}
                        </button>
                      </div>

                      <div className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 min-w-0">
                        <span className="text-slate-400 truncate" title={item.onDemandStreamUrl}>
                          <strong className="text-indigo-400">Live API:</strong> {item.onDemandStreamUrl}
                        </span>
                        <button
                          onClick={() => copyText(`o-${item.path}`, item.onDemandStreamUrl)}
                          className="text-indigo-300 hover:text-indigo-200 shrink-0 text-[10px] font-semibold"
                        >
                          {copiedKey === `o-${item.path}` ? 'Copied!' : 'Copy'}
                        </button>
                      </div>

                      <div className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 min-w-0">
                        <span className="text-slate-400 truncate" title={item.directStreamUrl}>
                          <strong className="text-amber-400">Direct:</strong> {item.directStreamUrl}
                        </span>
                        <button
                          onClick={() => copyText(`d-${item.path}`, item.directStreamUrl)}
                          className="text-amber-300 hover:text-amber-200 shrink-0 text-[10px] font-semibold"
                        >
                          {copiedKey === `d-${item.path}` ? 'Copied!' : 'Copy'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {onPlayItem && (
                    <button
                      onClick={() => onPlayItem(item.path)}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold rounded-lg text-xs transition"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Play</span>
                    </button>
                  )}
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition"
                    title="Open source page"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            ))}

            {data.workingStreams.length > visibleLimit && (
              <div className="p-4 flex items-center justify-center gap-3 bg-slate-950/60">
                <button
                  onClick={() => setVisibleLimit((v) => v + 120)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold"
                >
                  Show 120 More ({data.workingStreams.length - visibleLimit} remaining)
                </button>
                <button
                  onClick={() => setVisibleLimit(data.workingStreams.length)}
                  className="px-4 py-2 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 rounded-xl text-xs font-semibold"
                >
                  Show All {data.workingStreams.length} Working Streams
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
