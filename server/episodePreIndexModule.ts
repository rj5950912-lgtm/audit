import type { Express, Request, Response } from 'express';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export interface PreIndexedEpisodeStream {
  id: number | string;
  label: string;
  rawM3u8Url: string;
}

export interface PreIndexedEpisodeRecord {
  path: string;
  seriesPath: string;
  seriesTitle: string;
  season: number;
  episode: number;
  title: string;
  streams: PreIndexedEpisodeStream[];
  directStreamUrl: string;
  fallbackStreamUrl?: string;
  indexedAt: string;
  expiresAt: number;
  status: 'READY' | 'FAILED';
  lastError?: string;
}

export interface PreIndexCatalogEpisodeTarget {
  path: string;
  seriesPath: string;
  seriesTitle: string;
  season: number;
  episode: number;
  title: string;
}

export interface FallbackSourceConfig {
  enabled: boolean;
  secondaryBaseUrl: string;
  secondaryJsonFeedUrl: string;
  mappingsByPath: Record<string, string>;
  updatedAt: string | null;
}

export interface EpisodePreIndexDeps {
  getAllEpisodeTargets: (forceCatalogRefresh?: boolean) => Promise<PreIndexCatalogEpisodeTarget[]>;
  extractDirectStreamsForEpisode: (
    epPath: string,
    forceRefresh?: boolean
  ) => Promise<{
    title?: string;
    streams: PreIndexedEpisodeStream[];
  }>;
  registerHostFromUrl: (urlStr: string) => void;
  getProxyBaseUrl: (req: Request) => string;
  baseUrlGetter: () => string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data', 'episode-index');
const INDEX_FILE = path.join(DATA_DIR, 'episodes-streams.json');
const FALLBACK_CONFIG_FILE = path.join(DATA_DIR, 'fallback-source.json');

// Smart Lazy Cache TTL: 3.5 hours (3-4 hours)
const EPISODE_TTL_MS = 3.5 * 60 * 60 * 1000;
const PROACTIVE_REFRESH_WINDOW_MS = 45 * 60 * 1000;
const AUTO_REFRESH_INTERVAL_MS = 30 * 60 * 1000;

function isPrivateIpLocal(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    return (
      p[0] === 10 ||
      p[0] === 127 ||
      p[0] === 0 ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
    );
  }
  const n = ip.toLowerCase();
  if (n === '::1' || n === '::' || n.startsWith('fc') || n.startsWith('fd') || n.startsWith('fe80')) return true;
  if (n.startsWith('::ffff:')) return isPrivateIpLocal(n.slice(7));
  return false;
}

