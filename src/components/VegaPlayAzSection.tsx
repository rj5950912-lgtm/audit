import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  Globe,
  Loader2,
  Copy,
  Check,
  Search,
  Layers,
} from 'lucide-react';

const LETTERS = ['ALL', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '#'];

interface VegaPlayAzSectionProps {
  onPlayItem?: (pathOrUrl: string) => void;
}

export const VegaPlayAzSection: React.FC<VegaPlayAzSectionProps> = ({ onPlayItem }) => {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [downloadingKey, setDownloadingKey] = useState<string>('');
  const [filterType, setFilterType] = useState<'ALL' | 'movie' | 'series'>('ALL');
  const [searchFilter, setSearchFilter] = useState<string>('');

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch(`/api/vegaplay/catalog?letter=ALL`);
      const json = await resp.json();
      if (resp.ok && json.ok) {
        setItems(json.items || []);
      }
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  const handleFetchAndDownload = async (endpoint: string, filename: string, key: string) => {
    setDownloadingKey(key);
    try {
      const resp = await fetch(endpoint);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      // Use resp.blob() to preserve pure binary data for ZIP and UTF-8 for JSON/M3U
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

  const displayedItems = items.filter((item) => {
    if (filterType !== 'ALL' && item.type !== filterType) return false;
    if (searchFilter.trim() && !item.searchText?.includes(searchFilter.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="flex flex-col gap-5">
      {/* Header Banner */}
      <div className="bg-slate-900 border border-purple-500/30 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-purple-500/15 border border-purple-500/30 text-purple-300 text-[11px] font-bold uppercase tracking-wider">
              <Globe className="w-3.5 h-3.5" />
              <span>VegaPlay A–Z Complete Catalog &amp; API Downloads</span>
            </span>
          </div>
          <h2 className="text-lg font-bold text-white">
            VegaPlay A–Z Complete Content, Categories &amp; API Folder
          </h2>
          <p className="text-xs text-slate-400 max-w-3xl">
            Download the complete A–Z catalog, all individual letter categories, and the structured <strong>API Folder (.ZIP)</strong> containing all JSON API endpoints &amp; M3U playlists ready to integrate into your website.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Download Complete API Folder (.ZIP) */}
          <button
            onClick={() => handleFetchAndDownload('/api/vegaplay/export.zip', 'vegaplay-complete-A-to-Z-API-folder.zip', 'dl-api-folder')}
            disabled={downloadingKey === 'dl-api-folder'}
            className="flex items-center gap-2 px-4 py-2.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-xl text-xs transition disabled:opacity-50 shadow-md"
            title="Download complete structured API folder (.ZIP) with all letters, JSON feeds, and M3U files"
          >
            {downloadingKey === 'dl-api-folder' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
            <span>{downloadingKey === 'dl-api-folder' ? 'Building API Folder...' : 'Download API Folder (.ZIP)'}</span>
          </button>

          {/* Download Full .M3U */}
          <button
            onClick={() => handleFetchAndDownload('/api/vegaplay/playlist.m3u?letter=ALL', 'vegaplay-complete-all.m3u', 'dl-all-m3u')}
            disabled={downloadingKey === 'dl-all-m3u'}
            className="flex items-center gap-2 px-4 py-2.5 bg-purple-500 hover:bg-purple-400 text-slate-950 font-bold rounded-xl text-xs transition disabled:opacity-50"
          >
            {downloadingKey === 'dl-all-m3u' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            <span>Download All .M3U</span>
          </button>

          {/* Download Full .JSON */}
          <button
            onClick={() => handleFetchAndDownload('/api/vegaplay/export.json?letter=ALL', 'vegaplay-complete-all.json', 'dl-all-json')}
            disabled={downloadingKey === 'dl-all-json'}
            className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-purple-300 font-bold rounded-xl text-xs transition border border-purple-500/30 disabled:opacity-50"
          >
            {downloadingKey === 'dl-all-json' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileJson className="w-4 h-4" />}
            <span>Download All .JSON</span>
          </button>
        </div>
      </div>

      {/* Filter and Category Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-400 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-purple-400" />
            <span>Category:</span>
          </span>
          <button
            onClick={() => setFilterType('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              filterType === 'ALL'
                ? 'bg-purple-500 text-slate-950 shadow'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            All Items ({items.length})
          </button>
          <button
            onClick={() => setFilterType('movie')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              filterType === 'movie'
                ? 'bg-purple-500 text-slate-950 shadow'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            Movies Only ({items.filter((i) => i.type === 'movie').length})
          </button>
          <button
            onClick={() => setFilterType('series')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              filterType === 'series'
                ? 'bg-purple-500 text-slate-950 shadow'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            Web Series ({items.filter((i) => i.type === 'series').length})
          </button>
        </div>

        <div className="relative max-w-xs w-full">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            placeholder="Filter A–Z items..."
            className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-purple-500"
          />
        </div>
      </div>

      {/* A to Z Letter Grid */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white">A to Z Letter-by-Letter Categories &amp; Direct Downloads</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Download individual letter .M3U playlists or .JSON API feeds directly. All files download reliably without 403 or network errors.
          </p>
        </div>

        {loading ? (
          <div className="p-12 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-2">
            <Loader2 className="w-6 h-6 animate-spin text-purple-400" />
            <span>Loading VegaPlay A–Z categories...</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {LETTERS.map((letter) => {
              const letterItems = letter === 'ALL'
                ? displayedItems
                : displayedItems.filter((i) => i.letter === letter);
              const count = letterItems.length;
              const m3uUrl = `${window.location.origin}/api/vegaplay/playlist.m3u?letter=${letter}`;
              const jsonUrl = `${window.location.origin}/api/vegaplay/export.json?letter=${letter}`;
              const m3uKey = `m3u-${letter}`;
              const jsonKey = `json-${letter}`;

              return (
                <div
                  key={letter}
                  className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 flex flex-col gap-2.5 hover:border-purple-500/40 transition"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-purple-500/15 border border-purple-500/30 text-purple-300 font-mono font-bold text-xs flex items-center justify-center">
                        {letter}
                      </span>
                      <span className="text-xs font-semibold text-white">
                        {letter === 'ALL' ? 'Complete Catalog' : `Letter "${letter}"`}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-purple-400 font-bold">
                      {count} items
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <button
                      onClick={() => handleFetchAndDownload(`/api/vegaplay/playlist.m3u?letter=${letter}`, `vegaplay-letter-${letter}.m3u`, m3uKey)}
                      disabled={downloadingKey === m3uKey}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/30 font-semibold disabled:opacity-50"
                      title={`Download Letter ${letter} .M3U`}
                    >
                      {downloadingKey === m3uKey ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                      <span>.M3U</span>
                    </button>
                    <button
                      onClick={() => handleFetchAndDownload(`/api/vegaplay/export.json?letter=${letter}`, `vegaplay-letter-${letter}.json`, jsonKey)}
                      disabled={downloadingKey === jsonKey}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 font-semibold disabled:opacity-50"
                      title={`Download Letter ${letter} .JSON`}
                    >
                      {downloadingKey === jsonKey ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileJson className="w-3 h-3" />}
                      <span>.JSON</span>
                    </button>
                    <button
                      onClick={() => copyText(`vegaplay-m3u-url-${letter}`, m3uUrl)}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
                    >
                      {copiedKey === `vegaplay-m3u-url-${letter}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>M3U URL</span>
                    </button>
                    <button
                      onClick={() => copyText(`vegaplay-json-url-${letter}`, jsonUrl)}
                      className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
                    >
                      {copiedKey === `vegaplay-json-url-${letter}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>JSON URL</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
