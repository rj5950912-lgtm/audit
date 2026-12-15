import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  Filter,
  Globe,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface VegaPlayItem {
  id: string;
  path: string;
  url: string;
  type: 'movie' | 'series';
  title: string;
  letter: string;
  year: string;
  quality: string;
  genres: string[];
  langs: string[];
  poster: string;
}

interface VegaPlaySectionProps {
  onPlayItem?: (pathOrUrl: string) => void;
}

const LETTERS = ['ALL', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '#'];

export const VegaPlaySection: React.FC<VegaPlaySectionProps> = ({ onPlayItem }) => {
  const [status, setStatus] = useState<any>(null);
  const [items, setItems] = useState<VegaPlayItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedLetter, setSelectedLetter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchInput, setSearchInput] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [bridgeTriggering, setBridgeTriggering] = useState<boolean>(false);
  const [downloadingKey, setDownloadingKey] = useState<string>('');

  const handleFetchAndDownload = async (endpoint: string, filename: string, key: string) => {
    setDownloadingKey(key);
    try {
      const resp = await fetch(endpoint);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(`Download failed: ${err?.message || 'Server error'}`);
    } finally {
      setDownloadingKey('');
    }
  };

  const loadVegaPlay = useCallback(async (refresh = false) => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [stResp, catResp] = await Promise.all([
        fetch('/api/vegaplay/status'),
        fetch(`/api/vegaplay/catalog?letter=${selectedLetter}&q=${encodeURIComponent(searchQuery)}${refresh ? '&refresh=1' : ''}`),
      ]);
      const stJson = await stResp.json();
      const catJson = await catResp.json();
      if (stResp.ok) setStatus(stJson);
      if (catResp.ok && catJson.ok) {
        setItems(catJson.items || []);
      } else {
        throw new Error(catJson.error || 'Failed to load VegaPlay catalog');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'VegaPlay mirror connection error');
    } finally {
      setLoading(false);
    }
  }, [selectedLetter, searchQuery]);

  useEffect(() => {
    loadVegaPlay(false);
  }, [loadVegaPlay]);

  const handleToggleBridge = async (enable: boolean) => {
    setBridgeTriggering(true);
    try {
      const resp = await fetch('/api/vegaplay/failover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: enable, autoFailover: enable, trigger: true }),
      });
      const json = await resp.json();
      if (resp.ok && json.ok) {
        setStatus((prev: any) => ({ ...prev, bridgeConfig: json.config }));
      }
    } catch {
      // silent
    } finally {
      setBridgeTriggering(false);
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header Banner */}
      <div className="bg-slate-900 border border-purple-500/30 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-purple-500/15 border border-purple-500/30 text-purple-300 text-[11px] font-bold uppercase tracking-wider">
              <Globe className="w-3.5 h-3.5" />
              <span>Backup Mirror • VegaPlay (vegaplay.im)</span>
            </span>
            <span className="text-[11px] font-mono text-emerald-400">
              Status: {status?.ok ? 'Connected & Ready' : 'Connecting...'}
            </span>
          </div>
          <h2 className="text-lg font-bold text-white">
            VegaPlay Backup Mirror &amp; Automatic Failover Bridge
          </h2>
          <p className="text-xs text-slate-400 max-w-3xl">
            VegaPlay serves as an automatic backup mirror source. If primary hdplay4u.tv streams experience rate limits or downtime, this bridge immediately routes requests through vegaplay.im with server-side Referer proxying.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => handleToggleBridge(!status?.bridgeConfig?.enabled)}
            disabled={bridgeTriggering}
            className={`flex items-center gap-2 px-4 py-2.5 font-bold rounded-xl text-xs transition disabled:opacity-50 ${
              status?.bridgeConfig?.enabled
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
          >
            {bridgeTriggering ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            <span>{status?.bridgeConfig?.enabled ? 'Backup Mirror Active (ON)' : 'Enable Backup Mirror'}</span>
          </button>

          <button
            onClick={() => loadVegaPlay(true)}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-medium transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Mirror</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-950/60 border border-rose-500/40 text-rose-200 rounded-2xl p-3.5 text-xs flex items-center gap-2">
          <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Metrics & Bridge Status */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 uppercase font-semibold">Mirror Source</div>
          <div className="text-base font-bold text-white mt-1 truncate">vegaplay.im</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Direct Proxy Active</div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 uppercase font-semibold">Catalog Titles</div>
          <div className="text-2xl font-bold text-purple-300 mt-1">{status?.totalItems ?? items.length}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Available on backup mirror</div>
        </div>
        <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-4">
          <div className="text-[11px] text-emerald-300 uppercase font-semibold">Failover Triggered</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1">{status?.bridgeConfig?.failoverCount ?? 0}</div>
          <div className="text-[11px] text-emerald-400/70 mt-0.5">Automatic failovers logged</div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-[11px] text-slate-400 uppercase font-semibold">Last Failover At</div>
          <div className="text-xs font-mono text-slate-300 mt-1.5 truncate">
            {status?.bridgeConfig?.lastFailoverAt ? new Date(status.bridgeConfig.lastFailoverAt).toLocaleString() : 'None (Stable)'}
          </div>
        </div>
      </div>

      {/* M3U & JSON API Export Panel */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-purple-400" />
            <h3 className="text-sm font-bold text-white">VegaPlay M3U Playlist &amp; JSON API Integration</h3>
          </div>
          <span className="text-[11px] font-mono text-slate-400">Letter Filter: {selectedLetter}</span>
        </div>
        <p className="text-xs text-slate-400">
          Download or connect the VegaPlay backup M3U playlist and JSON API feed directly to your website. If primary streams fail, these endpoints serve as instant backup fallback feeds.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* M3U Playlist Box */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5 text-purple-400" />
                <span>M3U Playlist Export</span>
              </div>
              <p className="text-[11px] text-slate-400">
                Compatible with VLC, IPTV players, and web video players for letter {selectedLetter}.
              </p>
              <div className="text-[10px] font-mono text-purple-300 truncate bg-slate-900 p-2 rounded-lg border border-slate-800">
                {window.location.origin}/api/vegaplay/playlist.m3u?letter={selectedLetter}
              </div>
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-slate-900">
              <button
                onClick={() => handleFetchAndDownload(`/api/vegaplay/playlist.m3u?letter=${selectedLetter}`, `vegaplay-letter-${selectedLetter}.m3u`, 'vegaplay-btn')}
                disabled={downloadingKey === 'vegaplay-btn'}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-purple-500 hover:bg-purple-400 text-slate-950 font-bold rounded-lg text-xs transition disabled:opacity-50"
              >
                {downloadingKey === 'vegaplay-btn' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>Download .m3u</span>
              </button>
              <button
                onClick={() => copyText('vegaplayM3u', `${window.location.origin}/api/vegaplay/playlist.m3u?letter=${selectedLetter}`)}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-medium flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedKey === 'vegaplayM3u' ? 'Copied!' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {/* JSON API Feed Box */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <FileJson className="w-3.5 h-3.5 text-purple-400" />
                <span>JSON API Feed</span>
              </div>
              <p className="text-[11px] text-slate-400">
                Connect your website to fetch backup catalog items for letter {selectedLetter}.
              </p>
              <div className="text-[10px] font-mono text-purple-300 truncate bg-slate-900 p-2 rounded-lg border border-slate-800">
                {window.location.origin}/api/vegaplay/export.json?letter={selectedLetter}
              </div>
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-slate-900">
              <button
                onClick={() => handleFetchAndDownload(`/api/vegaplay/export.json?letter=${selectedLetter}`, `vegaplay-letter-${selectedLetter}.json`, 'vegaplay-json-dl')}
                disabled={downloadingKey === 'vegaplay-json-dl'}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-slate-800 hover:bg-slate-700 text-purple-300 font-bold rounded-lg text-xs transition border border-purple-500/30 disabled:opacity-50"
              >
                {downloadingKey === 'vegaplay-json-dl' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileJson className="w-3.5 h-3.5" />}
                <span>Download .JSON</span>
              </button>
              <button
                onClick={() => copyText('vegaplayJson', `${window.location.origin}/api/vegaplay/export.json?letter=${selectedLetter}`)}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-medium flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedKey === 'vegaplayJson' ? 'Copied!' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {/* Complete API Folder (.ZIP) Box */}
          <div className="bg-slate-950 border border-amber-500/30 rounded-xl p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                <Archive className="w-3.5 h-3.5 text-amber-400" />
                <span>Complete API Folder (.ZIP)</span>
              </div>
              <p className="text-[11px] text-slate-400">
                All A–Z catalog JSONs, M3U playlists, status reports &amp; integration docs in one folder.
              </p>
              <div className="text-[10px] font-mono text-amber-300 truncate bg-slate-900 p-2 rounded-lg border border-slate-800">
                {window.location.origin}/api/vegaplay/export.zip
              </div>
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-slate-900">
              <button
                onClick={() => handleFetchAndDownload('/api/vegaplay/export.zip', 'vegaplay-complete-A-to-Z-API-folder.zip', 'vegaplay-zip-dl')}
                disabled={downloadingKey === 'vegaplay-zip-dl'}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-lg text-xs transition disabled:opacity-50"
              >
                {downloadingKey === 'vegaplay-zip-dl' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
                <span>Download API (.ZIP)</span>
              </button>
              <button
                onClick={() => copyText('vegaplayZipUrl', `${window.location.origin}/api/vegaplay/export.zip`)}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-medium flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedKey === 'vegaplayZipUrl' ? 'Copied!' : 'Copy'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800 overflow-x-auto max-w-full">
            {LETTERS.map((l) => (
              <button
                key={l}
                onClick={() => setSelectedLetter(l)}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition shrink-0 ${
                  selectedLetter === l
                    ? 'bg-purple-500 text-slate-950'
                    : 'text-slate-400 hover:text-white hover:bg-slate-900'
                }`}
              >
                {l}
              </button>
            ))}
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
                placeholder="Search VegaPlay mirror titles..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-purple-500"
              />
            </div>
            <button
              type="submit"
              className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-medium"
            >
              Search
            </button>
          </form>
        </div>
      </div>

      {/* VegaPlay Catalog Grid */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-purple-400" />
            <h3 className="text-sm font-bold text-white">
              VegaPlay Mirror Catalog ({items.length} Titles)
            </h3>
          </div>
          <span className="text-[11px] font-mono text-slate-400">Source: vegaplay.im</span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-2">
            <Loader2 className="w-6 h-6 animate-spin text-purple-400" />
            <span>Fetching VegaPlay mirror catalog...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-400">
            No titles found matching your filter on VegaPlay mirror.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 p-5">
            {items.map((item) => (
              <div
                key={item.path}
                className="bg-slate-950 border border-slate-800 hover:border-purple-500/50 rounded-xl p-3.5 flex flex-col justify-between gap-3 transition"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {item.poster && (
                    <img
                      src={item.poster}
                      alt={item.title}
                      className="w-12 h-16 object-cover rounded-lg border border-slate-800 shrink-0"
                      loading="lazy"
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-bold text-white truncate" title={item.title}>
                      {item.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.year && <span className="text-[11px] text-slate-400">{item.year}</span>}
                      {item.quality && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 text-[10px] font-mono">
                          {item.quality}
                        </span>
                      )}
                      <span className="px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 text-[10px] uppercase font-mono">
                        {item.type}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-900">
                  {onPlayItem && (
                    <button
                      onClick={() => onPlayItem(item.path)}
                      className="flex-1 flex items-center justify-center gap-1.5 py-1.5 bg-purple-500 hover:bg-purple-400 text-slate-950 font-bold rounded-lg text-xs transition"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Play (Mirror)</span>
                    </button>
                  )}
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-lg transition"
                    title="Open on VegaPlay"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
