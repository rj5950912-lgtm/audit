import type { Express, Request, Response } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

export interface VegaPlayCatalogItem {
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
  searchText: string;
}

export interface VegaPlayModuleDeps {
  getBaseUrl: () => string;
  getProxyBaseUrl: (req: Request) => string;
  getPort: () => number;
  registerHostFromUrl: (urlStr: string) => void;
}

const VEGAPLAY_BASE = 'https://vegaplay.im';
const DATA_DIR = path.resolve(process.cwd(), 'data', 'vegaplay');
const FALLBACK_CONFIG_FILE = path.join(DATA_DIR, 'fallback-bridge.json');

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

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

function unsealPaUrl(sealed: string, sealKey = 'pa4u-stream-seal-v1'): string {
  if (!sealed || typeof sealed !== 'string') return '';
  const s = sealed.trim();
  if (!s.startsWith('pa!~')) return s.startsWith('/') ? `${VEGAPLAY_BASE}${s}` : s;
  try {
    const payload = s.slice(4);
    const pad = '='.repeat((4 - (payload.length % 4)) % 4);
    const raw = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
    const keyBuf = Buffer.from(sealKey, 'utf8');
    const decoded = Buffer.alloc(raw.length);
    for (let i = 0; i < raw.length; i++) {
      decoded[i] = raw[i] ^ keyBuf[i % keyBuf.length];
    }
    const res = decoded.toString('utf8');
    return res.startsWith('/') ? `${VEGAPLAY_BASE}${res}` : res;
  } catch {
    return '';
  }
}

