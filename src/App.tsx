/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Code,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  Film,
  Globe,
  Layers,
  List,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Terminal,
  Tv,
  Video,
} from 'lucide-react';
import { HlsVideoPlayer } from './components/HlsVideoPlayer';
import { NewReleaseCenter } from './components/NewReleaseCenter';
import { UrlReplacementCenter } from './components/UrlReplacementCenter';

interface CatalogItem {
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
  seasonBadge: string;
}

interface ExtractedStream {
  id: number | string;
  label: string;
  versionSlug: string | null;
  languages: { code?: string; name?: string }[] | string[];
  qualities: { slug?: string; label?: string }[] | string[];
  rawM3u8Url: string;
  proxyM3u8Url: string;
  thumbsVttUrl: string;
  thumbsSpriteUrl: string;
}

interface SeriesEpisode {
  path: string;
  season: number;
  episode: number;
  title: string;
}

interface SeriesSeasonGroup {
  season: number;
  episodeCount: number;
  episodes: SeriesEpisode[];
}

interface ExtractedResult {
  ok: boolean;
  sourceUrl: string;
  path: string;
  id: string;
  tmdbId: number | null;
  imdbId: string | null;
  isSeries: boolean;
  season: number | null;
  episode: number | null;
  title: string;
  showTitle: string | null;
  episodeTitle: string | null;
  overview: string;
  releaseDate: string;
  runtimeMinutes: number | null;
  categories: string[];
  languages: { code?: string; name?: string }[];
  qualities: { slug?: string; label?: string }[];
  poster: string;
  cover: string;
  embedUrl: string;
  streams: ExtractedStream[];
  episodes: SeriesEpisode[];
  seasons?: SeriesSeasonGroup[];
}

interface CompleteStatus {
  ok: boolean;
  ready: boolean;
  building: boolean;
  completedSeries: number;
  totalSeries: number;
  totalMovies: number;
  totalSeasons: number;
  totalEpisodes: number;
  letterCounts: Record<string, number> | null;
  builtAt: string | null;
  lastError: string | null;
}

const REAL_HDPLAY4U_PYTHON_PLUGIN = `import base64
import json
import re
from yt_dlp.extractor.common import InfoExtractor


def _unseal_pa_url(sealed, seal_key='pa4u-stream-seal-v1'):
    if not sealed:
        return ''
    s = str(sealed).strip()
    if not s.startswith('pa!~'):
        return ('https://hdplay4u.tv' + s) if s.startswith('/') else s
    payload = s[4:]
    pad = '=' * (-len(payload) % 4)
    raw = base64.urlsafe_b64decode(payload + pad)
    key = seal_key.encode('utf-8')
    decoded = bytes(b ^ key[i % len(key)] for i, b in enumerate(raw)).decode('utf-8')
    return ('https://hdplay4u.tv' + decoded) if decoded.startswith('/') else decoded


class HdPlay4uIE(InfoExtractor):
    IE_NAME = 'hdplay4u'
    IE_DESC = 'hdplay4u.tv Movies & Series Extractor'
    _VALID_URL = r'https?://(?:www\\.)?hdplay4u\\.tv/(?P<type>watch|series)/(?P<id>[a-zA-Z0-9_/-]+)'

    def _real_extract(self, url):
        video_id = self._match_id(url)
        webpage = self._download_webpage(url, video_id)

        seal_key = self._search_regex(
            r"""window\\.__PA_SEAL_KEY__\\s*=\\s*["']([^"']+)["']""",
            webpage, 'seal key', default='pa4u-stream-seal-v1')

        play_json = self._search_regex(
            r'(?s)window\\.__PA_PLAY__\\s*=\\s*(\\{.*?\\});',
            webpage, 'play data')
        data = json.loads(play_json)
        item = data.get('item') or {}
        movie = data.get('movie') or {}

        formats = []
        subtitles = {}
        headers = {'Referer': 'https://hdplay4u.tv/', 'Origin': 'https://hdplay4u.tv'}

        for stream in data.get('streams') or []:
            m3u8_url = _unseal_pa_url(stream.get('m3u8_url'), seal_key)
            if not m3u8_url:
                continue
            fmts, subs = self._extract_m3u8_formats_and_subtitles(
                m3u8_url, video_id, ext='mp4', entry_protocol='m3u8_native',
                m3u8_id=str(stream.get('id') or 'hls'), headers=headers, fatal=False)
            for f in fmts:
                f['http_headers'] = headers
            formats.extend(fmts)
            self._merge_subtitles(subs, target=subtitles)

        return {
            'id': video_id,
            'title': item.get('title') or movie.get('title') or video_id,
            'description': item.get('overview') or movie.get('overview'),
            'thumbnail': item.get('poster') or movie.get('poster_url'),
            'formats': formats,
            'subtitles': subtitles,
            'http_headers': headers,
        }


class HdPlay4uCatalogIE(InfoExtractor):
    IE_NAME = 'hdplay4u:catalog'
    IE_DESC = 'hdplay4u.tv Catalog & Search Pages'
    _VALID_URL = r'https?://(?:www\\.)?hdplay4u\\.tv/(?:\\?.*)?$'

    def _real_extract(self, url):
        webpage = self._download_webpage(url, 'catalog')
        paths = []
        for m in re.finditer(r"""href=["'](/(?:watch|series)/[^"']+)["']""", webpage):
            path = m.group(1)
            if path not in paths:
                paths.append(path)
        entries = [self.url_result(f'https://hdplay4u.tv{p}', HdPlay4uIE.ie_key()) for p in paths]
        return self.playlist_result(entries, playlist_title='HDPlay4u Live Catalog')
`;

const ALPHABET = [
  'ALL',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
  '#',
];