async function validatePublicHttpUrl(rawUrl: string): Promise<string> {
  const parsed = new URL(rawUrl.trim());
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP/HTTPS URLs are permitted for fallback source');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Disallowed internal host');
  }
  if (net.isIP(host)) {
    if (isPrivateIpLocal(host)) throw new Error('Private IP blocked');
  } else {
    const recs = await dns.lookup(host, { all: true });
    if (!recs.length) throw new Error('Fallback host DNS lookup failed');
    for (const r of recs) {
      if (isPrivateIpLocal(r.address)) throw new Error('Resolved private IP blocked');
    }
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function createEpisodePreIndexManager(deps: EpisodePreIndexDeps) {
  const records = new Map<string, PreIndexedEpisodeRecord>();
  let totalCatalogEpisodes = 0;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  let fallbackConfig: FallbackSourceConfig = {
    enabled: true,
    secondaryBaseUrl: '',
    secondaryJsonFeedUrl: '',
    mappingsByPath: {},
    updatedAt: null,
  };

  const state: {
    running: boolean;
    mode: 'lazy-cache' | 'auto-refresh' | 'manual' | 'idle';
    queuedTotal: number;
    processedCount: number;
    succeededCount: number;
    failedCount: number;
    startedAt: string | null;
    finishedAt: string | null;
    lastSavedAt: string | null;
    nextAutoRefreshAt: string | null;
    lastError: string;
    activePromise: Promise<void> | null;
  } = {
    running: false,
    mode: 'lazy-cache',
    queuedTotal: 0,
    processedCount: 0,
    succeededCount: 0,
    failedCount: 0,
    startedAt: null,
    finishedAt: null,
    lastSavedAt: null,
    nextAutoRefreshAt: null,
    lastError: '',
    activePromise: null,
  };

  async function ensureDir() {
    await fs.mkdir(DATA_DIR, { recursive: true });
  }

  async function saveToDisk() {
    await ensureDir();
    const nowIso = new Date().toISOString();
    const obj: Record<string, PreIndexedEpisodeRecord> = {};
    for (const [k, v] of records.entries()) {
      obj[k] = v;
    }
    const payload = {
      updatedAt: nowIso,
      cachePolicy: 'smart-lazy-cache-ttl-3.5h',
      totalCatalogEpisodes,
      totalRecords: records.size,
      episodes: obj,
    };
    const tmpFile = `${INDEX_FILE}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpFile, JSON.stringify(payload), 'utf8');
    await fs.rename(tmpFile, INDEX_FILE);
    state.lastSavedAt = nowIso;
  }

  function scheduleSaveToDisk() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void saveToDisk().catch(() => {});
    }, 1200);
  }

  async function saveFallbackConfig() {
    await ensureDir();
    const tmpFile = `${FALLBACK_CONFIG_FILE}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpFile, JSON.stringify(fallbackConfig, null, 2), 'utf8');
    await fs.rename(tmpFile, FALLBACK_CONFIG_FILE);
  }

  async function loadFromDisk(): Promise<number> {
    await ensureDir();
    try {
      const fbRaw = await fs.readFile(FALLBACK_CONFIG_FILE, 'utf8');
      const fbParsed = JSON.parse(fbRaw);
      if (fbParsed && typeof fbParsed === 'object') {
        fallbackConfig = {
          enabled: fbParsed.enabled !== false,
          secondaryBaseUrl: String(fbParsed.secondaryBaseUrl || ''),
          secondaryJsonFeedUrl: String(fbParsed.secondaryJsonFeedUrl || ''),
          mappingsByPath:
            fbParsed.mappingsByPath && typeof fbParsed.mappingsByPath === 'object'
              ? fbParsed.mappingsByPath
              : {},
          updatedAt: fbParsed.updatedAt ? String(fbParsed.updatedAt) : null,
        };
        if (fallbackConfig.secondaryBaseUrl) deps.registerHostFromUrl(fallbackConfig.secondaryBaseUrl);
        for (const u of Object.values(fallbackConfig.mappingsByPath)) {
          if (typeof u === 'string' && u) deps.registerHostFromUrl(u);
        }
      }
    } catch {
      // optional fallback config file
    }

    try {
      const raw = await fs.readFile(INDEX_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const episodesObj = parsed?.episodes && typeof parsed.episodes === 'object' ? parsed.episodes : {};
      let loaded = 0;
      for (const [epPath, rec] of Object.entries<any>(episodesObj)) {
        if (!rec || typeof rec !== 'object' || !epPath) continue;
        const streams: PreIndexedEpisodeStream[] = Array.isArray(rec.streams)
          ? rec.streams.filter((s: any) => s && typeof s.rawM3u8Url === 'string' && s.rawM3u8Url)
          : [];
        for (const s of streams) {
          deps.registerHostFromUrl(s.rawM3u8Url);
        }
        if (rec.directStreamUrl) {
          deps.registerHostFromUrl(String(rec.directStreamUrl));
        }
        if (rec.fallbackStreamUrl) {
          deps.registerHostFromUrl(String(rec.fallbackStreamUrl));
        }
        records.set(epPath, {
          path: epPath,
          seriesPath: String(rec.seriesPath || epPath.replace(/\/s-\d+\/ep-\d+.*$/, '')),
          seriesTitle: String(rec.seriesTitle || ''),
          season: Number(rec.season || 1),
          episode: Number(rec.episode || 1),
          title: String(rec.title || epPath),
          streams,
          directStreamUrl: String(rec.directStreamUrl || streams[0]?.rawM3u8Url || ''),
          fallbackStreamUrl: rec.fallbackStreamUrl ? String(rec.fallbackStreamUrl) : streams[1]?.rawM3u8Url || undefined,
          indexedAt: String(rec.indexedAt || new Date().toISOString()),
          expiresAt: Number(rec.expiresAt || Date.now() + EPISODE_TTL_MS),
          status: rec.status === 'READY' && (rec.directStreamUrl || streams.length > 0) ? 'READY' : 'FAILED',
          lastError: rec.lastError ? String(rec.lastError) : undefined,
        });
        loaded += 1;
      }
      if (typeof parsed?.totalCatalogEpisodes === 'number' && parsed.totalCatalogEpisodes > 0) {
        totalCatalogEpisodes = parsed.totalCatalogEpisodes;
      }
      if (parsed?.updatedAt) {
        state.lastSavedAt = String(parsed.updatedAt);
      }
      return loaded;
    } catch {
      return 0;
    }
  }

  function getRecord(epPath: string): PreIndexedEpisodeRecord | null {
    return records.get(epPath) || null;
  }

  function getReadyRecord(epPath: string, allowSlightlyStale = false): PreIndexedEpisodeRecord | null {
    const rec = records.get(epPath);
    if (!rec || rec.status !== 'READY' || !rec.directStreamUrl) return null;
    if (!allowSlightlyStale && rec.expiresAt <= Date.now()) return null;
    return rec;
  }

  function invalidateRecord(epPath: string) {
    if (records.delete(epPath)) {
      scheduleSaveToDisk();
    }
  }

  function getFallbackDirectUrl(epPath: string): string | null {
    if (!fallbackConfig.enabled) return null;
    const mapped = fallbackConfig.mappingsByPath[epPath];
    if (mapped) {
      deps.registerHostFromUrl(mapped);
      return mapped;
    }
    const rec = records.get(epPath);
    if (rec?.fallbackStreamUrl) {
      deps.registerHostFromUrl(rec.fallbackStreamUrl);
      return rec.fallbackStreamUrl;
    }
    if (rec && rec.streams.length > 1 && rec.streams[1]?.rawM3u8Url) {
      return rec.streams[1].rawM3u8Url;
    }
    return null;
  }

  /**
   * Dual-Source pickStreamUrl():
   * 1. Returns ordered Primary URL candidates (lazy-cached or fresh live-resolved from hdplay4u.tv)
   * 2. Returns Fallback URL candidates (configured secondary source / mirror URL)
   */
  function pickStreamUrl(epPath: string, preferredIdx = 0): {
    primaryUrls: string[];
    fallbackUrls: string[];
    fromCache: boolean;
  } {
    const rec = getReadyRecord(epPath);
    const primaryUrls: string[] = [];
    const fallbackUrls: string[] = [];

    if (rec && rec.streams.length > 0) {
      const ordered =
        preferredIdx > 0 && preferredIdx < rec.streams.length
          ? [rec.streams[preferredIdx], ...rec.streams.filter((_, idx) => idx !== preferredIdx)]
          : rec.streams;
      for (const s of ordered) {
        if (s.rawM3u8Url && !primaryUrls.includes(s.rawM3u8Url)) {
          primaryUrls.push(s.rawM3u8Url);
        }
      }
    }

    const fbDirect = getFallbackDirectUrl(epPath);
    if (fbDirect && !fallbackUrls.includes(fbDirect)) {
      fallbackUrls.push(fbDirect);
    }
    if (fallbackConfig.enabled && fallbackConfig.secondaryBaseUrl) {
      const secUrl = `${fallbackConfig.secondaryBaseUrl}${epPath}`;
      if (!fallbackUrls.includes(secUrl)) fallbackUrls.push(secUrl);
    }

    return {
      primaryUrls,
      fallbackUrls,
      fromCache: Boolean(rec),
    };
  }

  function upsertFromExtract(
    epPath: string,
    streams: PreIndexedEpisodeStream[],
    meta?: Partial<Pick<PreIndexedEpisodeRecord, 'seriesPath' | 'seriesTitle' | 'season' | 'episode' | 'title'>>
  ) {
    if (!/^\/(?:series|watch)\/[^/]+/i.test(epPath)) return;
    const valid = streams.filter((s) => Boolean(s.rawM3u8Url));
    if (valid.length === 0) return;

    for (const s of valid) {
      deps.registerHostFromUrl(s.rawM3u8Url);
    }

    const existing = records.get(epPath);
    const seasonMatch = epPath.match(/\/s-(\d+)\/ep-(\d+)/i);
    const now = Date.now();
    const mappedFallback = fallbackConfig.mappingsByPath[epPath] || valid[1]?.rawM3u8Url;

    records.set(epPath, {
      path: epPath,
      seriesPath: meta?.seriesPath || existing?.seriesPath || epPath.replace(/\/s-\d+\/ep-\d+.*$/, ''),
      seriesTitle: meta?.seriesTitle || existing?.seriesTitle || '',
      season: meta?.season ?? existing?.season ?? (seasonMatch ? Number(seasonMatch[1]) : 1),
      episode: meta?.episode ?? existing?.episode ?? (seasonMatch ? Number(seasonMatch[2]) : 1),
      title: meta?.title || existing?.title || epPath,
      streams: valid,
      directStreamUrl: valid[0].rawM3u8Url,
      fallbackStreamUrl: mappedFallback || existing?.fallbackStreamUrl,
      indexedAt: new Date(now).toISOString(),
      expiresAt: now + EPISODE_TTL_MS,
      status: 'READY',
    });
    scheduleSaveToDisk();
  }

  async function refreshSingleEpisode(target: PreIndexCatalogEpisodeTarget, forceRefresh = true): Promise<PreIndexedEpisodeRecord> {
    const now = Date.now();
    try {
      const ext = await deps.extractDirectStreamsForEpisode(target.path, forceRefresh);
      const valid = (ext.streams || []).filter((s) => Boolean(s.rawM3u8Url));
      for (const s of valid) {
        deps.registerHostFromUrl(s.rawM3u8Url);
      }
      if (valid.length === 0) {
        const failedRec: PreIndexedEpisodeRecord = {
          ...target,
          streams: [],
          directStreamUrl: '',
          fallbackStreamUrl: fallbackConfig.mappingsByPath[target.path] || undefined,
          indexedAt: new Date(now).toISOString(),
          expiresAt: now + 15 * 60 * 1000,
          status: 'FAILED',
          lastError: 'यह एपिसोड अभी उपलब्ध नहीं है — स्रोत साइट से लिंक नहीं मिला।',
        };
        records.set(target.path, failedRec);
        return failedRec;
      }

      const readyRec: PreIndexedEpisodeRecord = {
        ...target,
        streams: valid,
        directStreamUrl: valid[0].rawM3u8Url,
        fallbackStreamUrl: fallbackConfig.mappingsByPath[target.path] || valid[1]?.rawM3u8Url,
        indexedAt: new Date(now).toISOString(),
        expiresAt: now + EPISODE_TTL_MS,
        status: 'READY',
      };
      records.set(target.path, readyRec);
      return readyRec;
    } catch (err: any) {
      const failedRec: PreIndexedEpisodeRecord = {
        ...target,
        streams: [],
        directStreamUrl: '',
        fallbackStreamUrl: fallbackConfig.mappingsByPath[target.path] || undefined,
        indexedAt: new Date(now).toISOString(),
        expiresAt: now + 15 * 60 * 1000,
        status: 'FAILED',
        lastError: err?.message || 'Episode extraction failed',
      };
      records.set(target.path, failedRec);
      return failedRec;
    }
  }

  /**
   * Manual / Lazy-Cache Auto-Refresh runner:
   * - In 'auto-refresh' mode, ONLY refreshes already-cached episodes approaching expiry (zero bulk scrape!)
   * - In 'manual' mode, refreshes missing or requested series/episodes cleanly.
   */
  async function startBackgroundRun(opts?: {
    forceRefreshAll?: boolean;
    seriesPath?: string;
    onlyCachedExpiring?: boolean;
    mode?: 'lazy-cache' | 'auto-refresh' | 'manual';
  }): Promise<{ started: boolean; queued: number }> {
    if (state.running && state.activePromise) {
      return { started: false, queued: Math.max(0, state.queuedTotal - state.processedCount) };
    }

    state.running = true;
    state.mode = opts?.mode || 'manual';
    state.queuedTotal = 0;
    state.processedCount = 0;
    state.succeededCount = 0;
    state.failedCount = 0;
    state.startedAt = new Date().toISOString();
    state.finishedAt = null;
    state.lastError = '';

    const job = (async () => {
      try {
        const now = Date.now();
        let scoped: PreIndexCatalogEpisodeTarget[] = [];

        if (opts?.onlyCachedExpiring) {
          // Smart Lazy-Cache Auto-Refresh: ONLY refresh already cached episodes that are expiring soon
          for (const rec of records.values()) {
            if (rec.expiresAt <= now + PROACTIVE_REFRESH_WINDOW_MS) {
              scoped.push({
                path: rec.path,
                seriesPath: rec.seriesPath,
                seriesTitle: rec.seriesTitle,
                season: rec.season,
                episode: rec.episode,
                title: rec.title,
              });
            }
          }
        } else {
          const targetsAll = await deps.getAllEpisodeTargets(Boolean(opts?.forceRefreshAll));
          totalCatalogEpisodes = targetsAll.length;
          scoped = opts?.seriesPath
            ? targetsAll.filter((t) => t.seriesPath === opts.seriesPath)
            : targetsAll;

          if (!opts?.forceRefreshAll) {
            scoped = scoped.filter((t) => {
              const rec = records.get(t.path);
              if (!rec) return true;
              if (rec.status !== 'READY' || !rec.directStreamUrl) return true;
              return rec.expiresAt <= now + PROACTIVE_REFRESH_WINDOW_MS;
            });
          }
        }

        state.queuedTotal = scoped.length;
        if (scoped.length === 0) {
          state.finishedAt = new Date().toISOString();
          return;
        }

        const CONCURRENCY = 6;
        for (let i = 0; i < scoped.length; i += CONCURRENCY) {
          const batch = scoped.slice(i, i + CONCURRENCY);
          const settled = await Promise.all(
            batch.map((t) => refreshSingleEpisode(t, true))
          );
          for (const rec of settled) {
            state.processedCount += 1;
            if (rec.status === 'READY') state.succeededCount += 1;
            else state.failedCount += 1;
          }
          if (state.processedCount % 24 === 0 || i + CONCURRENCY >= scoped.length) {
            await saveToDisk();
          }
          if (i + CONCURRENCY < scoped.length) {
            await new Promise((r) => setTimeout(r, 150));
          }
        }
        await saveToDisk();
        state.finishedAt = new Date().toISOString();
      } catch (err: any) {
        state.lastError = err?.message || 'Episode cache refresh failed';
      } finally {
        state.running = false;
        state.mode = 'lazy-cache';
        state.activePromise = null;
      }
    })();

    state.activePromise = job;
    return { started: true, queued: state.queuedTotal };
  }

  function enrichEpisodePayload(
    ep: { path: string; season: number; episode: number; title: string },
    proxyBase: string
  ) {
    const rec = records.get(ep.path);
    const hasDirect = Boolean(rec && rec.status === 'READY' && rec.directStreamUrl);
    const primaryStreamUrl = `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(ep.path)}`;
    const playableProxyUrl =
      hasDirect && rec
        ? `${proxyBase}/api/hls?url=${encodeURIComponent(rec.directStreamUrl)}&path=${encodeURIComponent(ep.path)}`
        : primaryStreamUrl;
    const fbDirect = getFallbackDirectUrl(ep.path);
    const fallbackStreamUrl = fbDirect
      ? `${proxyBase}/api/hls?url=${encodeURIComponent(fbDirect)}&path=${encodeURIComponent(ep.path)}`
      : `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(ep.path)}&refresh=1`;

    return {
      ...ep,
      sourceUrl: `${deps.baseUrlGetter()}${ep.path}`,
      streamUrl: primaryStreamUrl,
      primaryStreamUrl,
      fallbackStreamUrl,
      streamM3u8Url: primaryStreamUrl,
      playableProxyUrl,
      extractApiUrl: `${proxyBase}/api/extract?path=${encodeURIComponent(ep.path)}`,
      directStreamUrl: hasDirect && rec ? rec.directStreamUrl : null,
      directStreams:
        hasDirect && rec
          ? rec.streams.map((s) => ({
              id: s.id,
              label: s.label,
              rawM3u8Url: s.rawM3u8Url,
              proxyUrl: `${proxyBase}/api/hls?url=${encodeURIComponent(s.rawM3u8Url)}&path=${encodeURIComponent(ep.path)}`,
            }))
          : [],
      preIndexed: hasDirect,
      preIndexStatus: hasDirect ? 'READY' : rec?.status || 'LAZY_ON_PLAY',
      indexedAt: rec?.indexedAt || null,
      expiresAt: rec?.expiresAt ? new Date(rec.expiresAt).toISOString() : null,
    };
  }

  function getStatusSummary(proxyBase: string) {
    const now = Date.now();
    let readyCount = 0;
    let failedCount = 0;
    let expiringSoonCount = 0;
    const ep2Samples: any[] = [];

    for (const rec of records.values()) {
      if (rec.status === 'READY' && rec.directStreamUrl) {
        readyCount += 1;
        if (rec.expiresAt <= now + PROACTIVE_REFRESH_WINDOW_MS) {
          expiringSoonCount += 1;
        }
        if (rec.episode >= 2 && ep2Samples.length < 5) {
          ep2Samples.push({
            path: rec.path,
            seriesTitle: rec.seriesTitle,
            season: rec.season,
            episode: rec.episode,
            title: rec.title,
            directStreamUrl: rec.directStreamUrl,
            fallbackStreamUrl: rec.fallbackStreamUrl || null,
            playableProxyUrl: `${proxyBase}/api/hls?url=${encodeURIComponent(rec.directStreamUrl)}&path=${encodeURIComponent(rec.path)}`,
            streamUrl: `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(rec.path)}`,
            indexedAt: rec.indexedAt,
            expiresAt: new Date(rec.expiresAt).toISOString(),
          });
        }
      } else {
        failedCount += 1;
      }
    }

    const total = Math.max(totalCatalogEpisodes, records.size);
    const pendingCount = Math.max(0, total - readyCount - failedCount);
    const progressPct = total > 0 ? Math.min(100, Math.round(((readyCount + failedCount) / total) * 100)) : 0;

    return {
      ok: true,
      cachePolicy: 'smart-lazy-cache',
      storageFile: 'data/episode-index/episodes-streams.json',
      ttlHours: EPISODE_TTL_MS / (60 * 60 * 1000),
      autoRefreshIntervalMinutes: AUTO_REFRESH_INTERVAL_MS / (60 * 1000),
      totalEpisodes: total,
      readyCount,
      pendingCount,
      failedCount,
      expiringSoonCount,
      progressPct,
      running: state.running,
      mode: state.mode,
      queuedTotal: state.queuedTotal,
      processedCount: state.processedCount,
      succeededCount: state.succeededCount,
      runFailedCount: state.failedCount,
      startedAt: state.startedAt,
      finishedAt: state.finishedAt,
      lastSavedAt: state.lastSavedAt,
      nextAutoRefreshAt: state.nextAutoRefreshAt,
      lastError: state.lastError,
      dualSource: {
        enabled: fallbackConfig.enabled,
        hasSecondaryBaseUrl: Boolean(fallbackConfig.secondaryBaseUrl),
        secondaryBaseUrl: fallbackConfig.secondaryBaseUrl,
        secondaryJsonFeedUrl: fallbackConfig.secondaryJsonFeedUrl,
        customFallbackMappingsCount: Object.keys(fallbackConfig.mappingsByPath).length,
      },
      sampleIndexedEpisodes2Plus: ep2Samples,
    };
  }

  /**
   * Smart Lazy-Cache Scheduler:
   * Does NOT bulk-scrape all 3,523 episodes on boot; only refreshes already-cached
   * (played) episodes that are approaching TTL expiry every 30 minutes.
   */
  function startScheduler() {
    const scheduleNextLabel = () => {
      state.nextAutoRefreshAt = new Date(Date.now() + AUTO_REFRESH_INTERVAL_MS).toISOString();
    };
    scheduleNextLabel();

    setInterval(() => {
      scheduleNextLabel();
      void startBackgroundRun({ onlyCachedExpiring: true, mode: 'auto-refresh' }).catch(() => {});
    }, AUTO_REFRESH_INTERVAL_MS);
  }

  function registerRoutes(app: Express) {
    app.get('/api/episodes/preindex/status', (req: Request, res: Response) => {
      const proxyBase = deps.getProxyBaseUrl(req);
      res.json(getStatusSummary(proxyBase));
    });

    app.post('/api/episodes/preindex/run', async (req: Request, res: Response) => {
      try {
        const forceRefreshAll = Boolean(req.body?.forceRefreshAll);
        const seriesPath = typeof req.body?.seriesPath === 'string' ? req.body.seriesPath.trim() : undefined;
        const onlyCachedExpiring = Boolean(req.body?.onlyCachedExpiring);
        const result = await startBackgroundRun({
          forceRefreshAll,
          seriesPath,
          onlyCachedExpiring,
          mode: 'manual',
        });
        const proxyBase = deps.getProxyBaseUrl(req);
        res.json({
          ...getStatusSummary(proxyBase),
          triggered: result.started,
          queued: result.queued,
        });
      } catch (err: any) {
        res.status(500).json({ ok: false, error: err?.message || 'Failed to start episode pre-indexing' });
      }
    });

    app.get('/api/episodes/fallback-source', (_req: Request, res: Response) => {
      res.json({ ok: true, config: fallbackConfig });
    });

    app.post('/api/episodes/fallback-source', async (req: Request, res: Response) => {
      try {
        const enabled = req.body?.enabled !== false;
        const rawBase = typeof req.body?.secondaryBaseUrl === 'string' ? req.body.secondaryBaseUrl.trim() : '';
        const rawFeed = typeof req.body?.secondaryJsonFeedUrl === 'string' ? req.body.secondaryJsonFeedUrl.trim() : '';
        const mappingsRaw =
          req.body?.mappingsByPath && typeof req.body.mappingsByPath === 'object' ? req.body.mappingsByPath : null;

        const cleanBase = rawBase ? await validatePublicHttpUrl(rawBase) : '';
        const cleanFeed = rawFeed ? await validatePublicHttpUrl(rawFeed) : '';
        const nextMappings: Record<string, string> = { ...fallbackConfig.mappingsByPath };

        if (mappingsRaw) {
          for (const [k, v] of Object.entries<any>(mappingsRaw)) {
            if (typeof k === 'string' && /^\/(?:watch|series)\/[a-zA-Z0-9_/-]+$/.test(k)) {
              if (!v) {
                delete nextMappings[k];
              } else if (typeof v === 'string') {
                const validated = await validatePublicHttpUrl(v);
                deps.registerHostFromUrl(validated);
                nextMappings[k] = validated;
              }
            }
          }
        }

        if (cleanBase) deps.registerHostFromUrl(cleanBase);

        fallbackConfig = {
          enabled,
          secondaryBaseUrl: cleanBase,
          secondaryJsonFeedUrl: cleanFeed,
          mappingsByPath: nextMappings,
          updatedAt: new Date().toISOString(),
        };
        await saveFallbackConfig();
        res.json({ ok: true, config: fallbackConfig });
      } catch (err: any) {
        res.status(400).json({ ok: false, error: err?.message || 'Invalid fallback source configuration' });
      }
    });
  }

  return {
    loadFromDisk,
    saveToDisk,
    getRecord,
    getReadyRecord,
    invalidateRecord,
    pickStreamUrl,
    getFallbackDirectUrl,
    getFallbackConfig: () => fallbackConfig,
    upsertFromExtract,
    startBackgroundRun,
    enrichEpisodePayload,
    getStatusSummary,
    startScheduler,
    registerRoutes,
  };
}
