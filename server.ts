import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerNewReleaseRoutes } from './server/newReleaseModule';
import { registerUrlReplacementRoutes } from './server/urlReplacementModule';
import { createEpisodePreIndexManager } from './server/episodePreIndexModule';
import { createVegaPlayManager } from './server/vegaplayModule';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let BASE_URL = 'https://hdplay4u.tv';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Dynamically tracked stream hosts discovered from hdplay4u.tv extractions
const allowedStreamHosts = new Set<string>([
  'hdplay4u.tv',
  'www.hdplay4u.tv',
  'vesperlyn.vip',
]);

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (normalized.startsWith('fe80')) return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateIp(normalized.slice(7));
    }
    return false;
  }
  return true;
}

async function assertSafePublicHttpsUrl(rawUrl: string, requireAllowlistedHost: boolean): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS URLs are permitted');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Disallowed host');
  }
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new Error('Private IP address blocked');
  }
  if (requireAllowlistedHost && !allowedStreamHosts.has(hostname)) {
    throw new Error(`Host not in extracted stream allowlist: ${hostname}`);
  }
  if (!net.isIP(hostname)) {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length) throw new Error('DNS resolution failed');
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        throw new Error('Resolved private IP blocked');
      }
    }
  }
  return parsed;
}

function unsealPaUrl(sealed: string | null | undefined, sealKey: string): string {
  if (!sealed) return '';
  const trimmed = String(sealed).trim();
  if (!trimmed.startsWith('pa!~')) {
    if (trimmed.startsWith('/')) return `${BASE_URL}${trimmed}`;
    return trimmed;
  }
  const payload = trimmed.slice(4);
  const b64 = payload.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const raw = Buffer.from(b64 + pad, 'base64');
  const keyBuf = Buffer.from(sealKey || 'pa4u-stream-seal-v1', 'utf8');
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw[i] ^ keyBuf[i % keyBuf.length];
  }
  const decoded = out.toString('utf8');
  if (decoded.startsWith('/')) return `${BASE_URL}${decoded}`;
  return decoded;
}

function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  return str
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&ndash;|&mdash;/gi, '-')
    .replace(/&hellip;/gi, '...')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _m;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _m;
    });
}

function registerHostFromUrl(urlStr: string) {
  try {
    const u = new URL(urlStr);
    if (u.protocol === 'https:' && u.hostname) {
      allowedStreamHosts.add(u.hostname.toLowerCase());
    }
  } catch {
    // ignore invalid URL
  }
}

async function preloadSavedStreamHosts() {
  const candidates = [
    path.resolve(__dirname, 'data', 'url-replacement', 'stream-health', 'atoz-registry.json'),
    path.resolve(__dirname, 'data', 'url-replacement', 'stream-health', 'working-streams.json'),
  ];
  for (const filePath of candidates) {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const entries: any[] = Array.isArray(parsed?.streams)
        ? parsed.streams
        : parsed?.byPath && typeof parsed.byPath === 'object'
          ? Object.values(parsed.byPath)
          : [];
      for (const entry of entries) {
        if (entry?.streamUrl) registerHostFromUrl(String(entry.streamUrl));
      }
    } catch {
      // file may not exist on first boot
    }
  }
}

export interface CatalogItem {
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
  searchText: string;
}