async function fetchVegaPlayPage(urlStr: string): Promise<string> {
  const resp = await fetch(urlStr, {
    headers: {
      'User-Agent': USER_AGENT,
      Referer: `${VEGAPLAY_BASE}/`,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!resp.ok) {
    throw new Error(`vegaplay.im returned HTTP ${resp.status}`);
  }
  return await resp.text();
}

function parseVegaPlayCatalogHtml(html: string): { items: VegaPlayCatalogItem[]; totalPages: number } {
  const items: VegaPlayCatalogItem[] = [];
  const seen = new Set<string>();

  // Extract pagination total pages
  let totalPages = 1;
  const pageMatches = html.match(/\/page\/(\d+)\//g);
  if (pageMatches) {
    const nums = pageMatches.map((m) => {
      const n = m.match(/\/page\/(\d+)\//);
      return n ? Number(n[1]) : 1;
    });
    if (nums.length > 0) totalPages = Math.max(...nums, 1);
  }

  // Parse item cards
  const cardRegex = /<article\b([^>]*)>([\s\S]*?)<\/article>/gi;
  let match: RegExpExecArray | null;
  while ((match = cardRegex.exec(html)) !== null) {
    const body = match[2];
    const hrefMatch = body.match(/<a[^>]+href=["'](https?:\/[^"']+|\/[^"']+)["']/i);
    if (!hrefMatch) continue;
    let rawHref = hrefMatch[1];
    let path = rawHref;
    if (rawHref.startsWith('http')) {
      try {
        path = new URL(rawHref).pathname;
      } catch {
        continue;
      }
    }
    if (!path || seen.has(path)) continue;
    seen.add(path);

    const aTagMatch = body.match(/<a\b([^>]*?)>([\s\S]*?)<\/a>/gi);
    let rawTitle = '';
    for (const aTag of (aTagMatch || [])) {
      const titleAttr = aTag.match(/title=["']([^"']+)["']/i);
      if (titleAttr && titleAttr[1].trim().length > 2 && !/read more/i.test(titleAttr[1])) {
        rawTitle = titleAttr[1];
        break;
      }
      const textInner = aTag.replace(/<[^>]+>/g, '').trim();
      if (textInner.length > 2 && !/read more|watch/i.test(textInner)) {
        rawTitle = textInner;
        break;
      }
    }
    if (!rawTitle) {
      const hMatch = body.match(/<h[234][^>]*>([\s\S]*?)<\/h[234]>|<div[^>]+class=["'][^"']*(?:title|name)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
      rawTitle = hMatch ? hMatch[1] || hMatch[2] : '';
    }
    let title = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, '').trim());
    if (!title || title === 'Untitled' || title.length < 2) {
      const slug = path.split('/').filter(Boolean).pop() || 'Movie';
      title = slug.replace(/^tt/, 'Title ').replace(/[-_]/g, ' ');
    }

    const posterMatch = body.match(/src=["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i);
    const poster = posterMatch ? posterMatch[1] : '';

    const yearMatch = body.match(/\b(19\d{2}|20\d{2})\b/);
    const year = yearMatch ? yearMatch[1] : '';

    const qualityMatch = body.match(/\b(4K|1080p|720p|CAM|HDRip|WEB-DL)\b/i);
    const quality = qualityMatch ? qualityMatch[1].toUpperCase() : '1080p';

    const isSeries = /series|season|episode|ep-|s\d+/i.test(path) || /series/i.test(body);
    const type: 'movie' | 'series' = isSeries ? 'series' : 'movie';

    const firstChar = title.trim().charAt(0).toUpperCase();
    const letter = /[A-Z]/.test(firstChar) ? firstChar : '#';

    items.push({
      id: path.replace(/^\/(?:movie|series|watch|title)\//, '').replace(/[\/-]/g, ''),
      path,
      url: `${VEGAPLAY_BASE}${path}`,
      type,
      title,
      letter,
      year,
      quality,
      genres: ['VegaPlay Mirror'],
      langs: ['Hindi', 'English'],
      poster,
      searchText: `${title} ${year} vegaplay`.toLowerCase(),
    });
  }

  return { items, totalPages };
}

export function createVegaPlayManager(deps: VegaPlayModuleDeps) {
  let catalogCache: { value: { items: VegaPlayCatalogItem[]; totalPages: number }; expiresAt: number } | null = null;
  let catalogPromise: Promise<{ items: VegaPlayCatalogItem[]; totalPages: number }> | null = null;

  let fallbackBridgeConfig = {
    enabled: true,
    autoFailover: true,
    fallbackSource: 'vegaplay',
    lastFailoverAt: null as string | null,
    failoverCount: 0,
  };

  async function ensureDirs() {
    await fs.mkdir(DATA_DIR, { recursive: true });
  }

  async function loadConfig() {
    try {
      await ensureDirs();
      const raw = await fs.readFile(FALLBACK_CONFIG_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        fallbackBridgeConfig = {
          enabled: parsed.enabled !== false,
          autoFailover: parsed.autoFailover !== false,
          fallbackSource: String(parsed.fallbackSource || 'vegaplay'),
          lastFailoverAt: parsed.lastFailoverAt ? String(parsed.lastFailoverAt) : null,
          failoverCount: Number(parsed.failoverCount || 0),
        };
      }
    } catch {
      // default config
    }
  }

  async function saveConfig() {
    await ensureDirs();
    const tmp = `${FALLBACK_CONFIG_FILE}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(fallbackBridgeConfig, null, 2), 'utf8');
    await fs.rename(tmp, FALLBACK_CONFIG_FILE);
  }

  async function fetchVegaPlayCatalog(force = false): Promise<{ items: VegaPlayCatalogItem[]; totalPages: number }> {
    if (!force && catalogCache && catalogCache.expiresAt > Date.now()) {
      return catalogCache.value;
    }
    if (!force && catalogPromise) {
      return await catalogPromise;
    }

    const job = (async () => {
      const html = await fetchVegaPlayPage(`${VEGAPLAY_BASE}/`);
      const parsed = parseVegaPlayCatalogHtml(html);
      const items = [...parsed.items];
      const totalPages = Math.min(6, parsed.totalPages);

      if (totalPages > 1) {
        const pages = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);
        const batchResults = await Promise.allSettled(
          pages.map((p) => fetchVegaPlayPage(`${VEGAPLAY_BASE}/page/${p}/`))
        );
        for (const r of batchResults) {
          if (r.status === 'fulfilled') {
            const sub = parseVegaPlayCatalogHtml(r.value);
            for (const it of sub.items) {
              if (!items.some((existing) => existing.path === it.path)) {
                items.push(it);
              }
            }
          }
        }
      }

      const val = { items, totalPages };
      catalogCache = { value: val, expiresAt: Date.now() + 15 * 60 * 1000 };
      return val;
    })();

    catalogPromise = job;
    try {
      return await job;
    } finally {
      catalogPromise = null;
    }
  }

  async function extractVegaPlayItem(itemPath: string, proxyBase: string) {
    const cleanPath = itemPath.startsWith('http') ? new URL(itemPath).pathname : itemPath;
    const targetUrl = `${VEGAPLAY_BASE}${cleanPath}`;
    const html = await fetchVegaPlayPage(targetUrl);

    let rawUrl = '';
    let movieTitle = '';
    let moviePoster = '';

    // 1. Try VegaPlay unseal via window.__PA_PLAY__
    const paMatch = html.match(/window\.__PA_PLAY__\s*=\s*(\{.+?\});\s*(?:window\.__PA_SITE__|<|\n)/);
    const sealKeyMatch = html.match(/window\.__PA_SEAL_KEY__\s*=\s*["']([^"']+)["']/);
    const sealKey = sealKeyMatch ? sealKeyMatch[1] : 'pa4u-stream-seal-v1';

    if (paMatch) {
      try {
        const paData = JSON.parse(paMatch[1]);
        const movieObj = paData.movie || paData;
        if (movieObj?.title) movieTitle = movieObj.title;
        if (movieObj?.poster || movieObj?.cover) moviePoster = movieObj.poster || movieObj.cover;
        const streamList = movieObj?.streams || paData?.streams || [];
        for (const st of streamList) {
          const m3u8Sealed = st.m3u8_url || st.url || st.stream_url;
          if (m3u8Sealed) {
            const unsealed = unsealPaUrl(m3u8Sealed, sealKey);
            if (unsealed) {
              rawUrl = unsealed;
              break;
            }
          }
        }
      } catch {
        // fallback to regex
      }
    }

    // 2. Fallback regex extraction if not found in __PA_PLAY__
    if (!rawUrl) {
      const m3u8Match = html.match(/(https?:\/\/[^"']+\.m3u8[^"']*)/i);
      const iframeMatch = html.match(/src=["'](https?:\/\/[^"']+(?:embed|player|video|stream|playlist)[^"']*)["']/i);
      const srcMatch = html.match(/source\b[^>]+src=["'](https?:\/\/[^"']+)["']/i);
      rawUrl = m3u8Match ? m3u8Match[1] : srcMatch ? srcMatch[1] : iframeMatch ? iframeMatch[1] : '';
    }

    if (rawUrl) {
      deps.registerHostFromUrl(rawUrl);
    }

    const titleMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    let title = movieTitle || (titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '').split('|')[0].trim()) : cleanPath);
    if (!title || title === 'Untitled') {
      const slug = cleanPath.split('/').filter(Boolean).pop() || 'Movie';
      title = slug.replace(/^tt/, 'Title ').replace(/[-_]/g, ' ');
    }

    const posterMatch = html.match(/og:image["']\s+content=["'](https?:\/\/[^"']+)["']/i) || html.match(/src=["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i);
    const poster = moviePoster || (posterMatch ? posterMatch[1] : '');

    const streams = rawUrl
      ? [
          {
            id: 1,
            label: 'VegaPlay Live HD Stream',
            rawM3u8Url: rawUrl,
            proxyM3u8Url: `${proxyBase}/api/vegaplay/hls?url=${encodeURIComponent(rawUrl)}&path=${encodeURIComponent(cleanPath)}`,
          },
        ]
      : [
          {
            id: 1,
            label: 'VegaPlay Web View Mirror',
            rawM3u8Url: targetUrl,
            proxyM3u8Url: targetUrl,
          },
        ];

    return {
      ok: true,
      source: VEGAPLAY_BASE,
      path: cleanPath,
      title,
      poster,
      streams,
    };
  }

  async function triggerFailover() {
    fallbackBridgeConfig.lastFailoverAt = new Date().toISOString();
    fallbackBridgeConfig.failoverCount += 1;
    await saveConfig();
    return fallbackBridgeConfig;
  }

  function registerRoutes(app: Express) {
    app.get('/api/vegaplay/status', async (req: Request, res: Response) => {
      try {
        await loadConfig();
        const cat = await fetchVegaPlayCatalog(false);
        res.json({
          ok: true,
          mirrorName: 'VegaPlay (vegaplay.im)',
          mirrorBaseUrl: VEGAPLAY_BASE,
          totalItems: cat.items.length,
          totalPages: cat.totalPages,
          bridgeConfig: fallbackBridgeConfig,
        });
      } catch (err: any) {
        res.status(502).json({
          ok: false,
          mirrorName: 'VegaPlay (vegaplay.im)',
          error: err?.message || 'VegaPlay mirror unreachable',
          bridgeConfig: fallbackBridgeConfig,
        });
      }
    });

    app.get('/api/vegaplay/catalog', async (req: Request, res: Response) => {
      try {
        const force = req.query.refresh === '1';
        const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
        const letter = typeof req.query.letter === 'string' ? req.query.letter.trim().toUpperCase() : 'ALL';
        const cat = await fetchVegaPlayCatalog(force);

        let filtered = cat.items;
        if (letter !== 'ALL') {
          filtered = filtered.filter((i) => i.letter === letter);
        }
        if (q) {
          filtered = filtered.filter((i) => i.searchText.includes(q));
        }

        res.json({
          ok: true,
          total: cat.items.length,
          filteredCount: filtered.length,
          items: filtered,
        });
      } catch (err: any) {
        res.status(502).json({ ok: false, error: err?.message || 'Failed to load VegaPlay catalog' });
      }
    });

    app.get('/api/vegaplay/extract', async (req: Request, res: Response) => {
      try {
        const p = typeof req.query.path === 'string' ? req.query.path.trim() : '';
        if (!p) {
          res.status(400).json({ ok: false, error: 'Missing path parameter' });
          return;
        }
        const proxyBase = deps.getProxyBaseUrl(req);
        const data = await extractVegaPlayItem(p, proxyBase);
        res.json(data);
      } catch (err: any) {
        res.status(502).json({ ok: false, error: err?.message || 'VegaPlay extraction failed' });
      }
    });

    app.get('/api/vegaplay/hls', async (req: Request, res: Response) => {
      try {
        const targetRaw = String(req.query.url || '').trim();
        if (!targetRaw) {
          res.status(400).send('Missing url parameter');
          return;
        }
        const parsed = new URL(targetRaw);
        deps.registerHostFromUrl(targetRaw);

        const upstream = await fetch(parsed.toString(), {
          headers: {
            'User-Agent': USER_AGENT,
            Referer: `${VEGAPLAY_BASE}/`,
            Origin: VEGAPLAY_BASE,
            Accept: '*/*',
          },
          signal: AbortSignal.timeout(15000),
        });

        if (!upstream.ok) {
          res.status(upstream.status).send(`VegaPlay upstream HTTP ${upstream.status}`);
          return;
        }

        const ct = upstream.headers.get('content-type') || 'application/octet-stream';
        const buf = Buffer.from(await upstream.arrayBuffer());
        const text = buf.toString('utf8');
        const proxyBase = deps.getProxyBaseUrl(req);

        if (text.includes('#EXTM3U')) {
          const rewritten = text
            .split(/\r?\n/)
            .map((line) => {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith('#')) return line;
              try {
                const abs = new URL(trimmed, parsed.toString()).toString();
                deps.registerHostFromUrl(abs);
                return `${proxyBase}/api/vegaplay/hls?url=${encodeURIComponent(abs)}`;
              } catch {
                return line;
              }
            })
            .join('\n');

          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(rewritten);
          return;
        }

        res.setHeader('Content-Type', ct);
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.send(buf);
      } catch (err: any) {
        res.status(502).send(`VegaPlay proxy error: ${err?.message || 'Unknown error'}`);
      }
    });

    app.post('/api/vegaplay/failover', async (req: Request, res: Response) => {
      try {
        const enabled = req.body?.enabled !== false;
        const autoFailover = req.body?.autoFailover !== false;
        fallbackBridgeConfig.enabled = enabled;
        fallbackBridgeConfig.autoFailover = autoFailover;
        await saveConfig();

        const triggered = req.body?.trigger === true ? await triggerFailover() : fallbackBridgeConfig;
        res.json({ ok: true, config: triggered });
      } catch (err: any) {
        res.status(500).json({ ok: false, error: err?.message || 'Failover config update failed' });
      }
    });

    app.get('/api/vegaplay/playlist.m3u', async (req: Request, res: Response) => {
      try {
        const letter = typeof req.query.letter === 'string' ? req.query.letter.trim().toUpperCase() : 'ALL';
        const isDownload = req.query.download === '1';
        const cat = await fetchVegaPlayCatalog(false);

        let filtered = cat.items;
        if (letter !== 'ALL') {
          filtered = filtered.filter((i) => i.letter === letter);
        }

        const lines = ['#EXTM3U x-tvg-url=""'];
        for (const item of filtered) {
          const titleClean = item.title.replace(/[\r\n]/g, ' ');
          const logo = item.poster ? ` tvg-logo="${item.poster}"` : '';
          const group = ` group-title="VegaPlay Backup (${item.type.toUpperCase()})"`;
          lines.push(`#EXTINF:-1${logo}${group},${titleClean} (${item.year || '2026'}) [${item.quality}]`);
          lines.push(item.url);
        }

        const m3uContent = lines.join('\n');
        res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
        if (isDownload) {
          res.setHeader('Content-Disposition', `attachment; filename="vegaplay-backup-${letter.toLowerCase()}.m3u"`);
        }
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(m3uContent);
      } catch (err: any) {
        res.status(502).send(`#EXTM3U\n# Error generating VegaPlay M3U: ${err?.message || 'Unknown error'}`);
      }
    });

    app.get('/api/vegaplay/export.json', async (req: Request, res: Response) => {
      try {
        const letter = typeof req.query.letter === 'string' ? req.query.letter.trim().toUpperCase() : 'ALL';
        const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
        const cat = await fetchVegaPlayCatalog(false);
        const proxyBase = deps.getProxyBaseUrl(req);

        let filtered = cat.items;
        if (letter !== 'ALL') {
          filtered = filtered.filter((i) => i.letter === letter);
        }
        if (q) {
          filtered = filtered.filter((i) => i.searchText.includes(q));
        }

        const enrichedItems = filtered.map((it) => ({
          ...it,
          directStreamUrl: it.url,
          streamProxyUrl: `${proxyBase}/api/vegaplay/hls?url=${encodeURIComponent(it.url)}&path=${encodeURIComponent(it.path)}`,
          apiExtractUrl: `${proxyBase}/api/vegaplay/extract?path=${encodeURIComponent(it.path)}`,
        }));

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.json({
          ok: true,
          source: 'https://vegaplay.im',
          total: enrichedItems.length,
          letter,
          fetchedAt: new Date().toISOString(),
          items: enrichedItems,
        });
      } catch (err: any) {
        res.status(502).json({ ok: false, error: err?.message || 'Failed to export VegaPlay JSON' });
      }
    });

    app.get('/api/vegaplay/export.zip', async (req: Request, res: Response) => {
      try {
        const cat = await fetchVegaPlayCatalog(false);
        const proxyBase = deps.getProxyBaseUrl(req);
        const zip = new JSZip();

        const enrichedAll = cat.items.map((it) => ({
          ...it,
          directStreamUrl: it.url,
          streamProxyUrl: `${proxyBase}/api/vegaplay/hls?url=${encodeURIComponent(it.url)}&path=${encodeURIComponent(it.path)}`,
          apiExtractUrl: `${proxyBase}/api/vegaplay/extract?path=${encodeURIComponent(it.path)}`,
        }));

        // 1. Root Complete API JSON
        zip.file(
          'api/vegaplay-catalog-all.json',
          JSON.stringify(
            {
              ok: true,
              source: 'https://vegaplay.im',
              mirrorName: 'VegaPlay Mirror API',
              totalItems: enrichedAll.length,
              generatedAt: new Date().toISOString(),
              items: enrichedAll,
            },
            null,
            2
          )
        );

        // 2. Root Complete M3U Playlist
        const m3uLines = ['#EXTM3U x-tvg-url=""'];
        for (const item of enrichedAll) {
          const titleClean = item.title.replace(/[\r\n]/g, ' ');
          const logo = item.poster ? ` tvg-logo="${item.poster}"` : '';
          const group = ` group-title="VegaPlay Backup (${item.type.toUpperCase()})"`;
          m3uLines.push(`#EXTINF:-1${logo}${group},${titleClean} (${item.year || '2026'}) [${item.quality}]`);
          m3uLines.push(item.streamProxyUrl);
        }
        zip.file('api/vegaplay-playlist-all.m3u', m3uLines.join('\n'));

        // 3. Mirror Status & Config JSON
        zip.file(
          'api/status.json',
          JSON.stringify(
            {
              ok: true,
              mirrorName: 'VegaPlay (vegaplay.im)',
              mirrorBaseUrl: VEGAPLAY_BASE,
              totalItems: cat.items.length,
              bridgeConfig: fallbackBridgeConfig,
              exportedAt: new Date().toISOString(),
            },
            null,
            2
          )
        );

        // 4. Letter-by-letter JSON and M3U files in api/letters/ folder
        const alphabet = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '#'];
        for (const letter of alphabet) {
          const letterItems = enrichedAll.filter((i) => i.letter === letter);
          zip.file(
            `api/letters/letter-${letter}.json`,
            JSON.stringify(
              {
                ok: true,
                letter,
                total: letterItems.length,
                items: letterItems,
              },
              null,
              2
            )
          );

          const letterM3u = ['#EXTM3U x-tvg-url=""'];
          for (const item of letterItems) {
            const titleClean = item.title.replace(/[\r\n]/g, ' ');
            const logo = item.poster ? ` tvg-logo="${item.poster}"` : '';
            const group = ` group-title="VegaPlay Backup (${item.type.toUpperCase()})"`;
            letterM3u.push(`#EXTINF:-1${logo}${group},${titleClean} (${item.year || '2026'}) [${item.quality}]`);
            letterM3u.push(item.streamProxyUrl);
          }
          zip.file(`api/letters/letter-${letter}.m3u`, letterM3u.join('\n'));
        }

        // 5. Integration guide
        zip.file(
          'api/README-API-INTEGRATION.txt',
          `=====================================================
VEGAPLAY BACKUP MIRROR API INTEGRATION BUNDLE
=====================================================
Source: https://vegaplay.im
Generated At: ${new Date().toISOString()}

FILES IN THIS API FOLDER:
1. api/vegaplay-catalog-all.json
   - Full catalog with directStreamUrl, streamProxyUrl, and apiExtractUrl.
2. api/vegaplay-playlist-all.m3u
   - Complete playable M3U playlist for VLC / IPTV / Web Video Players.
3. api/status.json
   - Live failover and mirror health status.
4. api/letters/
   - Individual letter JSON and M3U files (A through Z and #).

LIVE API ENDPOINTS FOR YOUR WEBSITE:
- GET /api/vegaplay/catalog?letter=ALL
- GET /api/vegaplay/export.json?letter=ALL
- GET /api/vegaplay/playlist.m3u?letter=ALL
- GET /api/vegaplay/hls?url=<upstream_url>
- GET /api/vegaplay/extract?path=<watch_path>
- POST /api/vegaplay/failover (Toggle automatic backup bridge)
=====================================================
`
        );

        const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="vegaplay-complete-A-to-Z-API-folder.zip"');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(buffer);
      } catch (err: any) {
        res.status(500).json({ ok: false, error: err?.message || 'Failed to build VegaPlay API ZIP' });
      }
    });
  }

  return {
    loadConfig,
    fetchVegaPlayCatalog,
    extractVegaPlayItem,
    triggerFailover,
    getConfig: () => fallbackBridgeConfig,
    registerRoutes,
  };
}