export default function App() {
  const [activeTab, setActiveTab] = useState<'catalog' | 'complete' | 'new-release' | 'url-replace' | 'extractor' | 'python' | 'cli'>('catalog');

  // Catalog state (100% live from /api/catalog)
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);
  const [catalogError, setCatalogError] = useState<string>('');
  const [catalogScope, setCatalogScope] = useState<'page' | 'all'>('all');
  const [page, setPage] = useState<number>(1);
  const [pagesToScan, setPagesToScan] = useState<number>(2);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [letterCounts, setLetterCounts] = useState<Record<string, number> | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string>('');
  const [selectedLetter, setSelectedLetter] = useState<string>('ALL');
  const [selectedGenre, setSelectedGenre] = useState<string>('ALL');
  const [selectedLang, setSelectedLang] = useState<string>('ALL');
  const [selectedType, setSelectedType] = useState<'ALL' | 'movie' | 'series'>('ALL');
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [availableGenres, setAvailableGenres] = useState<string[]>([]);
  const [availableLangs, setAvailableLangs] = useState<string[]>([]);

  // M3U playlist generation state (real backend extraction)
  const [m3uLoading, setM3uLoading] = useState<boolean>(false);
  const [m3uPreview, setM3uPreview] = useState<string>('');
  const [m3uCopied, setM3uCopied] = useState<boolean>(false);
  const [m3uError, setM3uError] = useState<string>('');

  // Complete A-Z M3U & JSON Export Center state
  const [completeStatus, setCompleteStatus] = useState<CompleteStatus | null>(null);
  const [completeIncludeEpisodes, setCompleteIncludeEpisodes] = useState<boolean>(true);
  const [completePreviewLoading, setCompletePreviewLoading] = useState<boolean>(false);
  const [completeM3uPreview, setCompleteM3uPreview] = useState<string>('');
  const [completeJsonPreview, setCompleteJsonPreview] = useState<string>('');
  const [completeError, setCompleteError] = useState<string>('');

  // Live Movie/Series Extractor state
  const [extractInput, setExtractInput] = useState<string>('https://hdplay4u.tv/watch/tt0126029');
  const [extractLoading, setExtractLoading] = useState<boolean>(false);
  const [extractError, setExtractError] = useState<string>('');
  const [extracted, setExtracted] = useState<ExtractedResult | null>(null);
  const [selectedStreamIdx, setSelectedStreamIdx] = useState<number>(0);
  const [activeSeasonFilter, setActiveSeasonFilter] = useState<number | 'ALL'>('ALL');

  // White-Label settings
  const [brandName, setBrandName] = useState<string>('WhiteLabel Stream Pro');
  const [copiedKey, setCopiedKey] = useState<string>('');

  // Python & CLI
  const [pythonCode, setPythonCode] = useState<string>(REAL_HDPLAY4U_PYTHON_PLUGIN);

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  // Fetch real catalog from Express backend
  const fetchLiveCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const params = new URLSearchParams({
        scope: catalogScope,
        page: String(page),
        pages: String(pagesToScan),
        letter: selectedLetter,
        genre: selectedGenre,
        lang: selectedLang,
        type: selectedType,
      });
      if (searchQuery.trim()) params.set('q', searchQuery.trim());

      const resp = await fetch(`/api/catalog?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      setCatalog(data.items || []);
      setTotalPages(data.totalPages || 1);
      if (data.letterCounts) setLetterCounts(data.letterCounts);
      setFetchedAt(data.fetchedAt || new Date().toISOString());
      if (data.filters?.genres?.length) setAvailableGenres(data.filters.genres);
      if (data.filters?.langs?.length) setAvailableLangs(data.filters.langs);
    } catch (err: any) {
      setCatalogError(err?.message || 'Failed to fetch live catalog from hdplay4u.tv');
      setCatalog([]);
    } finally {
      setCatalogLoading(false);
    }
  }, [catalogScope, page, pagesToScan, selectedLetter, selectedGenre, selectedLang, selectedType, searchQuery]);

  useEffect(() => {
    fetchLiveCatalog();
  }, [fetchLiveCatalog]);

  // Poll /api/complete/status when Complete M3U & JSON tab is open
  const fetchCompleteStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/complete/status');
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setCompleteStatus(data);
        if (data.letterCounts) setLetterCounts(data.letterCounts);
      }
    } catch {
      // ignore transient poll error
    }
  }, []);

  const triggerCompleteBuild = useCallback(async (refresh = false) => {
    setCompleteError('');
    try {
      await fetch(`/api/complete/build${refresh ? '?refresh=1' : ''}`, { method: 'POST' });
      await fetchCompleteStatus();
    } catch (err: any) {
      setCompleteError(err?.message || 'Failed to start full index build');
    }
  }, [fetchCompleteStatus]);

  useEffect(() => {
    if (activeTab !== 'complete') return;
    fetchCompleteStatus();
    const id = setInterval(fetchCompleteStatus, 1800);
    return () => clearInterval(id);
  }, [activeTab, fetchCompleteStatus]);

  useEffect(() => {
    if (activeTab === 'complete' && completeStatus && !completeStatus.ready && !completeStatus.building) {
      triggerCompleteBuild(false);
    }
  }, [activeTab, completeStatus, triggerCompleteBuild]);

  // Extract a specific /watch/... or /series/... item live
  const extractItem = async (pathOrUrl: string) => {
    setExtractInput(pathOrUrl.startsWith('http') ? pathOrUrl : `https://hdplay4u.tv${pathOrUrl}`);
    setActiveTab('extractor');
    setExtractLoading(true);
    setExtractError('');
    setSelectedStreamIdx(0);
    setActiveSeasonFilter('ALL');
    try {
      const resp = await fetch(`/api/extract?path=${encodeURIComponent(pathOrUrl)}`);
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      setExtracted(data);
      if (data.season) {
        setActiveSeasonFilter(data.season);
      } else if (data.seasons?.length) {
        setActiveSeasonFilter(data.seasons[0].season);
      }
    } catch (err: any) {
      setExtractError(err?.message || 'Failed to extract live stream');
      setExtracted(null);
    } finally {
      setExtractLoading(false);
    }
  };

  const buildCompleteExportQuery = useCallback(
    (letterOverride?: string, extra?: Record<string, string>) => {
      const params = new URLSearchParams({
        scope: 'all',
        letter: letterOverride ?? selectedLetter,
        type: selectedType,
        genre: selectedGenre,
        lang: selectedLang,
        includeEpisodes: completeIncludeEpisodes ? '1' : '0',
        brand: brandName,
      });
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (extra) {
        Object.entries(extra).forEach(([k, v]) => params.set(k, v));
      }
      return params.toString();
    },
    [selectedLetter, selectedType, selectedGenre, selectedLang, completeIncludeEpisodes, brandName, searchQuery]
  );

  // Generate real working M3U playlist from backend (complete A-Z + episodes!)
  const handleGenerateRealM3u = async () => {
    setM3uLoading(true);
    setM3uError('');
    try {
      const qs = buildCompleteExportQuery();
      const resp = await fetch(`/api/playlist.m3u?${qs}`);
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }
      const text = await resp.text();
      setM3uPreview(text);
    } catch (err: any) {
      setM3uError(err?.message || 'Failed to build real M3U playlist');
    } finally {
      setM3uLoading(false);
    }
  };

  const handleDownloadM3u = () => {
    if (!m3uPreview) return;
    const blob = new Blob([m3uPreview], { type: 'audio/x-mpegurl;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedLetter === 'ALL' ? 'hdplay4u-complete-A-to-Z.m3u' : `hdplay4u-letter-${selectedLetter === '#' ? 'num' : selectedLetter}.m3u`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePreviewCompleteFiles = async () => {
    setCompletePreviewLoading(true);
    setCompleteError('');
    try {
      const qs = buildCompleteExportQuery();
      const [m3uResp, jsonResp] = await Promise.all([
        fetch(`/api/playlist.m3u?${qs}`),
        fetch(`/api/export.json?${qs}`),
      ]);
      if (!m3uResp.ok) throw new Error(`M3U HTTP ${m3uResp.status}`);
      if (!jsonResp.ok) throw new Error(`JSON HTTP ${jsonResp.status}`);
      const m3uText = await m3uResp.text();
      const jsonData = await jsonResp.json();
      setCompleteM3uPreview(m3uText.split('\n').slice(0, 60).join('\n') + (m3uText.split('\n').length > 60 ? '\n\n# ... (truncated in preview — click Download .m3u for complete file)' : ''));
      setCompleteJsonPreview(
        JSON.stringify(
          {
            summary: jsonData.summary,
            filters: jsonData.filters,
            sampleMovies: (jsonData.movies || []).slice(0, 3),
            sampleSeries: (jsonData.series || []).slice(0, 2).map((s: any) => ({
              ...s,
              seasons: (s.seasons || []).slice(0, 2).map((sg: any) => ({
                ...sg,
                episodes: (sg.episodes || []).slice(0, 3),
              })),
            })),
          },
          null,
          2
        )
      );
      fetchCompleteStatus();
    } catch (err: any) {
      setCompleteError(err?.message || 'Failed to generate complete M3U / JSON preview');
    } finally {
      setCompletePreviewLoading(false);
    }
  };

  const handleDownloadPython = () => {
    const blob = new Blob([pythonCode], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hdplay4u.py';
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeStream = extracted?.streams?.[selectedStreamIdx] || null;

  const whiteLabelJson = useMemo(() => {
    if (!extracted) return '';
    return JSON.stringify(
      {
        brand: brandName,
        source: extracted.sourceUrl,
        id: extracted.id,
        imdbId: extracted.imdbId,
        tmdbId: extracted.tmdbId,
        type: extracted.isSeries ? 'series' : 'movie',
        title: extracted.title,
        releaseDate: extracted.releaseDate,
        runtimeMinutes: extracted.runtimeMinutes,
        categories: extracted.categories,
        languages: extracted.languages,
        qualities: extracted.qualities,
        poster: extracted.poster,
        cover: extracted.cover,
        playableStreams: extracted.streams.map((s) => ({
          id: s.id,
          label: s.label,
          hlsProxyUrl: s.proxyM3u8Url,
          rawUpstreamM3u8: s.rawM3u8Url,
          requiresReferer: 'https://hdplay4u.tv/',
        })),
      },
      null,
      2
    );
  }, [extracted, brandName]);

  const whiteLabelEmbedHtml = useMemo(() => {
    if (!extracted || !activeStream) return '';
    return `<div style="max-width:860px;background:#090d16;border-radius:14px;overflow:hidden;border:1px solid #1e293b;font-family:system-ui,sans-serif;color:#f8fafc;">
  <div style="position:relative;padding-top:56.25%;background:#000;">
    <video id="wl-player-${extracted.id}" controls playsinline poster="${extracted.cover || extracted.poster}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;"></video>
    <span style="position:absolute;top:12px;right:12px;background:rgba(9,13,22,0.85);color:#fb7185;padding:4px 10px;border-radius:6px;font-size:11px;font-weight:700;">${brandName}</span>
  </div>
  <div style="padding:14px 18px;">
    <div style="font-size:16px;font-weight:700;">${extracted.title}</div>
    <div style="font-size:12px;color:#94a3b8;margin-top:4px;">${extracted.categories.join(' • ')}</div>
  </div>
</div>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js"></script>
<script>
  (function() {
    var video = document.getElementById('wl-player-${extracted.id}');
    var src = '${activeStream.proxyM3u8Url}';
    if (window.Hls && Hls.isSupported()) {
      var hls = new Hls();
      hls.loadSource(src);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = src;
    }
  })();
</script>`;
  }, [extracted, activeStream, brandName]);

  const cliCommand = useMemo(() => {
    const target = extracted?.sourceUrl || extractInput || 'https://hdplay4u.tv/watch/tt0126029';
    if (activeStream?.rawM3u8Url) {
      return `# Option 1: Direct unsealed HLS stream with required Referer\nyt-dlp "${activeStream.rawM3u8Url}" \\\n  --referer "https://hdplay4u.tv/" \\\n  --add-header "Origin:https://hdplay4u.tv" \\\n  --output "%(title)s.%(ext)s"\n\n# Option 2: Via local proxy URL (works in VLC / ffmpeg / yt-dlp)\nyt-dlp "${activeStream.proxyM3u8Url}" \\\n  --output "${(extracted?.title || 'video').replace(/"/g, '')}.mp4"`;
    }
    return `# Extract via custom plugin hdplay4u.py (save in yt-dlp plugins dir)\nyt-dlp --use-extractors hdplay4u "${target}"`;
  }, [extracted, activeStream, extractInput]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur sticky top-0 z-30 px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-rose-500 to-amber-500 flex items-center justify-center shadow-lg shadow-rose-500/20">
            <Film className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-white flex items-center gap-2">
              HDPlay4u Live Studio
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-mono">
                LIVE DATA
              </span>
            </h1>
            <p className="text-xs text-slate-400">
              Real-time catalog, unsealed HLS streams, playable M3U &amp; White-Label embed
            </p>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex flex-wrap items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
          <button
            onClick={() => setActiveTab('catalog')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition ${
              activeTab === 'catalog'
                ? 'bg-rose-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <List className="w-4 h-4" />
            <span>A–Z Live Catalog</span>
          </button>
          <button
            onClick={() => setActiveTab('complete')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition ${
              activeTab === 'complete'
                ? 'bg-rose-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <FileJson className="w-4 h-4" />
            <span>Complete M3U &amp; JSON (A–Z)</span>
          </button>
          <button
            onClick={() => setActiveTab('extractor')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition ${
              activeTab === 'extractor'
                ? 'bg-rose-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <Play className="w-4 h-4" />
            <span>Live Player &amp; White-Label</span>
          </button>
          <button
            onClick={() => setActiveTab('python')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition ${
              activeTab === 'python'
                ? 'bg-rose-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <Code className="w-4 h-4" />
            <span>Python Plugin</span>
          </button>
          <button
            onClick={() => setActiveTab('cli')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition ${
              activeTab === 'cli'
                ? 'bg-rose-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <Terminal className="w-4 h-4" />
            <span>CLI Commands</span>
          </button>
          <button
            onClick={() => setActiveTab('new-release')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition border whitespace-nowrap shrink-0 ${
              activeTab === 'new-release'
                ? 'bg-amber-400 text-slate-950 border-amber-300 shadow'
                : 'bg-amber-500/10 text-amber-300 border-amber-500/30 hover:bg-amber-500/20'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>NEW RELEASE</span>
          </button>
          <button
            onClick={() => setActiveTab('url-replace')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition border whitespace-nowrap shrink-0 ${
              activeTab === 'url-replace'
                ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow'
                : 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30 hover:bg-cyan-500/20'
            }`}
          >
            <ArrowRightLeft className="w-4 h-4" />
            <span>URL Replace &amp; Audit</span>
          </button>
        </nav>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto p-5 flex flex-col gap-5">
        {/* TAB 1: LIVE CATALOG EXPLORER */}
        {activeTab === 'catalog' && (
          <div className="flex flex-col gap-5">
            {/* Search & Live Controls */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setPage(1);
                  setSearchQuery(searchInput);
                }}
                className="flex items-center gap-2 flex-1 max-w-xl"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search live on hdplay4u.tv (e.g. Shrek, Panchayat, Batman)..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-100 focus:outline-none focus:border-rose-500"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-medium transition"
                >
                  Search
                </button>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setSearchQuery('');
                      setPage(1);
                    }}
                    className="px-3 py-2 bg-slate-950 border border-slate-800 text-slate-400 hover:text-white rounded-xl text-xs"
                  >
                    Clear
                  </button>
                )}
              </form>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={catalogScope === 'all' ? 'all' : String(pagesToScan)}
                  onChange={(e) => {
                    if (e.target.value === 'all') {
                      setCatalogScope('all');
                      setPage(1);
                    } else {
                      setCatalogScope('page');
                      setPagesToScan(Number(e.target.value));
                    }
                  }}
                  className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-rose-500"
                  title="Catalog fetch scope"
                >
                  <option value="all">Full A–Z Catalog (All 24 Pages)</option>
                  <option value="1">Scan 1 page (~30 items)</option>
                  <option value="2">Scan 2 pages (~60 items)</option>
                  <option value="4">Scan 4 pages (~120 items)</option>
                  <option value="6">Scan 6 pages (~180 items)</option>
                </select>

                <button
                  onClick={fetchLiveCatalog}
                  disabled={catalogLoading}
                  className="flex items-center gap-2 px-3.5 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 rounded-xl text-xs font-semibold border border-emerald-500/30 transition disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${catalogLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh Live</span>
                </button>

                <button
                  onClick={() => setActiveTab('complete')}
                  className="flex items-center gap-2 px-3.5 py-2 bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 rounded-xl text-xs font-semibold transition"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  <span>A–Z M3U &amp; JSON Downloads</span>
                </button>

                <button
                  onClick={handleGenerateRealM3u}
                  disabled={m3uLoading || catalogLoading}
                  className="flex items-center gap-2 px-4 py-2 bg-rose-500 hover:bg-rose-400 text-slate-950 rounded-xl text-xs font-semibold transition disabled:opacity-50"
                >
                  {m3uLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{m3uLoading ? 'Building Complete M3U...' : 'Preview Complete M3U'}</span>
                </button>
              </div>
            </div>

            {/* A-Z Alphabet Filter */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex flex-wrap gap-1.5 items-center justify-center">
              {ALPHABET.map((letter) => {
                const count = letterCounts?.[letter];
                return (
                  <button
                    key={letter}
                    onClick={() => setSelectedLetter(letter)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold transition flex items-center gap-1 ${
                      selectedLetter === letter
                        ? 'bg-rose-500 text-slate-950 shadow'
                        : 'bg-slate-950 text-slate-400 hover:text-white hover:bg-slate-800 border border-slate-800'
                    }`}
                  >
                    <span>{letter}</span>
                    {typeof count === 'number' && (
                      <span className={`text-[10px] ${selectedLetter === letter ? 'text-slate-900' : 'text-slate-500'}`}>
                        ({count})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Type, Genre & Language Filters */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center gap-3 justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-400 font-medium">Type:</span>
                {(['ALL', 'movie', 'series'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      setSelectedType(t);
                      setPage(1);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-medium border transition ${
                      selectedType === t
                        ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                    }`}
                  >
                    {t === 'ALL' ? 'All' : t === 'movie' ? 'Movies' : 'Series'}
                  </button>
                ))}

                <span className="text-xs text-slate-400 font-medium ml-2">Genre:</span>
                <select
                  value={selectedGenre}
                  onChange={(e) => {
                    setSelectedGenre(e.target.value);
                    setPage(1);
                  }}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-200"
                >
                  <option value="ALL">All Genres</option>
                  {availableGenres.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>

                <span className="text-xs text-slate-400 font-medium ml-2">Language:</span>
                <select
                  value={selectedLang}
                  onChange={(e) => {
                    setSelectedLang(e.target.value);
                    setPage(1);
                  }}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-200"
                >
                  <option value="ALL">All Languages</option>
                  {availableLangs.map((l) => (
                    <option key={l} value={l}>
                      {l.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-400">
                {catalogScope === 'all' ? (
                  <span>
                    All <strong className="text-white">{totalPages}</strong> pages loaded •{' '}
                    <strong className="text-white">{catalog.length}</strong> items
                  </span>
                ) : (
                  <>
                    <span>
                      Page <strong className="text-white">{page}</strong> / {totalPages} •{' '}
                      <strong className="text-white">{catalog.length}</strong> items
                    </span>
                    <button
                      disabled={page <= 1 || catalogLoading}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded-lg bg-slate-950 border border-slate-800 hover:text-white disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      disabled={page >= totalPages || catalogLoading}
                      onClick={() => setPage((p) => p + 1)}
                      className="p-1.5 rounded-lg bg-slate-950 border border-slate-800 hover:text-white disabled:opacity-40"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* M3U Real Output Drawer */}
            {m3uError && (
              <div className="bg-rose-950/40 border border-rose-500/40 rounded-xl p-4 text-xs text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{m3uError}</span>
              </div>
            )}

            {m3uPreview && (
              <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      Verified Live M3U Playlist (Real Unsealed Proxied Streams)
                    </h3>
                    <p className="text-xs text-slate-400">
                      Every stream URL below was live-extracted and verified from hdplay4u.tv.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(m3uPreview);
                        setM3uCopied(true);
                        setTimeout(() => setM3uCopied(false), 2000);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs rounded-lg text-white"
                    >
                      {m3uCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{m3uCopied ? 'Copied!' : 'Copy M3U'}</span>
                    </button>
                    <button
                      onClick={handleDownloadM3u}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download .m3u</span>
                    </button>
                    <a
                      href={`/api/export.json?${buildCompleteExportQuery(undefined, { download: '1' })}`}
                      download
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-500 hover:bg-indigo-400 text-white font-semibold text-xs rounded-lg"
                    >
                      <FileJson className="w-3.5 h-3.5" />
                      <span>Download .json</span>
                    </a>
                    <button
                      onClick={() => setM3uPreview('')}
                      className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 text-slate-400 hover:text-white text-xs rounded-lg"
                    >
                      Close
                    </button>
                  </div>
                </div>
                <pre className="bg-slate-950 p-4 rounded-xl border border-slate-800 text-[11px] font-mono text-emerald-400 overflow-x-auto max-h-64">
                  {m3uPreview}
                </pre>
              </div>
            )}

            {/* Catalog Error or Loading */}
            {catalogError && (
              <div className="bg-rose-950/40 border border-rose-500/40 rounded-2xl p-6 text-center space-y-2">
                <AlertCircle className="w-6 h-6 text-rose-400 mx-auto" />
                <p className="text-sm font-semibold text-rose-300">{catalogError}</p>
                <button
                  onClick={fetchLiveCatalog}
                  className="px-4 py-2 bg-rose-500 text-slate-950 font-semibold text-xs rounded-xl"
                >
                  Retry Live Fetch
                </button>
              </div>
            )}

            {catalogLoading ? (
              <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
                <Loader2 className="w-7 h-7 text-rose-400 animate-spin" />
                <span className="text-xs">Fetching real catalog from https://hdplay4u.tv/...</span>
              </div>
            ) : catalog.length === 0 && !catalogError ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-200">
                  No titles starting with &ldquo;{selectedLetter}&rdquo; on scanned page(s).
                </p>
                <p className="text-xs text-slate-400">
                  Try increasing &ldquo;Scan pages&rdquo; above (e.g. Scan 6 pages) or use the Search bar.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                {catalog.map((item) => (
                  <div
                    key={item.path}
                    className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col group hover:border-rose-500/60 transition shadow-lg"
                  >
                    <div className="relative aspect-[2/3] bg-slate-950 overflow-hidden">
                      {item.poster ? (
                        <img
                          src={item.poster}
                          alt={item.title}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-600 text-xs">
                          No Poster
                        </div>
                      )}
                      {item.quality && (
                        <span className="absolute top-2 left-2 bg-slate-950/85 backdrop-blur px-2 py-0.5 rounded text-[10px] font-mono text-rose-400 border border-slate-800">
                          {item.quality}
                        </span>
                      )}
                      {item.year && (
                        <span className="absolute top-2 right-2 bg-rose-500 text-slate-950 px-1.5 py-0.5 rounded text-[10px] font-bold">
                          {item.year}
                        </span>
                      )}
                      {item.seasonBadge && (
                        <span className="absolute bottom-2 left-2 bg-indigo-500/90 text-white px-2 py-0.5 rounded text-[10px] font-semibold">
                          {item.seasonBadge}
                        </span>
                      )}
                    </div>

                    <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <div className="flex items-center justify-between text-[10px] text-slate-400 uppercase">
                          <span>{item.type}</span>
                          <span>{item.langs.join(', ')}</span>
                        </div>
                        <h3 className="text-xs font-bold text-white mt-0.5 line-clamp-2">
                          {item.title}
                        </h3>
                      </div>

                      <button
                        onClick={() => extractItem(item.path)}
                        className="w-full py-2 bg-rose-500 hover:bg-rose-400 text-slate-950 font-semibold rounded-xl text-[11px] flex items-center justify-center gap-1.5 transition"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Extract &amp; Play</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {fetchedAt && (
              <p className="text-[11px] text-slate-500 text-right">
                Live synced from https://hdplay4u.tv/ at {new Date(fetchedAt).toLocaleTimeString()}
              </p>
            )}
          </div>
        )}

        {/* TAB 2: COMPLETE A-Z M3U & JSON DOWNLOAD CENTER */}
        {activeTab === 'complete' && (
          <div className="flex flex-col gap-5">
            {/* Index Status & Builder */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <Layers className="w-5 h-5 text-rose-400" />
                    Complete Available Movies, Web Series, Seasons &amp; Episodes
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Includes all 24 catalog pages + every Web Series Season &amp; Episode with working stream links.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => triggerCompleteBuild(true)}
                    disabled={completeStatus?.building}
                    className="flex items-center gap-2 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold transition disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${completeStatus?.building ? 'animate-spin' : ''}`} />
                    <span>{completeStatus?.building ? 'Scanning All Series...' : 'Rebuild Full Index'}</span>
                  </button>
                  <button
                    onClick={handlePreviewCompleteFiles}
                    disabled={completePreviewLoading}
                    className="flex items-center gap-2 px-4 py-2 bg-indigo-500 hover:bg-indigo-400 text-white rounded-xl text-xs font-semibold transition disabled:opacity-50"
                  >
                    {completePreviewLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    <span>Load Live Preview</span>
                  </button>
                </div>
              </div>

              {/* Live Build Progress */}
              {completeStatus?.building && (
                <div className="bg-slate-950 border border-indigo-500/30 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-indigo-300 font-semibold flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Scanning Web Series Seasons &amp; Episodes...
                    </span>
                    <span className="font-mono text-slate-300">
                      {completeStatus.completedSeries} / {completeStatus.totalSeries || '?'} series ({completeStatus.totalSeasons} seasons • {completeStatus.totalEpisodes} episodes)
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-rose-500 to-indigo-500 transition-all duration-300"
                      style={{
                        width: `${completeStatus.totalSeries ? Math.round((completeStatus.completedSeries / completeStatus.totalSeries) * 100) : 10}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Summary Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-400">Available Movies</div>
                  <div className="text-xl font-bold text-white mt-0.5">
                    {completeStatus?.ready ? completeStatus.totalMovies : letterCounts ? '...' : '—'}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-400">Available Web Series</div>
                  <div className="text-xl font-bold text-rose-400 mt-0.5">
                    {completeStatus?.totalSeries ?? '—'}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-400">Total Seasons</div>
                  <div className="text-xl font-bold text-indigo-400 mt-0.5">
                    {completeStatus?.totalSeasons ?? '—'}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-400">Total Episodes</div>
                  <div className="text-xl font-bold text-emerald-400 mt-0.5">
                    {completeStatus?.totalEpisodes ?? '—'}
                  </div>
                </div>
              </div>

              {/* Filter + Direct Complete Download Buttons */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row gap-4 items-stretch lg:items-center justify-between">
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={completeIncludeEpisodes}
                      onChange={(e) => setCompleteIncludeEpisodes(e.target.checked)}
                      className="rounded accent-rose-500"
                    />
                    <span>Include All Seasons &amp; Episodes</span>
                  </label>
                  <select
                    value={selectedLetter}
                    onChange={(e) => setSelectedLetter(e.target.value)}
                    className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    {ALPHABET.map((l) => (
                      <option key={l} value={l}>
                        Letter: {l} {typeof letterCounts?.[l] === 'number' ? `(${letterCounts[l]})` : ''}
                      </option>
                    ))}
                  </select>
                  <select
                    value={selectedType}
                    onChange={(e) => setSelectedType(e.target.value as any)}
                    className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    <option value="ALL">Movies + Series</option>
                    <option value="movie">Movies Only</option>
                    <option value="series">Series Only</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/playlist.m3u?${buildCompleteExportQuery(undefined, { download: '1' })}`}
                    download
                    className="flex items-center gap-2 px-4 py-2.5 bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold rounded-xl text-xs transition"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download Complete .M3U</span>
                  </a>
                  <a
                    href={`/api/export.json?${buildCompleteExportQuery(undefined, { download: '1' })}`}
                    download
                    className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs transition"
                  >
                    <FileJson className="w-4 h-4" />
                    <span>Download Complete .JSON</span>
                  </a>
                  <button
                    onClick={() =>
                      copyText(
                        'm3uAll',
                        `${window.location.origin}/api/playlist.m3u?${buildCompleteExportQuery()}`
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-medium"
                  >
                    {copiedKey === 'm3uAll' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedKey === 'm3uAll' ? 'M3U URL Copied!' : 'Copy M3U URL'}</span>
                  </button>
                  <button
                    onClick={() =>
                      copyText(
                        'jsonAll',
                        `${window.location.origin}/api/export.json?${buildCompleteExportQuery()}`
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-medium"
                  >
                    {copiedKey === 'jsonAll' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedKey === 'jsonAll' ? 'JSON URL Copied!' : 'Copy JSON URL'}</span>
                  </button>
                </div>
              </div>

              {completeError && (
                <div className="bg-rose-950/40 border border-rose-500/40 rounded-xl p-3 text-xs text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{completeError}</span>
                </div>
              )}
            </div>

            {/* A to Z Links & Direct File Downloads Matrix */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-white">
                  A to Z Content Links, M3U Playlists &amp; JSON Files (Every Letter)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Browse, copy live URL, or directly download the .m3u playlist or .json file for any letter A–Z.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {ALPHABET.map((letter) => {
                  const count = letterCounts?.[letter];
                  const m3uLink = `/api/playlist.m3u?scope=all&letter=${encodeURIComponent(letter)}&includeEpisodes=${completeIncludeEpisodes ? '1' : '0'}`;
                  const jsonLink = `/api/export.json?letter=${encodeURIComponent(letter)}&includeEpisodes=${completeIncludeEpisodes ? '1' : '0'}`;
                  return (
                    <div
                      key={letter}
                      className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col gap-2.5 hover:border-slate-700 transition"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-7 h-7 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-400 font-mono font-bold text-xs flex items-center justify-center">
                            {letter}
                          </span>
                          <span className="text-xs font-semibold text-white">
                            {letter === 'ALL' ? 'Complete A–Z' : `Letter "${letter}"`}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-400">
                          {typeof count === 'number' ? `${count} titles` : 'Live'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                        <a
                          href={`${m3uLink}&download=1`}
                          download
                          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 font-semibold"
                        >
                          <Download className="w-3 h-3" />
                          <span>.M3U</span>
                        </a>
                        <a
                          href={`${jsonLink}&download=1`}
                          download
                          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-semibold"
                        >
                          <FileJson className="w-3 h-3" />
                          <span>.JSON</span>
                        </a>
                        <button
                          onClick={() => copyText(`m3u-${letter}`, `${window.location.origin}${m3uLink}`)}
                          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
                        >
                          {copiedKey === `m3u-${letter}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>M3U Link</span>
                        </button>
                        <button
                          onClick={() => {
                            setCatalogScope('all');
                            setSelectedLetter(letter);
                            setPage(1);
                            setActiveTab('catalog');
                          }}
                          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Browse</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Live M3U & JSON Previews */}
            {(completeM3uPreview || completeJsonPreview) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {completeM3uPreview && (
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white">Live Complete .M3U Preview</span>
                      <a
                        href={`/api/playlist.m3u?${buildCompleteExportQuery(undefined, { download: '1' })}`}
                        download
                        className="text-xs text-rose-400 hover:underline flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Full .m3u
                      </a>
                    </div>
                    <pre className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 text-[11px] font-mono text-emerald-400 overflow-x-auto max-h-80">
                      {completeM3uPreview}
                    </pre>
                  </div>
                )}
                {completeJsonPreview && (
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white">Live Complete .JSON Preview</span>
                      <a
                        href={`/api/export.json?${buildCompleteExportQuery(undefined, { download: '1' })}`}
                        download
                        className="text-xs text-emerald-400 hover:underline flex items-center gap-1"
                      >
                        <FileJson className="w-3.5 h-3.5" />
                        Download Full .json
                      </a>
                    </div>
                    <pre className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 text-[11px] font-mono text-indigo-300 overflow-x-auto max-h-80">
                      {completeJsonPreview}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* PERMANENT NEW RELEASE 7-DAY DATA & AUTO-TEST MODULE */}
        {activeTab === 'new-release' && (
          <NewReleaseCenter onPlayItem={extractItem} />
        )}

        {/* ISOLATED URL REPLACEMENT, AUTO-UPDATE & COMPLETE SYSTEM AUDIT */}
        {activeTab === 'url-replace' && (
          <UrlReplacementCenter onCatalogSourceChanged={fetchLiveCatalog} />
        )}

        {/* TAB 2: LIVE MOVIE / SERIES EXTRACTOR & WHITE-LABEL PLAYER */}
        {activeTab === 'extractor' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left column: URL Input + White-Label Branding + Series Episodes */}
            <div className="flex flex-col gap-5">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Globe className="w-4 h-4 text-rose-400" />
                  Extract Any hdplay4u.tv Movie or Series
                </h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    extractItem(extractInput);
                  }}
                  className="space-y-2.5"
                >
                  <input
                    type="text"
                    value={extractInput}
                    onChange={(e) => setExtractInput(e.target.value)}
                    placeholder="https://hdplay4u.tv/watch/tt0126029"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-rose-500"
                  />
                  <button
                    type="submit"
                    disabled={extractLoading}
                    className="w-full py-2.5 bg-rose-500 hover:bg-rose-400 text-slate-950 font-semibold rounded-xl text-xs flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {extractLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Play className="w-4 h-4 fill-current" />
                    )}
                    <span>{extractLoading ? 'Extracting Live Streams...' : 'Extract Live Video & Info'}</span>
                  </button>
                </form>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Share2 className="w-4 h-4 text-rose-400" />
                  White-Label Customization
                </h3>
                <div>
                  <label className="text-xs text-slate-400 block mb-1">White-Label Brand Name</label>
                  <input
                    type="text"
                    value={brandName}
                    onChange={(e) => setBrandName(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-rose-500"
                  />
                </div>
                {whiteLabelEmbedHtml && (
                  <button
                    onClick={() => copyText('embed', whiteLabelEmbedHtml)}
                    className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-medium flex items-center justify-center gap-2"
                  >
                    {copiedKey === 'embed' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'embed' ? 'HTML Embed Copied!' : 'Copy White-Label HTML Embed'}</span>
                  </button>
                )}
              </div>

              {/* Episodes list grouped by Season if series */}
              {extracted?.episodes && extracted.episodes.length > 0 && (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Tv className="w-4 h-4 text-rose-400" />
                      Seasons &amp; Episodes ({extracted.seasons?.length || 1} Seasons • {extracted.episodes.length} Eps)
                    </h3>
                  </div>

                  {extracted.seasons && extracted.seasons.length > 1 && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        onClick={() => setActiveSeasonFilter('ALL')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold ${
                          activeSeasonFilter === 'ALL'
                            ? 'bg-rose-500 text-slate-950'
                            : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        All ({extracted.episodes.length})
                      </button>
                      {extracted.seasons.map((sg) => (
                        <button
                          key={sg.season}
                          onClick={() => setActiveSeasonFilter(sg.season)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold ${
                            activeSeasonFilter === sg.season
                              ? 'bg-rose-500 text-slate-950'
                              : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          S{String(sg.season).padStart(2, '0')} ({sg.episodeCount})
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="max-h-80 overflow-y-auto space-y-1.5 pr-1">
                    {extracted.episodes
                      .filter((ep) => activeSeasonFilter === 'ALL' || ep.season === activeSeasonFilter)
                      .map((ep) => (
                        <button
                          key={ep.path}
                          onClick={() => extractItem(ep.path)}
                          className={`w-full text-left px-3 py-2 rounded-xl text-xs border transition flex items-center justify-between ${
                            extracted.path === ep.path
                              ? 'bg-rose-500/15 border-rose-500/40 text-rose-300 font-semibold'
                              : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <span className="truncate">{ep.title}</span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0 ml-2">
                            S{String(ep.season).padStart(2, '0')}E{String(ep.episode).padStart(2, '0')}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right column: Live HLS Player + Extracted Info + White-Label JSON */}
            <div className="lg:col-span-2 flex flex-col gap-5">
              {extractError && (
                <div className="bg-rose-950/40 border border-rose-500/40 rounded-2xl p-5 flex items-center gap-3 text-rose-300 text-xs">
                  <AlertCircle className="w-5 h-5 shrink-0" />
                  <span>{extractError}</span>
                </div>
              )}

              {!extracted && !extractLoading && !extractError && (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center space-y-3">
                  <Video className="w-10 h-10 text-rose-400 mx-auto" />
                  <h3 className="text-base font-bold text-white">No Video Extracted Yet</h3>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    Click &ldquo;Extract &amp; Play&rdquo; on any movie or series from the A–Z Live Catalog, or paste a real{' '}
                    <code className="text-rose-400">https://hdplay4u.tv/watch/...</code> URL on the left.
                  </p>
                </div>
              )}

              {extracted && (
                <>
                  {/* Live Working HLS Video Player */}
                  {activeStream && (
                    <HlsVideoPlayer
                      src={activeStream.proxyM3u8Url}
                      poster={extracted.cover || extracted.poster}
                      title={extracted.title}
                      brandName={brandName}
                    />
                  )}

                  {/* Metadata & Stream Links Card */}
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row gap-4">
                      {extracted.poster && (
                        <img
                          src={extracted.poster}
                          alt={extracted.title}
                          className="w-28 h-40 object-cover rounded-xl border border-slate-800 shrink-0"
                        />
                      )}
                      <div className="flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 text-[11px] font-mono border border-rose-500/30">
                            {extracted.isSeries ? 'SERIES' : 'MOVIE'}
                          </span>
                          {extracted.releaseDate && (
                            <span className="text-xs text-slate-400">{extracted.releaseDate}</span>
                          )}
                          {extracted.runtimeMinutes && (
                            <span className="text-xs text-slate-400">• {extracted.runtimeMinutes} min</span>
                          )}
                          <a
                            href={extracted.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-rose-400 hover:underline flex items-center gap-1 ml-auto"
                          >
                            Source Page <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                        <h2 className="text-lg font-bold text-white">{extracted.title}</h2>
                        <p className="text-xs text-slate-300 leading-relaxed">{extracted.overview}</p>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {extracted.categories.map((c) => (
                            <span
                              key={c}
                              className="px-2 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                            >
                              {c}
                            </span>
                          ))}
                          {extracted.languages.map((l, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-[11px] text-indigo-300"
                            >
                              {l.name || l.code}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Stream Selector & Extracted URLs */}
                    {extracted.streams.length > 0 && (
                      <div className="space-y-2.5 pt-3 border-t border-slate-800">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white">
                            Extracted Live HLS Streams ({extracted.streams.length})
                          </span>
                          {extracted.streams.length > 1 && (
                            <div className="flex gap-1.5">
                              {extracted.streams.map((s, idx) => (
                                <button
                                  key={s.id}
                                  onClick={() => setSelectedStreamIdx(idx)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium ${
                                    selectedStreamIdx === idx
                                      ? 'bg-rose-500 text-slate-950 font-semibold'
                                      : 'bg-slate-950 border border-slate-800 text-slate-300'
                                  }`}
                                >
                                  {s.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {activeStream && (
                          <div className="space-y-2">
                            <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <span className="text-[10px] uppercase text-emerald-400 font-semibold block">
                                  Playable Proxy M3U8 (No Referer Needed — Works in VLC / Player)
                                </span>
                                <code className="text-[11px] text-slate-300 font-mono truncate block">
                                  {activeStream.proxyM3u8Url}
                                </code>
                              </div>
                              <button
                                onClick={() => copyText('proxyUrl', activeStream.proxyM3u8Url)}
                                className="px-3 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 rounded-lg text-xs font-medium shrink-0"
                              >
                                {copiedKey === 'proxyUrl' ? 'Copied!' : 'Copy URL'}
                              </button>
                            </div>

                            <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <span className="text-[10px] uppercase text-amber-400 font-semibold block">
                                  Direct Unsealed Upstream M3U8 (Requires Referer: https://hdplay4u.tv/)
                                </span>
                                <code className="text-[11px] text-slate-300 font-mono truncate block">
                                  {activeStream.rawM3u8Url}
                                </code>
                              </div>
                              <button
                                onClick={() => copyText('rawUrl', activeStream.rawM3u8Url)}
                                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-medium shrink-0"
                              >
                                {copiedKey === 'rawUrl' ? 'Copied!' : 'Copy Raw'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* White-Label JSON Payload */}
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">
                        White-Label JSON API Output
                      </span>
                      <button
                        onClick={() => copyText('json', whiteLabelJson)}
                        className="text-xs text-rose-400 hover:underline flex items-center gap-1"
                      >
                        {copiedKey === 'json' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'json' ? 'Copied!' : 'Copy JSON'}</span>
                      </button>
                    </div>
                    <pre className="bg-slate-950 p-4 rounded-xl border border-slate-800 text-[11px] font-mono text-emerald-400 overflow-x-auto max-h-60">
                      {whiteLabelJson}
                    </pre>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: PYTHON PLUGIN */}
        {activeTab === 'python' && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col">
            <div className="bg-slate-800/80 px-5 py-3 border-b border-slate-700 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-mono font-bold text-white">hdplay4u.py</span>
                <span className="text-xs text-slate-400 ml-3">
                  Real yt-dlp plugin supporting /watch/, /series/, __PA_PLAY__ &amp; pa!~ unsealing
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => copyText('py', pythonCode)}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-700 text-xs text-slate-200 rounded-lg flex items-center gap-1.5"
                >
                  {copiedKey === 'py' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'py' ? 'Copied!' : 'Copy Python'}</span>
                </button>
                <button
                  onClick={handleDownloadPython}
                  className="px-3 py-1.5 bg-rose-500 hover:bg-rose-400 text-slate-950 font-semibold text-xs rounded-lg flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download hdplay4u.py</span>
                </button>
              </div>
            </div>
            <textarea
              value={pythonCode}
              onChange={(e) => setPythonCode(e.target.value)}
              className="w-full bg-slate-950 p-5 font-mono text-xs text-slate-300 resize-none focus:outline-none min-h-[540px] leading-relaxed"
              spellCheck={false}
            />
          </div>
        )}

        {/* TAB 4: CLI COMMANDS */}
        {activeTab === 'cli' && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Verified yt-dlp CLI Commands</h3>
                <p className="text-xs text-slate-400">
                  Generated from the currently extracted stream with required Referer headers.
                </p>
              </div>
              <button
                onClick={() => copyText('cli', cliCommand)}
                className="px-3.5 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 rounded-lg text-xs font-medium flex items-center gap-1.5"
              >
                {copiedKey === 'cli' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'cli' ? 'Copied!' : 'Copy Commands'}</span>
              </button>
            </div>
            <pre className="bg-slate-950 p-5 rounded-xl border border-slate-800 font-mono text-xs text-emerald-400 whitespace-pre-wrap">
              {cliCommand}
            </pre>
          </div>
        )}
      </main>

      <footer className="border-t border-slate-800 bg-slate-900/40 py-4 px-6 text-center text-xs text-slate-500">
        HDPlay4u Live Catalog &amp; Stream Extractor Studio • Live Server-Side Extraction
      </footer>
    </div>
  );
}