function parseCatalogHtml(html: string): {
  items: CatalogItem[];
  totalPages: number;
  genres: string[];
  industries: string[];
  langs: string[];
} {
  const items: CatalogItem[] = [];
  const seen = new Set<string>();

  const cardRegex = /<article\b([^>]*)>([\s\S]*?)<\/article>/gi;
  let match: RegExpExecArray | null;
  while ((match = cardRegex.exec(html)) !== null) {
    const attrs = match[1];
    const body = match[2];

    const hrefMatch = body.match(/<a[^>]+href=["'](\/(?:watch|series)\/[^"']+)["']/i);
    if (!hrefMatch) continue;
    const itemPath = hrefMatch[1];
    if (seen.has(itemPath)) continue;
    seen.add(itemPath);

    const getAttr = (name: string) => {
      const m = attrs.match(new RegExp(`${name}=["']([^"']*)["']`, 'i'));
      return m ? decodeHtmlEntities(m[1]) : '';
    };

    const title =
      getAttr('data-title') ||
      decodeHtmlEntities((body.match(/aria-label=["']([^"']+)["']/i)?.[1] || '').trim()) ||
      itemPath;

    const genresRaw = getAttr('data-genres');
    const langsRaw = getAttr('data-langs');
    const year = getAttr('data-year');
    const quality = getAttr('data-quality');
    const searchText = getAttr('data-search') || `${title} ${genresRaw} ${langsRaw} ${year} ${quality}`.toLowerCase();
    const imgMatch = body.match(/<img[^>]+src=["']([^"']+)["']/i);
    const poster = imgMatch ? imgMatch[1] : '';
    const seasonMatch = body.match(/<span[^>]*badge-season[^>]*>([^<]+)<\/span>/i);
    const seasonBadge = seasonMatch ? seasonMatch[1].trim() : '';

    const firstChar = title.trim().charAt(0).toUpperCase();
    const letter = /[A-Z]/.test(firstChar) ? firstChar : '#';

    items.push({
      id: itemPath.replace(/^\/(?:watch|series)\//, ''),
      path: itemPath,
      url: `${BASE_URL}${itemPath}`,
      type: itemPath.startsWith('/series/') ? 'series' : 'movie',
      title,
      letter,
      year,
      quality,
      genres: genresRaw ? genresRaw.split(',').map((g) => g.trim()).filter(Boolean) : [],
      langs: langsRaw ? langsRaw.split(',').map((l) => l.trim()).filter(Boolean) : [],
      poster,
      seasonBadge,
      searchText,
    });
  }

  const pageNums = Array.from(html.matchAll(/[?&]page=(\d+)/g)).map((m) => Number(m[1]));
  const totalPages = pageNums.length ? Math.max(...pageNums) : 1;

  const genres = Array.from(new Set(Array.from(html.matchAll(/href=["']\/\?genre=([a-z0-9-]+)["']/gi)).map((m) => m[1]))).sort();
  const industries = Array.from(new Set(Array.from(html.matchAll(/href=["']\/\?industry=([a-z0-9-]+)["']/gi)).map((m) => m[1]))).sort();
  const langs = Array.from(new Set(Array.from(html.matchAll(/href=["']\/\?lang=([a-z0-9-]+)["']/gi)).map((m) => m[1]))).sort();

  return { items, totalPages, genres, industries, langs };
}

const RETRY_USER_AGENTS = [
  USER_AGENT,
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0',
];

async function fetchHdPlayPage(urlStr: string): Promise<string> {
  const refererCandidates = [`${BASE_URL}/`, 'https://www.google.com/', ''];
  let lastErr: Error | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const ua = RETRY_USER_AGENTS[attempt % RETRY_USER_AGENTS.length];
    const ref = refererCandidates[attempt % refererCandidates.length];
    const headers: Record<string, string> = {
      'User-Agent': ua,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
    };
    if (ref) headers.Referer = ref;

    try {
      const resp = await fetch(urlStr, {
        headers,
        signal: AbortSignal.timeout(18000),
      });

      if (resp.ok) {
        const html = await resp.text();
        const lower = html.toLowerCase();
        const isChallenge =
          (lower.includes('just a moment...') || lower.includes('cf-browser-verification') || lower.includes('attention required! | cloudflare')) &&
          !html.includes('__PA_PLAY__') &&
          !html.includes('<article');
        if (!isChallenge && html.trim().length > 0) {
          return html;
        }
        lastErr = new Error('hdplay4u.tv returned anti-bot HTML challenge');
      } else {
        lastErr = new Error(`hdplay4u.tv returned HTTP ${resp.status}`);
        if (![403, 429, 500, 502, 503, 504].includes(resp.status)) {
          throw lastErr;
        }
      }
    } catch (err: any) {
      lastErr = err instanceof Error ? err : new Error(String(err || 'Fetch failed'));
    }

    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
    }
  }

  const finalErr: any = lastErr || new Error('hdplay4u.tv fetch failed after retries');
  finalErr.httpStatus = 502;
  throw finalErr;
}

export interface SeriesEpisode {
  path: string;
  season: number;
  episode: number;
  title: string;
  sourceUrl?: string;
  streamUrl?: string;
  primaryStreamUrl?: string;
  fallbackStreamUrl?: string;
  streamM3u8Url?: string;
  playableProxyUrl?: string;
  extractApiUrl?: string;
  directStreamUrl?: string | null;
  directStreams?: Array<{ id: number | string; label: string; rawM3u8Url: string; proxyUrl: string }>;
  preIndexed?: boolean;
  preIndexStatus?: string;
  indexedAt?: string | null;
  expiresAt?: string | null;
}

let episodePreIndex: ReturnType<typeof createEpisodePreIndexManager> | null = null;

export interface SeriesSeasonGroup {
  season: number;
  episodeCount: number;
  episodes: SeriesEpisode[];
}

export interface ExtractedResult {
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
  languages: any[];
  qualities: any[];
  poster: string;
  cover: string;
  embedUrl: string;
  streams: any[];
  episodes: SeriesEpisode[];
  seasons: SeriesSeasonGroup[];
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface FullCatalogResult {
  items: CatalogItem[];
  totalPages: number;
  genres: string[];
  industries: string[];
  langs: string[];
  letterCounts: Record<string, number>;
}

const fullCatalogCache: {
  entry: CacheEntry<FullCatalogResult> | null;
  promise: Promise<FullCatalogResult> | null;
} = { entry: null, promise: null };

const seriesEpisodesCache = new Map<string, CacheEntry<{
  episodes: SeriesEpisode[];
  seasons: SeriesSeasonGroup[];
}>>();

const extractedCache = new Map<string, CacheEntry<Omit<ExtractedResult, 'streams'> & {
  streams: Array<{
    id: number | string;
    label: string;
    versionSlug: string | null;
    languages: any[];
    qualities: any[];
    rawM3u8Url: string;
    thumbsVttUrl: string;
    thumbsSpriteUrl: string;
  }>;
}>>();

interface CompleteSeriesEntry {
  item: CatalogItem;
  totalSeasons: number;
  totalEpisodes: number;
  seasons: SeriesSeasonGroup[];
}

interface CompleteIndexData {
  builtAt: string;
  totalPages: number;
  movies: CatalogItem[];
  series: CompleteSeriesEntry[];
  genres: string[];
  industries: string[];
  langs: string[];
  letterCounts: Record<string, number>;
}

const completeIndexState: {
  entry: CacheEntry<CompleteIndexData> | null;
  promise: Promise<CompleteIndexData> | null;
  building: boolean;
  totalSeries: number;
  completedSeries: number;
  totalSeasons: number;
  totalEpisodes: number;
  lastError: string;
} = {
  entry: null,
  promise: null,
  building: false,
  totalSeries: 0,
  completedSeries: 0,
  totalSeasons: 0,
  totalEpisodes: 0,
  lastError: '',
};

const ALPHABET_KEYS = [
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '#',
];

function computeLetterCounts(items: CatalogItem[]): Record<string, number> {
  const counts: Record<string, number> = { ALL: items.length };
  for (const k of ALPHABET_KEYS) counts[k] = 0;
  for (const item of items) {
    counts[item.letter] = (counts[item.letter] || 0) + 1;
  }
  return counts;
}

function getProxyBaseUrl(req: Request): string {
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = (req.get('x-forwarded-host') || req.get('host') || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

function groupEpisodesBySeason(episodes: SeriesEpisode[]): SeriesSeasonGroup[] {
  const map = new Map<number, SeriesEpisode[]>();
  for (const ep of episodes) {
    if (!map.has(ep.season)) map.set(ep.season, []);
    map.get(ep.season)!.push(ep);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([season, eps]) => ({
      season,
      episodeCount: eps.length,
      episodes: eps.sort((a, b) => a.episode - b.episode),
    }));
}

function parseEpisodesFromSeriesHtml(html: string, targetMap: Map<string, SeriesEpisode>) {
  // Primary: match episode cards inside #epList (identified by id="ep-<num>" and class="... ep ...")
  const epCardRegex = /<a\b([^>]*id=["']ep-\d+["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let epMatch: RegExpExecArray | null;
  while ((epMatch = epCardRegex.exec(html)) !== null) {
    const attrs = epMatch[1];
    const body = epMatch[2];
    const hrefMatch = attrs.match(/href=["'](\/series\/[^"']+\/s-(\d+)\/ep-(\d+))["']/i);
    if (!hrefMatch) continue;
    const epPath = hrefMatch[1];
    if (targetMap.has(epPath)) continue;
    const h3 = body.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] || body;
    const text = decodeHtmlEntities(h3.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    targetMap.set(epPath, {
      path: epPath,
      season: Number(hrefMatch[2]),
      episode: Number(hrefMatch[3]),
      title: text || `S${hrefMatch[2]} E${hrefMatch[3]}`,
    });
  }

  // Fallback if layout lacks id="ep-..."
  if (targetMap.size === 0) {
    const fallbackRegex = /<a\b([^>]*href=["'](\/series\/[^"']+\/s-(\d+)\/ep-(\d+))["'][^>]*)>([\s\S]*?)<\/a>/gi;
    while ((epMatch = fallbackRegex.exec(html)) !== null) {
      const attrs = epMatch[1];
      if (/class=["'][^"']*chip/i.test(attrs)) continue;
      const epPath = epMatch[2];
      if (targetMap.has(epPath)) continue;
      const h3 = epMatch[5].match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] || epMatch[5];
      const text = decodeHtmlEntities(h3.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      if (/^(next|prev|previous)$/i.test(text)) continue;
      targetMap.set(epPath, {
        path: epPath,
        season: Number(epMatch[3]),
        episode: Number(epMatch[4]),
        title: text || `S${epMatch[3]} E${epMatch[4]}`,
      });
    }
  }
}

async function extractSeriesSeasonsAndEpisodes(
  seriesBasePath: string,
  initialHtml?: string
): Promise<{ episodes: SeriesEpisode[]; seasons: SeriesSeasonGroup[] }> {
  // Normalize /series/<id>/s-XX/ep-YY -> /series/<id> for cache sharing
  const rootMatch = seriesBasePath.match(/^(\/series\/[^/]+)/);
  const rootSeriesPath = rootMatch ? rootMatch[1] : seriesBasePath;
  const cached = seriesEpisodesCache.get(rootSeriesPath);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const firstHtml = initialHtml || (await fetchHdPlayPage(`${BASE_URL}${rootSeriesPath}`));
  const epMap = new Map<string, SeriesEpisode>();
  parseEpisodesFromSeriesHtml(firstHtml, epMap);

  const chipRegex = /<a\b([^>]*class=["'][^"']*\bchip\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  const seasonChipUrls: string[] = [];
  let chipMatch: RegExpExecArray | null;
  while ((chipMatch = chipRegex.exec(firstHtml)) !== null) {
    const href = chipMatch[1].match(/href=["'](\/series\/[^"']+)["']/i)?.[1];
    if (href && !seasonChipUrls.includes(href)) {
      seasonChipUrls.push(href);
    }
  }

  const coveredSeasons = new Set(Array.from(epMap.values()).map((e) => e.season));
  const missingSeasonUrls = seasonChipUrls.filter((u) => {
    const sm = u.match(/\/s-(\d+)/);
    return sm ? !coveredSeasons.has(Number(sm[1])) : false;
  });

  if (missingSeasonUrls.length > 0) {
    const extraHtmls = await Promise.allSettled(
      missingSeasonUrls.map((u) => fetchHdPlayPage(`${BASE_URL}${u}`))
    );
    for (const r of extraHtmls) {
      if (r.status === 'fulfilled') {
        parseEpisodesFromSeriesHtml(r.value, epMap);
      }
    }
  }

  const episodes = Array.from(epMap.values()).sort((a, b) =>
    a.season !== b.season ? a.season - b.season : a.episode - b.episode
  );
  const seasons = groupEpisodesBySeason(episodes);
  const result = { episodes, seasons };

  seriesEpisodesCache.set(rootSeriesPath, {
    value: result,
    expiresAt: Date.now() + 30 * 60 * 1000,
  });
  return result;
}

async function fetchAllCatalogPages(force = false): Promise<FullCatalogResult> {
  if (!force && fullCatalogCache.entry && fullCatalogCache.entry.expiresAt > Date.now()) {
    return fullCatalogCache.entry.value;
  }
  if (!force && fullCatalogCache.promise) {
    return await fullCatalogCache.promise;
  }

  const job = (async () => {
    const firstHtml = await fetchHdPlayPage(`${BASE_URL}/`);
    const firstParsed = parseCatalogHtml(firstHtml);
    const totalPages = Math.max(1, firstParsed.totalPages);

    const items: CatalogItem[] = [];
    const seen = new Set<string>();
    for (const it of firstParsed.items) {
      if (!seen.has(it.path)) {
        seen.add(it.path);
        items.push(it);
      }
    }

    const remainingPages = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);
    for (let i = 0; i < remainingPages.length; i += 8) {
      const batch = remainingPages.slice(i, i + 8);
      const htmls = await Promise.all(
        batch.map((p) => fetchHdPlayPage(`${BASE_URL}/?page=${p}`))
      );
      for (const html of htmls) {
        const parsed = parseCatalogHtml(html);
        for (const it of parsed.items) {
          if (!seen.has(it.path)) {
            seen.add(it.path);
            items.push(it);
          }
        }
      }
    }

    const value = {
      items,
      totalPages,
      genres: firstParsed.genres,
      industries: firstParsed.industries,
      langs: firstParsed.langs,
      letterCounts: computeLetterCounts(items),
    };
    fullCatalogCache.entry = {
      value,
      expiresAt: Date.now() + 10 * 60 * 1000,
    };
    return value;
  })();

  fullCatalogCache.promise = job;
  try {
    return await job;
  } finally {
    fullCatalogCache.promise = null;
  }
}

async function buildCompleteCatalogWithEpisodes(force = false): Promise<CompleteIndexData> {
  if (!force && completeIndexState.entry && completeIndexState.entry.expiresAt > Date.now()) {
    return completeIndexState.entry.value;
  }
  if (!force && completeIndexState.promise) {
    return await completeIndexState.promise;
  }

  const job = (async () => {
    completeIndexState.building = true;
    completeIndexState.lastError = '';
    completeIndexState.completedSeries = 0;
    completeIndexState.totalSeasons = 0;
    completeIndexState.totalEpisodes = 0;

    try {
      const catalog = await fetchAllCatalogPages(force);
      const movies = catalog.items.filter((i) => i.type === 'movie');
      const seriesItems = catalog.items.filter((i) => i.type === 'series');
      completeIndexState.totalSeries = seriesItems.length;

      const seriesEntries: CompleteSeriesEntry[] = [];
      for (let i = 0; i < seriesItems.length; i += 12) {
        const batch = seriesItems.slice(i, i + 12);
        const results = await Promise.allSettled(
          batch.map((s) => extractSeriesSeasonsAndEpisodes(s.path))
        );
        results.forEach((r, idx) => {
          const item = batch[idx];
          if (r.status === 'fulfilled') {
            const { seasons, episodes } = r.value;
            seriesEntries.push({
              item,
              totalSeasons: seasons.length,
              totalEpisodes: episodes.length,
              seasons,
            });
            completeIndexState.totalSeasons += seasons.length;
            completeIndexState.totalEpisodes += episodes.length;
          } else {
            seriesEntries.push({
              item,
              totalSeasons: 0,
              totalEpisodes: 0,
              seasons: [],
            });
          }
          completeIndexState.completedSeries += 1;
        });
      }

      const data: CompleteIndexData = {
        builtAt: new Date().toISOString(),
        totalPages: catalog.totalPages,
        movies,
        series: seriesEntries,
        genres: catalog.genres,
        industries: catalog.industries,
        langs: catalog.langs,
        letterCounts: catalog.letterCounts,
      };
      completeIndexState.entry = {
        value: data,
        expiresAt: Date.now() + 15 * 60 * 1000,
      };
      return data;
    } catch (err: any) {
      completeIndexState.lastError = err?.message || 'Failed to build complete index';
      throw err;
    } finally {
      completeIndexState.building = false;
    }
  })();

  completeIndexState.promise = job;
  try {
    return await job;
  } finally {
    completeIndexState.promise = null;
  }
}

async function extractItemFromPath(
  itemPath: string,
  proxyBase: string,
  includeAllSeasons = true,
  forceRefresh = false
): Promise<ExtractedResult> {
  const cleanPath = itemPath.startsWith('http')
    ? new URL(itemPath).pathname
    : itemPath.startsWith('/')
      ? itemPath
      : `/${itemPath}`;

  if (!/^\/(?:watch|series)\/[a-zA-Z0-9_/-]+$/.test(cleanPath)) {
    throw new Error('Path must be a valid /watch/... or /series/... hdplay4u.tv route');
  }

  const cacheKey = `${cleanPath}::${includeAllSeasons ? 'full' : 'fast'}`;
  const cachedBase = !forceRefresh ? extractedCache.get(cacheKey) : undefined;
  let baseData = cachedBase && cachedBase.expiresAt > Date.now() ? cachedBase.value : null;

  if (!baseData) {
    let targetUrl = `${BASE_URL}${cleanPath}`;
    let html: string;
    try {
      html = await fetchHdPlayPage(targetUrl);
    } catch (primaryErr) {
      const fbCfg = episodePreIndex?.getFallbackConfig();
      if (fbCfg?.enabled && fbCfg.secondaryBaseUrl) {
        targetUrl = `${fbCfg.secondaryBaseUrl}${cleanPath}`;
        html = await fetchHdPlayPage(targetUrl);
      } else {
        throw primaryErr;
      }
    }

    const sealMatch = html.match(/window\.__PA_SEAL_KEY__\s*=\s*["']([^"']+)["']/);
    const sealKey = sealMatch ? sealMatch[1] : 'pa4u-stream-seal-v1';

    const playMatch = html.match(/window\.__PA_PLAY__\s*=\s*(\{[\s\S]*?\});\s*(?:<\/script>|window\.|!function)/);
    const fallbackMatch = !playMatch ? html.match(/window\.__PA_PLAY__\s*=\s*(\{.*?\});/) : null;
    const jsonStr = playMatch ? playMatch[1] : fallbackMatch ? fallbackMatch[1] : null;

    if (!jsonStr) {
      throw new Error('Stream metadata (__PA_PLAY__) was not found on this page');
    }

    const playData = JSON.parse(jsonStr);
    const item = playData.item || {};
    const movie = playData.movie || {};

    const rawStreams = Array.isArray(playData.streams) ? playData.streams : [];
    const streams = rawStreams
      .map((s: any, idx: number) => {
        const unsealed = unsealPaUrl(s.m3u8_url, sealKey);
        if (unsealed) registerHostFromUrl(unsealed);
        return {
          id: s.id ?? idx,
          label: s.label || s.version_slug || `Stream #${idx + 1}`,
          versionSlug: s.version_slug || null,
          languages: s.languages || item.languages || [],
          qualities: s.qualities || item.qualities || [],
          rawM3u8Url: unsealed,
          thumbsVttUrl: unsealPaUrl(s.thumbs_vtt_url, sealKey),
          thumbsSpriteUrl: unsealPaUrl(s.thumbs_sprite_url, sealKey),
        };
      })
      .filter((s: any) => Boolean(s.rawM3u8Url));

    if (streams.length === 0 && item.video_url) {
      const unsealed = unsealPaUrl(item.video_url, sealKey);
      if (unsealed) {
        registerHostFromUrl(unsealed);
        streams.push({
          id: item.stream_id || 0,
          label: item.print_name || 'Primary Stream',
          versionSlug: null,
          languages: item.languages || [],
          qualities: item.qualities || [],
          rawM3u8Url: unsealed,
          thumbsVttUrl: unsealPaUrl(item.thumbs_url, sealKey),
          thumbsSpriteUrl: unsealPaUrl(item.thumbs_sprite_url, sealKey),
        });
      }
    }

    let episodes: SeriesEpisode[] = [];
    let seasons: SeriesSeasonGroup[] = [];
    const isSeries = Boolean(item.is_series || cleanPath.startsWith('/series/'));
    if (isSeries) {
      if (includeAllSeasons) {
        const seriesData = await extractSeriesSeasonsAndEpisodes(cleanPath, html);
        episodes = seriesData.episodes;
        seasons = seriesData.seasons;
      } else {
        const epMap = new Map<string, SeriesEpisode>();
        parseEpisodesFromSeriesHtml(html, epMap);
        episodes = Array.from(epMap.values()).sort((a, b) =>
          a.season !== b.season ? a.season - b.season : a.episode - b.episode
        );
        seasons = groupEpisodesBySeason(episodes);
      }
    }

    baseData = {
      ok: true,
      sourceUrl: targetUrl,
      path: cleanPath,
      id: item.imdb_id || item.key || movie.imdb_id || String(item.id || ''),
      tmdbId: item.tmdb_id || movie.tmdb_id || null,
      imdbId: item.imdb_id || movie.imdb_id || null,
      isSeries,
      season: item.season || null,
      episode: item.episode || null,
      title: decodeHtmlEntities(String(item.title || movie.title || cleanPath)),
      showTitle: item.show_title ? decodeHtmlEntities(String(item.show_title)) : null,
      episodeTitle: item.episode_title ? decodeHtmlEntities(String(item.episode_title)) : null,
      overview: decodeHtmlEntities(String(item.overview || movie.overview || '')),
      releaseDate: item.release_date || movie.release_date || '',
      runtimeMinutes: item.runtime_minutes || movie.runtime_minutes || null,
      categories: item.categories || [],
      languages: item.languages || [],
      qualities: item.qualities || [],
      poster: item.poster || movie.poster_url || '',
      cover: item.cover || movie.cover_url || '',
      embedUrl: playData.embed_url || '',
      streams,
      episodes,
      seasons,
    };

    extractedCache.set(cacheKey, {
      value: baseData,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
  } else {
    for (const s of baseData.streams) {
      if (s.rawM3u8Url) registerHostFromUrl(s.rawM3u8Url);
    }
  }

  if (episodePreIndex && /^\/series\/[^/]+\/s-\d+\/ep-\d+/i.test(cleanPath) && baseData.streams.length > 0) {
    episodePreIndex.upsertFromExtract(
      cleanPath,
      baseData.streams.map((s) => ({ id: s.id, label: s.label, rawM3u8Url: s.rawM3u8Url })),
      {
        title: baseData.title,
        season: baseData.season ?? undefined,
        episode: baseData.episode ?? undefined,
      }
    );
  }

  const mapEp = (ep: SeriesEpisode): SeriesEpisode =>
    episodePreIndex
      ? episodePreIndex.enrichEpisodePayload(ep, proxyBase)
      : {
          ...ep,
          sourceUrl: `${BASE_URL}${ep.path}`,
          streamUrl: `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(ep.path)}`,
          streamM3u8Url: `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(ep.path)}`,
          playableProxyUrl: `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(ep.path)}`,
          extractApiUrl: `${proxyBase}/api/extract?path=${encodeURIComponent(ep.path)}`,
        };

  return {
    ...baseData,
    episodes: baseData.episodes.map(mapEp),
    seasons: baseData.seasons.map((sg) => ({
      ...sg,
      episodes: sg.episodes.map(mapEp),
    })),
    streams: baseData.streams.map((s, idx) => ({
      ...s,
      streamUrl: s.rawM3u8Url,
      proxyM3u8Url: s.rawM3u8Url
        ? `${proxyBase}/api/hls?url=${encodeURIComponent(s.rawM3u8Url)}&path=${encodeURIComponent(cleanPath)}`
        : '',
      streamM3u8Url: `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(cleanPath)}&stream=${idx}`,
    })),
  };
}

function filterCatalogItems(
  items: CatalogItem[],
  opts: { letter: string; q: string; type: string; genre: string; lang: string }
): CatalogItem[] {
  const qLower = opts.q.toLowerCase();
  const genreLower = opts.genre.toLowerCase();
  const langLower = opts.lang.toLowerCase();
  return items.filter((item) => {
    const matchLetter = opts.letter === 'ALL' || item.letter === opts.letter;
    const matchType = !opts.type || opts.type === 'ALL' || item.type === opts.type;
    const matchGenre = !genreLower || item.genres.some((g) => g.toLowerCase() === genreLower);
    const matchLang = !langLower || item.langs.some((l) => l.toLowerCase() === langLower);
    const matchQ =
      !qLower ||
      item.title.toLowerCase().includes(qLower) ||
      item.id.toLowerCase().includes(qLower) ||
      item.searchText.toLowerCase().includes(qLower);
    return matchLetter && matchType && matchGenre && matchLang && matchQ;
  });
}

async function fetchAndRewriteM3u8(
  targetRaw: string,
  proxyBase: string,
  fallbackPath?: string
): Promise<{
  contentType: string;
  cacheControl: string;
  body: string | Buffer;
}> {
  const targetUrl = await assertSafePublicHttpsUrl(targetRaw, true);
  let upstream: globalThis.Response | null = null;
  let lastFetchErr: any = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetch(targetUrl.toString(), {
        headers: {
          'User-Agent': USER_AGENT,
          Referer: `${BASE_URL}/`,
          Origin: BASE_URL,
          Accept: '*/*',
        },
        signal: AbortSignal.timeout(20000),
      });
      if ((resp.status === 429 || resp.status >= 500) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 200));
        continue;
      }
      upstream = resp;
      break;
    } catch (e: any) {
      lastFetchErr = e;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 200));
        continue;
      }
    }
  }
  if (!upstream) {
    throw lastFetchErr || new Error('Upstream CDN fetch failed');
  }

  if (!upstream.ok) {
    const err: any = new Error(`Upstream CDN error: HTTP ${upstream.status}`);
    err.httpStatus = upstream.status;
    throw err;
  }

  const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
  const finalUrl = upstream.url || targetUrl.toString();
  registerHostFromUrl(finalUrl);

  const isPlaylistHint =
    contentType.includes('mpegurl') ||
    contentType.includes('m3u') ||
    targetUrl.pathname.endsWith('.m3u8');

  const rawBuf = Buffer.from(await upstream.arrayBuffer());
  const headText = rawBuf.subarray(0, 64).toString('utf8').trimStart();
  const headLower = headText.toLowerCase();
  const isM3u8 = headText.startsWith('#EXTM3U') || (isPlaylistHint && rawBuf.toString('utf8').includes('#EXTM3U'));
  const isMpegTs = rawBuf.length > 0 && rawBuf[0] === 0x47 && (rawBuf.length < 189 || rawBuf[188] === 0x47);
  const boxTag = rawBuf.length >= 8 ? rawBuf.subarray(4, 8).toString('ascii') : '';
  const isFmp4 = boxTag === 'ftyp' || boxTag === 'styp' || boxTag === 'moof' || boxTag === 'sidx';
  const looksLikeHtmlDoc =
    !isM3u8 &&
    !isMpegTs &&
    !isFmp4 &&
    (headLower.startsWith('<!doctype') ||
      headLower.startsWith('<html') ||
      headLower.startsWith('<head') ||
      headLower.startsWith('<body') ||
      headLower.startsWith('<!'));

  if (looksLikeHtmlDoc) {
    const err: any = new Error('Upstream CDN returned HTML error page instead of HLS stream');
    err.httpStatus = 502;
    throw err;
  }

  if (isM3u8) {
    const text = rawBuf.toString('utf8');
    const pathSuffix = fallbackPath ? `&path=${encodeURIComponent(fallbackPath)}` : '';
    let nextIsMediaSegment = false;
    const rewritten = text
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          if (trimmed.startsWith('#EXTINF:')) {
            nextIsMediaSegment = true;
          } else if (trimmed.startsWith('#EXT-X-STREAM-INF:') || trimmed.startsWith('#EXT-X-I-FRAME-STREAM-INF:')) {
            nextIsMediaSegment = false;
          }
          const isInitSegTag = trimmed.startsWith('#EXT-X-MAP:') || trimmed.startsWith('#EXT-X-KEY:');
          return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
            try {
              const abs = new URL(uri, finalUrl).toString();
              registerHostFromUrl(abs);
              const segSuffix = isInitSegTag ? '&seg=1' : '';
              return `URI="${proxyBase}/api/hls?url=${encodeURIComponent(abs)}${pathSuffix}${segSuffix}"`;
            } catch {
              return `URI="${uri}"`;
            }
          });
        }
        const segSuffix = nextIsMediaSegment ? '&seg=1' : '';
        nextIsMediaSegment = false;
        try {
          const abs = new URL(trimmed, finalUrl).toString();
          registerHostFromUrl(abs);
          return `${proxyBase}/api/hls?url=${encodeURIComponent(abs)}${pathSuffix}${segSuffix}`;
        } catch {
          return line;
        }
      })
      .join('\n');

    return {
      contentType: 'application/vnd.apple.mpegurl; charset=utf-8',
      cacheControl: 'no-cache',
      body: rewritten,
    };
  }

  let resolvedContentType = contentType;
  if (isMpegTs) {
    resolvedContentType = 'video/mp2t';
  } else if (isFmp4) {
    resolvedContentType = 'video/mp4';
  } else if (headText.includes('WEBVTT')) {
    resolvedContentType = 'text/vtt; charset=utf-8';
  }

  return {
    contentType: resolvedContentType,
    cacheControl: 'public, max-age=300',
    body: rawBuf,
  };
}

async function resolveAndSendFreshStreamByPath(
  itemPath: string,
  proxyBase: string,
  res: Response,
  preferredIdx = 0,
  forceFreshFirst = false
) {
  const cleanEpPath = itemPath.startsWith('http')
    ? new URL(itemPath).pathname
    : itemPath.startsWith('/')
      ? itemPath
      : `/${itemPath}`;

  const sendPayload = (payload: { contentType: string; cacheControl: string; body: string | Buffer }) => {
    res.setHeader('Content-Type', payload.contentType);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', payload.cacheControl);
    res.send(payload.body);
  };

  const tryDirectCandidateUrl = async (rawUrl: string) => {
    await assertSafePublicHttpsUrl(rawUrl, false);
    registerHostFromUrl(rawUrl);
    return await fetchAndRewriteM3u8(rawUrl, proxyBase, cleanEpPath);
  };

  const tryExtractAndFetch = async (forceRefresh: boolean) => {
    const extracted = await extractItemFromPath(cleanEpPath, proxyBase, false, forceRefresh);
    const streams = extracted.streams.filter((s) => Boolean(s.rawM3u8Url));
    if (streams.length === 0) {
      throw new Error('No playable stream found for this item');
    }
    const ordered =
      preferredIdx > 0 && preferredIdx < streams.length
        ? [streams[preferredIdx], ...streams.filter((_, idx) => idx !== preferredIdx)]
        : streams;

    let lastErr: any = null;
    for (const candidate of ordered) {
      try {
        return await fetchAndRewriteM3u8(candidate.rawM3u8Url, proxyBase, extracted.path);
      } catch (err: any) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('All candidate CDN streams failed');
  };

  const tryFallbackUrls = async (fallbackUrls: string[]) => {
    for (const fbUrl of fallbackUrls) {
      try {
        if (/\.m3u8(\?|$)/i.test(fbUrl) || !/^https?:\/\/[^/]+\/(?:watch|series)\//i.test(fbUrl)) {
          return await tryDirectCandidateUrl(fbUrl);
        }
        // Fallback secondary page URL (/watch/... or /series/...)
        const safePage = await assertSafePublicHttpsUrl(fbUrl, false);
        const html = await fetchHdPlayPage(safePage.toString());
        const sealKey = html.match(/window\.__PA_SEAL_KEY__\s*=\s*["']([^"']+)["']/)?.[1] || 'pa4u-stream-seal-v1';
        const playStr =
          html.match(/window\.__PA_PLAY__\s*=\s*(\{[\s\S]*?\});\s*(?:<\/script>|window\.|!function)/)?.[1] ||
          html.match(/window\.__PA_PLAY__\s*=\s*(\{.*?\});/)?.[1];
        if (!playStr) continue;
        const playData = JSON.parse(playStr);
        const fbStreams = Array.isArray(playData.streams) ? playData.streams : [];
        for (const s of fbStreams) {
          const unsealed = unsealPaUrl(s?.m3u8_url, sealKey);
          if (!unsealed) continue;
          try {
            return await tryDirectCandidateUrl(unsealed);
          } catch {
            // continue to next candidate
          }
        }
      } catch {
        // continue to next fallback URL
      }
    }
    return null;
  };

  // Dual-Source + Smart Lazy Cache via pickStreamUrl()
  const pick = episodePreIndex
    ? episodePreIndex.pickStreamUrl(cleanEpPath, preferredIdx)
    : { primaryUrls: [], fallbackUrls: [], fromCache: false };

  // 1. Primary (Lazy-Cached hit): fast path without touching hdplay4u.tv
  if (!forceFreshFirst && pick.fromCache && pick.primaryUrls.length > 0) {
    for (const cachedUrl of pick.primaryUrls) {
      try {
        const fastPayload = await fetchAndRewriteM3u8(cachedUrl, proxyBase, cleanEpPath);
        sendPayload(fastPayload);
        return;
      } catch (err: any) {
        const st = typeof err?.httpStatus === 'number' ? err.httpStatus : 0;
        if (st === 403 || st === 404 || st === 410 || st === 502) {
          // Invalidate expired/blocked cache on 403/404/HTML and re-resolve live
          episodePreIndex?.invalidateRecord(cleanEpPath);
        }
      }
    }
    episodePreIndex?.invalidateRecord(cleanEpPath);
    forceFreshFirst = true;
  }

  // 2. Primary Live Resolution on hdplay4u.tv (populates Smart Lazy Cache TTL 3.5h)
  let primaryErr: any = null;
  try {
    const payload = await tryExtractAndFetch(forceFreshFirst);
    sendPayload(payload);
    return;
  } catch (err: any) {
    primaryErr = err;
    if (!forceFreshFirst) {
      try {
        episodePreIndex?.invalidateRecord(cleanEpPath);
        const retryPayload = await tryExtractAndFetch(true);
        sendPayload(retryPayload);
        return;
      } catch (retryErr: any) {
        primaryErr = retryErr;
      }
    }
  }

  // 3. Dual-Source Fallback: try secondary configured source / mirror URL on Primary 403/404/HTML failure
  if (pick.fallbackUrls.length > 0) {
    const fbPayload = await tryFallbackUrls(pick.fallbackUrls);
    if (fbPayload) {
      sendPayload(fbPayload);
      return;
    }
  }

  const finalErr: any = new Error(
    `यह एपिसोड अभी उपलब्ध नहीं है — स्रोत साइट से लिंक नहीं मिला। (${primaryErr?.message || 'Source unavailable'})`
  );
  finalErr.httpStatus = 502;
  throw finalErr;
}

async function startServer() {
  await preloadSavedStreamHosts();
  const port = Number(process.env.PORT) || 3000;

  episodePreIndex = createEpisodePreIndexManager({
    getAllEpisodeTargets: async (forceRefreshCatalog = false) => {
      const full = await buildCompleteCatalogWithEpisodes(forceRefreshCatalog);
      const targets: Array<{
        path: string;
        seriesPath: string;
        seriesTitle: string;
        season: number;
        episode: number;
        title: string;
      }> = [];
      for (const s of full.series) {
        for (const sg of s.seasons) {
          for (const ep of sg.episodes) {
            targets.push({
              path: ep.path,
              seriesPath: s.item.path,
              seriesTitle: s.item.title,
              season: ep.season,
              episode: ep.episode,
              title: ep.title,
            });
          }
        }
      }
      return targets;
    },
    extractDirectStreamsForEpisode: async (epPath: string, forceRefresh = true) => {
      const localBase = `http://127.0.0.1:${port}`;
      const ext = await extractItemFromPath(epPath, localBase, false, forceRefresh);
      return {
        title: ext.title,
        streams: ext.streams.map((s) => ({
          id: s.id,
          label: s.label,
          rawM3u8Url: s.rawM3u8Url,
        })),
      };
    },
    registerHostFromUrl,
    getProxyBaseUrl,
    baseUrlGetter: () => BASE_URL,
  });
  await episodePreIndex.loadFromDisk();

  const vegaplayManager = createVegaPlayManager({
    getBaseUrl: () => BASE_URL,
    getProxyBaseUrl,
    getPort: () => port,
    registerHostFromUrl,
  });
  await vegaplayManager.loadConfig();

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, source: BASE_URL, timestamp: new Date().toISOString() });
  });

  // Live catalog fetcher (supports scope=all for all 24 pages + A-Z counts, or paginated page/pages)
  app.get('/api/catalog', async (req: Request, res: Response) => {
    try {
      const scope = String(req.query.scope || 'page').toLowerCase();
      const page = Math.max(1, Number(req.query.page || 1));
      const pagesToFetch = Math.min(8, Math.max(1, Number(req.query.pages || 1)));
      const genre = typeof req.query.genre === 'string' && req.query.genre !== 'ALL' ? req.query.genre.trim() : '';
      const lang = typeof req.query.lang === 'string' && req.query.lang !== 'ALL' ? req.query.lang.trim() : '';
      const industry = typeof req.query.industry === 'string' && req.query.industry !== 'ALL' ? req.query.industry.trim() : '';
      const type = typeof req.query.type === 'string' && req.query.type !== 'ALL' ? req.query.type.trim() : '';
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const letter = typeof req.query.letter === 'string' ? req.query.letter.trim().toUpperCase() : 'ALL';
      const force = req.query.refresh === '1';

      if (scope === 'all' && !industry) {
        const full = await fetchAllCatalogPages(force);
        const filtered = filterCatalogItems(full.items, { letter, q, type, genre, lang });
        res.json({
          ok: true,
          source: BASE_URL,
          scope: 'all',
          page: 1,
          pagesScanned: full.totalPages,
          totalPages: full.totalPages,
          totalFetched: full.items.length,
          count: filtered.length,
          items: filtered,
          letterCounts: full.letterCounts,
          filters: { genres: full.genres, industries: full.industries, langs: full.langs },
          fetchedAt: new Date().toISOString(),
        });
        return;
      }

      const effectivePages = q ? Math.max(pagesToFetch, 6) : pagesToFetch;
      const buildUrl = (p: number) => {
        const u = new URL(`${BASE_URL}/`);
        if (p > 1) u.searchParams.set('page', String(p));
        if (genre) u.searchParams.set('genre', genre);
        if (lang) u.searchParams.set('lang', lang);
        if (industry) u.searchParams.set('industry', industry);
        if (type) u.searchParams.set('type', type);
        return u.toString();
      };

      const pageIndices = Array.from({ length: effectivePages }, (_, i) => page + i);
      const htmlResults = await Promise.all(pageIndices.map((p) => fetchHdPlayPage(buildUrl(p))));

      const allItems: CatalogItem[] = [];
      const seenPaths = new Set<string>();
      let totalPages = 1;
      let genres: string[] = [];
      let industries: string[] = [];
      let langs: string[] = [];

      htmlResults.forEach((html, idx) => {
        const parsed = parseCatalogHtml(html);
        if (idx === 0) {
          totalPages = parsed.totalPages;
          genres = parsed.genres;
          industries = parsed.industries;
          langs = parsed.langs;
        }
        for (const item of parsed.items) {
          if (!seenPaths.has(item.path)) {
            seenPaths.add(item.path);
            allItems.push(item);
          }
        }
      });

      const filtered = filterCatalogItems(allItems, { letter, q, type: '', genre: '', lang: '' });

      res.json({
        ok: true,
        source: BASE_URL,
        scope: 'page',
        page,
        pagesScanned: effectivePages,
        totalPages,
        totalFetched: allItems.length,
        count: filtered.length,
        items: filtered,
        letterCounts: computeLetterCounts(allItems),
        filters: { genres, industries, langs },
        fetchedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Failed to fetch live catalog' });
    }
  });

  // Complete index status & background warm-up trigger
  app.get('/api/complete/status', async (_req: Request, res: Response) => {
    const cached = completeIndexState.entry && completeIndexState.entry.expiresAt > Date.now()
      ? completeIndexState.entry.value
      : null;
    res.json({
      ok: true,
      ready: Boolean(cached),
      building: completeIndexState.building,
      completedSeries: cached ? cached.series.length : completeIndexState.completedSeries,
      totalSeries: cached ? cached.series.length : completeIndexState.totalSeries,
      totalMovies: cached ? cached.movies.length : 0,
      totalSeasons: cached
        ? cached.series.reduce((sum, s) => sum + s.totalSeasons, 0)
        : completeIndexState.totalSeasons,
      totalEpisodes: cached
        ? cached.series.reduce((sum, s) => sum + s.totalEpisodes, 0)
        : completeIndexState.totalEpisodes,
      letterCounts: cached?.letterCounts || fullCatalogCache.entry?.value.letterCounts || null,
      builtAt: cached?.builtAt || null,
      lastError: completeIndexState.lastError || null,
    });
  });

  app.post('/api/complete/build', (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    void buildCompleteCatalogWithEpisodes(force).catch(() => {});
    res.json({
      ok: true,
      started: true,
      building: completeIndexState.building,
      ready: Boolean(!force && completeIndexState.entry && completeIndexState.entry.expiresAt > Date.now()),
    });
  });

  // On-demand live HLS resolver for any movie (/watch/...) or episode (/series/.../s-XX/ep-YY)
  app.get('/api/stream.m3u8', async (req: Request, res: Response) => {
    try {
      const raw = String(req.query.path || req.query.url || '').trim();
      if (!raw) {
        res.status(400).send('Missing path parameter');
        return;
      }
      if (raw.startsWith('http')) {
        const parsed = new URL(raw);
        const activeHost = new URL(BASE_URL).hostname.toLowerCase();
        if (!['hdplay4u.tv', 'www.hdplay4u.tv', activeHost].includes(parsed.hostname.toLowerCase())) {
          res.status(400).send('Only active catalog source paths are supported');
          return;
        }
      }
      const proxyBase = getProxyBaseUrl(req);
      const streamIdx = Math.max(0, Number(req.query.stream || 0));
      const forceFresh = req.query.refresh === '1';
      await resolveAndSendFreshStreamByPath(raw, proxyBase, res, streamIdx, forceFresh);
    } catch (err: any) {
      res.status(502).send(`Stream resolve error: ${err?.message || 'Unknown error'}`);
    }
  });

  // Clean episodeId master playlist route: /api/hls/:episodeId/master.m3u8
  app.get('/api/hls/:episodeId/master.m3u8', async (req: Request, res: Response) => {
    try {
      const episodeId = String(req.params.episodeId || '').trim();
      const queryPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
      let targetPath = queryPath;

      if (!targetPath) {
        const epMatch = episodeId.match(/^([a-zA-Z0-9_-]+?)[-_]s(\d{1,2})[-_]?e(?:p)?(\d{1,3})$/i);
        if (epMatch) {
          const sNum = epMatch[2].padStart(2, '0');
          const eNum = epMatch[3].padStart(2, '0');
          targetPath = `/series/${epMatch[1]}/s-${sNum}/ep-${eNum}`;
        } else if (/^\/(?:watch|series)\//.test(episodeId)) {
          targetPath = episodeId;
        } else if (/^[a-zA-Z0-9_-]+$/.test(episodeId)) {
          targetPath = `/watch/${episodeId}`;
        }
      }

      if (!targetPath || !/^\/(?:watch|series)\/[a-zA-Z0-9_/-]+$/.test(targetPath)) {
        res.status(400).send('Invalid episodeId or path parameter');
        return;
      }

      const proxyBase = getProxyBaseUrl(req);
      const streamIdx = Math.max(0, Number(req.query.stream || 0));
      const forceFresh = req.query.refresh === '1';
      await resolveAndSendFreshStreamByPath(targetPath, proxyBase, res, streamIdx, forceFresh);
    } catch (err: any) {
      res.status(502).send(`HLS master resolve failed: ${err?.message || 'Upstream unavailable'}`);
    }
  });

  // Live single-item extractor (/watch/... or /series/..., includes ALL seasons & episodes)
  app.get('/api/extract', async (req: Request, res: Response) => {
    try {
      const raw = String(req.query.path || req.query.url || '').trim();
      if (!raw) {
        res.status(400).json({ ok: false, error: 'Missing path or url parameter' });
        return;
      }
      if (raw.startsWith('http')) {
        const parsed = new URL(raw);
        const activeHost = new URL(BASE_URL).hostname.toLowerCase();
        if (!['hdplay4u.tv', 'www.hdplay4u.tv', activeHost].includes(parsed.hostname.toLowerCase())) {
          res.status(400).json({ ok: false, error: 'Only active catalog source URLs are supported' });
          return;
        }
      }
      const proxyBase = getProxyBaseUrl(req);
      const result = await extractItemFromPath(raw, proxyBase, true);
      res.json(result);
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Extraction failed' });
    }
  });

  // Complete A-Z JSON export (Movies + Web Series + Seasons + Episodes + working links)
  app.get('/api/export.json', async (req: Request, res: Response) => {
    try {
      const letter = typeof req.query.letter === 'string' ? req.query.letter.trim().toUpperCase() : 'ALL';
      const type = typeof req.query.type === 'string' && req.query.type !== 'ALL' ? req.query.type.trim() : 'ALL';
      const genre = typeof req.query.genre === 'string' && req.query.genre !== 'ALL' ? req.query.genre.trim() : '';
      const lang = typeof req.query.lang === 'string' && req.query.lang !== 'ALL' ? req.query.lang.trim() : '';
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const includeEpisodes = req.query.includeEpisodes !== '0';
      const download = req.query.download === '1';
      const force = req.query.refresh === '1';
      const proxyBase = getProxyBaseUrl(req);

      let moviesSource: CatalogItem[] = [];
      let seriesSource: CompleteSeriesEntry[] = [];
      let totalPages = 1;
      let letterCounts: Record<string, number> = {};
      let genres: string[] = [];
      let langs: string[] = [];
      let builtAt = new Date().toISOString();

      if (includeEpisodes) {
        const full = await buildCompleteCatalogWithEpisodes(force);
        moviesSource = full.movies;
        seriesSource = full.series;
        totalPages = full.totalPages;
        letterCounts = full.letterCounts;
        genres = full.genres;
        langs = full.langs;
        builtAt = full.builtAt;
      } else {
        const cat = await fetchAllCatalogPages(force);
        moviesSource = cat.items.filter((i) => i.type === 'movie');
        seriesSource = cat.items
          .filter((i) => i.type === 'series')
          .map((item) => ({ item, totalSeasons: 0, totalEpisodes: 0, seasons: [] }));
        totalPages = cat.totalPages;
        letterCounts = cat.letterCounts;
        genres = cat.genres;
        langs = cat.langs;
      }

      const filteredMovieSet = new Set(
        filterCatalogItems(moviesSource, { letter, q, type, genre, lang }).map((m) => m.path)
      );
      const filteredSeriesSet = new Set(
        filterCatalogItems(seriesSource.map((s) => s.item), { letter, q, type, genre, lang }).map((s) => s.path)
      );

      const moviesOut = (type === 'series' ? [] : moviesSource.filter((m) => filteredMovieSet.has(m.path))).map((m) => {
        const liveStream = `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(m.path)}`;
        return {
          id: m.id,
          title: m.title,
          letter: m.letter,
          year: m.year,
          quality: m.quality,
          genres: m.genres,
          langs: m.langs,
          poster: m.poster,
          path: m.path,
          sourceUrl: m.url,
          extractApiUrl: `${proxyBase}/api/extract?path=${encodeURIComponent(m.path)}`,
          streamUrl: liveStream,
          playableProxyUrl: liveStream,
          streamM3u8Url: liveStream,
        };
      });

      const seriesOut = (type === 'movie' ? [] : seriesSource.filter((s) => filteredSeriesSet.has(s.item.path))).map((s) => {
        const seriesStream = `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(s.item.path)}`;
        return {
          id: s.item.id,
          title: s.item.title,
          letter: s.item.letter,
          year: s.item.year,
          quality: s.item.quality,
          seasonBadge: s.item.seasonBadge,
          genres: s.item.genres,
          langs: s.item.langs,
          poster: s.item.poster,
          path: s.item.path,
          sourceUrl: s.item.url,
          extractApiUrl: `${proxyBase}/api/extract?path=${encodeURIComponent(s.item.path)}`,
          streamUrl: seriesStream,
          playableProxyUrl: seriesStream,
          streamM3u8Url: seriesStream,
          totalSeasons: s.totalSeasons,
          totalEpisodes: s.totalEpisodes,
          seasons: s.seasons.map((sg) => ({
            season: sg.season,
            episodeCount: sg.episodeCount,
            episodes: sg.episodes.map((ep) => {
              if (episodePreIndex) {
                return episodePreIndex.enrichEpisodePayload(ep, proxyBase);
              }
              const epStream = `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(ep.path)}`;
              return {
                season: ep.season,
                episode: ep.episode,
                title: ep.title,
                path: ep.path,
                sourceUrl: `${BASE_URL}${ep.path}`,
                extractApiUrl: `${proxyBase}/api/extract?path=${encodeURIComponent(ep.path)}`,
                streamUrl: epStream,
                playableProxyUrl: epStream,
                streamM3u8Url: epStream,
              };
            }),
          })),
        };
      });

      const totalSeasons = seriesOut.reduce((acc, s) => acc + s.totalSeasons, 0);
      const totalEpisodes = seriesOut.reduce((acc, s) => acc + s.totalEpisodes, 0);

      const aToZ: Record<string, any> = {};
      for (const l of ['ALL', ...ALPHABET_KEYS]) {
        const lQuery = encodeURIComponent(l);
        aToZ[l] = {
          count: letterCounts[l] ?? 0,
          m3uUrl: `${proxyBase}/api/playlist.m3u?scope=all&letter=${lQuery}&includeEpisodes=1`,
          m3uDownloadUrl: `${proxyBase}/api/playlist.m3u?scope=all&letter=${lQuery}&includeEpisodes=1&download=1`,
          jsonUrl: `${proxyBase}/api/export.json?letter=${lQuery}&includeEpisodes=1`,
          jsonDownloadUrl: `${proxyBase}/api/export.json?letter=${lQuery}&includeEpisodes=1&download=1`,
        };
      }

      if (download) {
        const safeLetter = letter === '#' ? 'num' : letter.replace(/[^A-Z0-9_-]/gi, '');
        const fname = letter === 'ALL' ? 'hdplay4u-complete-A-to-Z.json' : `hdplay4u-letter-${safeLetter}.json`;
        res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.json({
        ok: true,
        source: BASE_URL,
        builtAt,
        totalPages,
        filters: { letter, type, genre: genre || 'ALL', lang: lang || 'ALL', q, availableGenres: genres, availableLangs: langs },
        summary: {
          totalMovies: moviesOut.length,
          totalSeries: seriesOut.length,
          totalSeasons,
          totalEpisodes,
          totalPlayableEntries: moviesOut.length + totalEpisodes + seriesOut.filter((s) => s.totalEpisodes === 0).length,
          letterCounts,
        },
        aToZ,
        movies: moviesOut,
        series: seriesOut,
      });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Failed to build complete JSON export' });
    }
  });

  // Real live M3U playlist generator (supports scope=all with complete Movies + Series + Seasons + Episodes!)
  app.get('/api/playlist.m3u', async (req: Request, res: Response) => {
    try {
      const scope = String(req.query.scope || 'all').toLowerCase();
      const page = Math.max(1, Number(req.query.page || 1));
      const pagesToFetch = Math.min(4, Math.max(1, Number(req.query.pages || 1)));
      const limit = Math.min(5000, Math.max(1, Number(req.query.limit || 5000)));
      const genre = typeof req.query.genre === 'string' && req.query.genre !== 'ALL' ? req.query.genre.trim() : '';
      const lang = typeof req.query.lang === 'string' && req.query.lang !== 'ALL' ? req.query.lang.trim() : '';
      const type = typeof req.query.type === 'string' && req.query.type !== 'ALL' ? req.query.type.trim() : 'ALL';
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const letter = typeof req.query.letter === 'string' ? req.query.letter.trim().toUpperCase() : 'ALL';
      const brand = typeof req.query.brand === 'string' && req.query.brand.trim() ? req.query.brand.trim() : 'HDPlay4u Complete A-Z Live';
      const includeEpisodes = req.query.includeEpisodes !== '0';
      const mode = String(req.query.mode || 'stream').toLowerCase(); // 'stream' (all items via /api/stream.m3u8) or 'direct' (pre-extract <=24)
      const download = req.query.download === '1';
      const force = req.query.refresh === '1';
      const proxyBase = getProxyBaseUrl(req);

      if (scope === 'all' && mode !== 'direct') {
        let moviesList: CatalogItem[] = [];
        let seriesList: CompleteSeriesEntry[] = [];

        if (includeEpisodes) {
          const full = await buildCompleteCatalogWithEpisodes(force);
          moviesList = full.movies;
          seriesList = full.series;
        } else {
          const cat = await fetchAllCatalogPages(force);
          moviesList = cat.items.filter((i) => i.type === 'movie');
          seriesList = cat.items
            .filter((i) => i.type === 'series')
            .map((item) => ({ item, totalSeasons: 0, totalEpisodes: 0, seasons: [] }));
        }

        const filteredMovies = type === 'series'
          ? []
          : filterCatalogItems(moviesList, { letter, q, type: 'ALL', genre, lang });
        const filteredSeriesSet = new Set(
          (type === 'movie' ? [] : filterCatalogItems(seriesList.map((s) => s.item), { letter, q, type: 'ALL', genre, lang })).map((s) => s.path)
        );
        const filteredSeries = seriesList.filter((s) => filteredSeriesSet.has(s.item.path));

        const lines: string[] = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          `#PLAYLIST:${brand} (${letter === 'ALL' ? 'Complete A-Z' : `Letter ${letter}`})`,
          '',
        ];

        let count = 0;
        for (const m of filteredMovies) {
          if (count >= limit) break;
          const group = `Movies • ${(m.genres[0] || 'General').replace(/"/g, '')}`;
          const logo = (m.poster || '').replace(/"/g, '');
          const title = `${m.title}${m.year ? ` (${m.year})` : ''}${m.quality ? ` [${m.quality}]` : ''}`;
          lines.push(`#EXTINF:-1 tvg-id="${m.id}" tvg-logo="${logo}" group-title="${group}",${title}`);
          lines.push(`${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(m.path)}`);
          lines.push('');
          count += 1;
        }

        for (const s of filteredSeries) {
          if (count >= limit) break;
          const item = s.item;
          const logo = (item.poster || '').replace(/"/g, '');
          const safeShow = item.title.replace(/"/g, '');

          if (s.seasons.length === 0) {
            const group = `Series • ${safeShow}`;
            const title = `${item.title}${item.seasonBadge ? ` (${item.seasonBadge})` : ''}${item.quality ? ` [${item.quality}]` : ''}`;
            lines.push(`#EXTINF:-1 tvg-id="${item.id}" tvg-logo="${logo}" group-title="${group}",${title}`);
            lines.push(`${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(item.path)}`);
            lines.push('');
            count += 1;
            continue;
          }

          for (const sg of s.seasons) {
            const sCode = `S${String(sg.season).padStart(2, '0')}`;
            const group = `Series • ${safeShow} • ${sCode}`;
            for (const ep of sg.episodes) {
              if (count >= limit) break;
              const eCode = `E${String(ep.episode).padStart(2, '0')}`;
              const cleanEpTitle = ep.title.replace(/^\d+\s+/, '');
              const title = `${item.title} — ${sCode}${eCode} • ${cleanEpTitle}`;
              lines.push(`#EXTINF:-1 tvg-id="${item.id}-${sCode}${eCode}" tvg-logo="${logo}" group-title="${group}",${title}`);
              lines.push(`${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(ep.path)}`);
              lines.push('');
              count += 1;
            }
          }
        }

        const safeLetter = letter === '#' ? 'num' : letter.replace(/[^A-Z0-9_-]/gi, '');
        const fname = letter === 'ALL' ? 'hdplay4u-complete-A-to-Z.m3u' : `hdplay4u-letter-${safeLetter}.m3u`;
        res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
        if (download) {
          res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
        }
        res.send(lines.join('\n'));
        return;
      }

      // Direct pre-extracted batch mode (for quick single-page direct stream inspection)
      const effectivePages = q ? Math.max(pagesToFetch, 6) : pagesToFetch;
      const directLimit = Math.min(24, limit);
      const buildUrl = (p: number) => {
        const u = new URL(`${BASE_URL}/`);
        if (p > 1) u.searchParams.set('page', String(p));
        if (genre) u.searchParams.set('genre', genre);
        if (lang) u.searchParams.set('lang', lang);
        return u.toString();
      };

      const htmlResults = await Promise.all(
        Array.from({ length: effectivePages }, (_, i) => fetchHdPlayPage(buildUrl(page + i)))
      );

      const items: CatalogItem[] = [];
      const seen = new Set<string>();
      for (const html of htmlResults) {
        for (const item of parseCatalogHtml(html).items) {
          if (!seen.has(item.path)) {
            seen.add(item.path);
            items.push(item);
          }
        }
      }

      const selected = filterCatalogItems(items, { letter, q, type, genre: '', lang: '' }).slice(0, directLimit);
      const lines: string[] = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        `#PLAYLIST:${brand} (Live Extracted)`,
        '',
      ];

      for (let i = 0; i < selected.length; i += 4) {
        const chunk = selected.slice(i, i + 4);
        const extracted = await Promise.allSettled(
          chunk.map((it) => extractItemFromPath(it.path, proxyBase, false))
        );
        extracted.forEach((r, idx) => {
          if (r.status === 'fulfilled' && r.value.streams.length > 0) {
            const meta = r.value;
            const item = chunk[idx];
            const primary = meta.streams[0];
            const group = (meta.categories[0] || item.genres[0] || 'Movies').replace(/"/g, '');
            const logo = (meta.poster || item.poster || '').replace(/"/g, '');
            const title = `${meta.title}${item.year ? ` (${item.year})` : ''}${item.quality ? ` [${item.quality}]` : ''}`;
            lines.push(`#EXTINF:-1 tvg-id="${meta.id}" tvg-logo="${logo}" group-title="${group}",${title}`);
            lines.push(primary.proxyM3u8Url);
            lines.push('');
          }
        });
      }

      res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
      if (download) {
        res.setHeader('Content-Disposition', 'attachment; filename="hdplay4u-live.m3u"');
      }
      res.send(lines.join('\n'));
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Failed to build live M3U playlist' });
    }
  });

  // SSRF-safe HLS Manifest & Segment Proxy (adds Referer: https://hdplay4u.tv/, rewrites relative URLs, auto-recovers 403/404 via &path=)
  app.get('/api/hls', async (req: Request, res: Response) => {
    const targetRaw = String(req.query.url || '').trim();
    const fallbackPathRaw = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    const hasValidFallback = /^\/(?:watch|series)\/[a-zA-Z0-9_/-]+$/.test(fallbackPathRaw);
    const proxyBase = getProxyBaseUrl(req);

    const isSegmentRequest = req.query.seg === '1';

    if (!targetRaw) {
      if (hasValidFallback && !isSegmentRequest) {
        try {
          await resolveAndSendFreshStreamByPath(fallbackPathRaw, proxyBase, res, 0, true);
          return;
        } catch (fallbackErr: any) {
          res.status(502).send(`Stream recovery error: ${fallbackErr?.message || 'Unknown error'}`);
          return;
        }
      }
      res.status(400).send('Missing url parameter');
      return;
    }

    try {
      const payload = await fetchAndRewriteM3u8(
        targetRaw,
        proxyBase,
        hasValidFallback ? fallbackPathRaw : undefined
      );
      res.setHeader('Content-Type', payload.contentType);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', payload.cacheControl);
      res.send(payload.body);
    } catch (err: any) {
      const msg = err?.message || 'Unknown error';
      const upstreamStatus = typeof err?.httpStatus === 'number' ? err.httpStatus : 0;
      const shouldRecoverWithPath =
        hasValidFallback &&
        !isSegmentRequest &&
        (upstreamStatus === 403 ||
          upstreamStatus === 404 ||
          upstreamStatus === 410 ||
          upstreamStatus >= 500 ||
          /allowlist/i.test(msg));

      if (shouldRecoverWithPath) {
        try {
          await resolveAndSendFreshStreamByPath(fallbackPathRaw, proxyBase, res, 0, true);
          return;
        } catch (recoveryErr: any) {
          res.status(502).send(`CDN ${upstreamStatus || 'proxy'} & recovery failed: ${recoveryErr?.message || msg}`);
          return;
        }
      }

      if (upstreamStatus >= 400 && upstreamStatus < 600) {
        res.status(upstreamStatus).send(`Upstream error: HTTP ${upstreamStatus}`);
      } else {
        res.status(502).send(`Proxy error: ${msg}`);
      }
    }
  });

  episodePreIndex.registerRoutes(app);
  vegaplayManager.registerRoutes(app);

  registerNewReleaseRoutes(app, {
    fetchAllCatalogPages,
    extractItemFromPath,
    getProxyBaseUrl,
    getPort: () => port,
  });

  registerUrlReplacementRoutes(app, {
    getBaseUrl: () => BASE_URL,
    setBaseUrl: (nextUrl: string) => {
      BASE_URL = nextUrl.replace(/\/+$/, '');
      registerHostFromUrl(BASE_URL);
    },
    clearCatalogCaches: () => {
      fullCatalogCache.entry = null;
      extractedCache.clear();
      seriesEpisodesCache.clear();
      completeIndexState.entry = null;
    },
    fetchAllCatalogPages,
    extractItemFromPath,
    registerHostFromUrl,
    getProxyBaseUrl,
    getPort: () => port,
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`HDPlay4u Studio server listening on http://0.0.0.0:${port}`);
    episodePreIndex?.startScheduler();
  });
}

startServer();
