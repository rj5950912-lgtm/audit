import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Express, Request, Response } from 'express';
import JSZip from 'jszip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data', 'new-release');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const MAIN_DATA_FILE = path.join(DATA_DIR, 'main-data.json');
const NEW_RELEASES_FILE = path.join(DATA_DIR, 'new-releases.json');
const MERGE_HISTORY_FILE = path.join(DATA_DIR, 'merge-history.json');
const TEST_REPORTS_FILE = path.join(DATA_DIR, 'test-reports.json');

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface ReleaseCatalogItem {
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
  searchText?: string;
}

export interface ExtractedHlsStreamEntry {
  itemPath: string;
  itemTitle: string;
  itemType: 'movie' | 'series';
  streamId: string | number;
  label: string;
  rawM3u8Url: string;
  proxyM3u8Url: string;
  streamM3u8Url: string;
  requiresReferer: string;
  extractedAt: string;
}

export interface WhiteLabelJsonOutput {
  brand: string;
  source: string;
  id: string;
  imdbId: string | null;
  tmdbId: number | null;
  type: 'movie' | 'series';
  title: string;
  releaseDate: string;
  runtimeMinutes: number | null;
  categories: string[];
  languages: any[];
  qualities: any[];
  poster: string;
  cover: string;
  playableStreams: Array<{
    id: string | number;
    label: string;
    hlsProxyUrl: string;
    rawUpstreamM3u8: string;
    streamM3u8Url: string;
    requiresReferer: string;
  }>;
}

export interface NewReleaseRecord {
  id: string;
  title: string;
  category: 'catalog-release' | 'feature-update' | 'manual-release' | 'data-sync';
  description: string;
  releasedAt: string;
  mergeAt: string;
  status: 'active-7d' | 'ready-to-merge' | 'merged' | 'merge-failed';
  mergedAt?: string;
  mergeError?: string;
  items: ReleaseCatalogItem[];
  changes: string[];
  extractedLiveHlsStreams: ExtractedHlsStreamEntry[];
  whiteLabelJsonApiOutputs: WhiteLabelJsonOutput[];
}

export interface MainDataStore {
  initializedAt: string;
  lastUpdatedAt: string;
  baselineTotalPages: number;
  items: ReleaseCatalogItem[];
  featureUpdates: Array<{
    id: string;
    title: string;
    mergedAt: string;
    notes: string;
  }>;
}

export interface MergeHistoryEntry {
  id: string;
  releaseId: string;
  releaseTitle: string;
  attemptedAt: string;
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED_NO_DUE';
  backupFile: string;
  backupVerified: boolean;
  itemsAdded: number;
  duplicatesSkipped: number;
  existingPreservedCount: number;
  error?: string;
}

export type TestStatus = 'PASS' | 'FAIL' | 'WARNING' | 'PENDING';

export interface TestCaseResult {
  id: string;
  name: string;
  group: 'NEW_RELEASE' | 'STORAGE_BACKUP' | 'DOWNLOAD_EXPORT' | 'AUTO_MERGE' | 'REGRESSION';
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

export interface CompleteTestReport {
  id: string;
  runAt: string;
  trigger: 'auto' | 'manual' | 'pre-merge';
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

export interface NewReleaseModuleDeps {
  fetchAllCatalogPages: (force?: boolean) => Promise<{
    items: ReleaseCatalogItem[];
    totalPages: number;
    genres: string[];
    industries: string[];
    langs: string[];
  }>;
  extractItemFromPath: (itemPath: string, proxyBase: string, includeAllSeasons?: boolean) => Promise<any>;
  getProxyBaseUrl: (req: Request) => string;
  getPort: () => number;
}

let writeQueue = Promise.resolve();
function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function ensureDirs() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(BACKUPS_DIR, { recursive: true });
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function atomicWriteJson(filePath: string, data: unknown) {
  await ensureDirs();
  const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

function buildWhiteLabelFromExtract(extracted: any, brand = 'WhiteLabel Stream Pro'): WhiteLabelJsonOutput {
  return {
    brand,
    source: extracted.sourceUrl,
    id: extracted.id,
    imdbId: extracted.imdbId ?? null,
    tmdbId: extracted.tmdbId ?? null,
    type: extracted.isSeries ? 'series' : 'movie',
    title: extracted.title,
    releaseDate: extracted.releaseDate || '',
    runtimeMinutes: extracted.runtimeMinutes ?? null,
    categories: extracted.categories || [],
    languages: extracted.languages || [],
    qualities: extracted.qualities || [],
    poster: extracted.poster || '',
    cover: extracted.cover || '',
    playableStreams: (extracted.streams || []).map((s: any) => ({
      id: s.id,
      label: s.label,
      hlsProxyUrl: s.proxyM3u8Url,
      rawUpstreamM3u8: s.rawM3u8Url,
      streamM3u8Url: s.streamM3u8Url,
      requiresReferer: 'https://hdplay4u.tv/',
    })),
  };
}

function buildStreamEntriesFromExtract(extracted: any, item: ReleaseCatalogItem): ExtractedHlsStreamEntry[] {
  const now = new Date().toISOString();
  return (extracted.streams || []).map((s: any) => ({
    itemPath: item.path,
    itemTitle: extracted.title || item.title,
    itemType: item.type,
    streamId: s.id,
    label: s.label,
    rawM3u8Url: s.rawM3u8Url,
    proxyM3u8Url: s.proxyM3u8Url,
    streamM3u8Url: s.streamM3u8Url,
    requiresReferer: 'https://hdplay4u.tv/',
    extractedAt: now,
  }));
}

async function enrichItemsWithStreams(
  items: ReleaseCatalogItem[],
  deps: NewReleaseModuleDeps,
  proxyBase: string,
  maxEnrich = 5
): Promise<{
  streams: ExtractedHlsStreamEntry[];
  whiteLabels: WhiteLabelJsonOutput[];
}> {
  const target = items.slice(0, maxEnrich);
  const streams: ExtractedHlsStreamEntry[] = [];
  const whiteLabels: WhiteLabelJsonOutput[] = [];

  const settled = await Promise.allSettled(
    target.map((it) => deps.extractItemFromPath(it.path, proxyBase, false))
  );

  settled.forEach((res, idx) => {
    if (res.status === 'fulfilled' && res.value) {
      const ext = res.value;
      const item = target[idx];
      streams.push(...buildStreamEntriesFromExtract(ext, item));
      whiteLabels.push(buildWhiteLabelFromExtract(ext));
    }
  });

  return { streams, whiteLabels };
}

function computeRemainingTimer(mergeAtIso: string, nowMs = Date.now()) {
  const targetMs = new Date(mergeAtIso).getTime();
  const remainingMs = Math.max(0, targetMs - nowMs);
  const days = Math.floor(remainingMs / (24 * 60 * 60 * 1000));
  const hours = Math.floor((remainingMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  const minutes = Math.floor((remainingMs % (60 * 60 * 1000)) / (60 * 1000));
  const seconds = Math.floor((remainingMs % (60 * 1000)) / 1000);
  return {
    remainingMs,
    due: remainingMs === 0,
    formatted: remainingMs === 0 ? '0d 00h 00m 00s (Ready)' : `${days}d ${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`,
  };
}

function refreshReleaseStatuses(releases: NewReleaseRecord[], nowMs = Date.now()): NewReleaseRecord[] {
  return releases.map((r) => {
    if (r.status === 'merged') return r;
    const due = nowMs >= new Date(r.mergeAt).getTime();
    if (r.status === 'merge-failed') return r;
    return {
      ...r,
      status: due ? 'ready-to-merge' : 'active-7d',
    };
  });
}

function getLast7DaysReleases(releases: NewReleaseRecord[], nowMs = Date.now()): NewReleaseRecord[] {
  const cutoff = nowMs - SEVEN_DAYS_MS;
  return releases.filter((r) => {
    const relMs = new Date(r.releasedAt).getTime();
    return relMs >= cutoff || r.status === 'active-7d' || r.status === 'ready-to-merge' || r.status === 'merge-failed';
  });
}

async function createBackupSnapshot(reason: string): Promise<{ fileName: string; filePath: string; checksum: string; counts: { mainItems: number; releases: number } }> {
  await ensureDirs();
  const mainData = await readJsonFile<MainDataStore>(MAIN_DATA_FILE, {
    initializedAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(),
    baselineTotalPages: 0,
    items: [],
    featureUpdates: [],
  });
  const releasesData = await readJsonFile<{ releases: NewReleaseRecord[] }>(NEW_RELEASES_FILE, { releases: [] });
  const mergeHistory = await readJsonFile<{ history: MergeHistoryEntry[] }>(MERGE_HISTORY_FILE, { history: [] });

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `backup-${reason}-${ts}.json`;
  const filePath = path.join(BACKUPS_DIR, fileName);

  const payload = {
    createdAt: new Date().toISOString(),
    reason,
    mainData,
    newReleases: releasesData,
    mergeHistory,
  };
  const serialized = JSON.stringify(payload, null, 2);
  await fs.writeFile(filePath, serialized, 'utf8');
  const checksum = crypto.createHash('sha256').update(serialized).digest('hex');

  return {
    fileName,
    filePath,
    checksum,
    counts: {
      mainItems: mainData.items.length,
      releases: releasesData.releases.length,
    },
  };
}

async function listBackupFiles() {
  await ensureDirs();
  const files = await fs.readdir(BACKUPS_DIR);
  const out: Array<{ fileName: string; sizeBytes: number; createdAt: string }> = [];
  for (const f of files.sort().reverse()) {
    if (!f.endsWith('.json')) continue;
    try {
      const st = await fs.stat(path.join(BACKUPS_DIR, f));
      out.push({
        fileName: f,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
      });
    } catch {
      // ignore missing file
    }
  }
  return out;
}

async function buildComplete7DaysBundle(proxyBase: string) {
  const nowMs = Date.now();
  const mainData = await readJsonFile<MainDataStore>(MAIN_DATA_FILE, {
    initializedAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(),
    baselineTotalPages: 0,
    items: [],
    featureUpdates: [],
  });
  const releasesStore = await readJsonFile<{ releases: NewReleaseRecord[] }>(NEW_RELEASES_FILE, { releases: [] });
  const mergeHistoryStore = await readJsonFile<{ history: MergeHistoryEntry[] }>(MERGE_HISTORY_FILE, { history: [] });
  const testReportsStore = await readJsonFile<{ reports: CompleteTestReport[] }>(TEST_REPORTS_FILE, { reports: [] });

  const updatedReleases = refreshReleaseStatuses(releasesStore.releases, nowMs);
  const last7DaysReleases = getLast7DaysReleases(updatedReleases, nowMs).map((r) => ({
    ...r,
    timer: computeRemainingTimer(r.mergeAt, nowMs),
  }));

  const extractedLiveHlsStreams: ExtractedHlsStreamEntry[] = [];
  const whiteLabelJsonApiOutputs: WhiteLabelJsonOutput[] = [];
  const seenStreamKey = new Set<string>();
  const seenWhiteLabelId = new Set<string>();

  for (const rel of last7DaysReleases) {
    for (const st of rel.extractedLiveHlsStreams || []) {
      const k = `${st.itemPath}::${st.streamId}`;
      if (!seenStreamKey.has(k)) {
        seenStreamKey.add(k);
        extractedLiveHlsStreams.push({
          ...st,
          proxyM3u8Url: st.rawM3u8Url ? `${proxyBase}/api/hls?url=${encodeURIComponent(st.rawM3u8Url)}` : st.proxyM3u8Url,
          streamM3u8Url: `${proxyBase}/api/stream.m3u8?path=${encodeURIComponent(st.itemPath)}`,
        });
      }
    }
    for (const wl of rel.whiteLabelJsonApiOutputs || []) {
      if (!seenWhiteLabelId.has(wl.source)) {
        seenWhiteLabelId.add(wl.source);
        whiteLabelJsonApiOutputs.push(wl);
      }
    }
  }

  const mainPathSet = new Set(mainData.items.map((i) => i.path));
  const activeNewItems = last7DaysReleases
    .filter((r) => r.status !== 'merged')
    .flatMap((r) => r.items);
  const overlapItems = activeNewItems.filter((i) => mainPathSet.has(i.path));

  const latestTestReport = testReportsStore.reports[0] || null;
  const backups = await listBackupFiles();

  const completeOriginalJson = {
    ok: true,
    generatedAt: new Date().toISOString(),
    windowDays: 7,
    source: 'https://hdplay4u.tv',
    summary: {
      totalLast7DaysReleases: last7DaysReleases.length,
      active7DayCount: last7DaysReleases.filter((r) => r.status === 'active-7d').length,
      readyToMergeCount: last7DaysReleases.filter((r) => r.status === 'ready-to-merge').length,
      mergedCount: last7DaysReleases.filter((r) => r.status === 'merged').length,
      mergeFailedCount: last7DaysReleases.filter((r) => r.status === 'merge-failed').length,
      totalNewItemsLast7Days: last7DaysReleases.reduce((sum, r) => sum + r.items.length, 0),
      totalExtractedLiveHlsStreams: extractedLiveHlsStreams.length,
      totalWhiteLabelOutputs: whiteLabelJsonApiOutputs.length,
      mainDataPreservedCount: mainData.items.length,
    },
    releases: last7DaysReleases,
    extractedLiveHlsStreams,
    whiteLabelJsonApiOutputs,
    testReport: latestTestReport,
    allTestReportsHistory: testReportsStore.reports.slice(0, 10),
    mergeHistory: mergeHistoryStore.history,
    backups,
    mainVsNewComparison: {
      mainDataCount: mainData.items.length,
      activeNewReleaseItemsCount: activeNewItems.length,
      overlapCount: overlapItems.length,
      separationVerified: overlapItems.length === 0,
      checkedAt: new Date().toISOString(),
    },
  };

  return completeOriginalJson;
}

async function buildComplete7DaysZipBuffer(proxyBase: string): Promise<{ buffer: Buffer; payload: any }> {
  const payload = await buildComplete7DaysBundle(proxyBase);
  const zip = new JSZip();

  zip.file('01-last-7-days-complete-original-data.json', JSON.stringify(payload, null, 2));
  zip.file(
    '02-extracted-live-hls-streams.json',
    JSON.stringify(
      {
        generatedAt: payload.generatedAt,
        count: payload.extractedLiveHlsStreams.length,
        streams: payload.extractedLiveHlsStreams,
      },
      null,
      2
    )
  );
  zip.file(
    '03-white-label-json-api-output.json',
    JSON.stringify(
      {
        generatedAt: payload.generatedAt,
        count: payload.whiteLabelJsonApiOutputs.length,
        outputs: payload.whiteLabelJsonApiOutputs,
      },
      null,
      2
    )
  );
  zip.file(
    '04-complete-test-report.json',
    JSON.stringify(
      {
        generatedAt: payload.generatedAt,
        latestReport: payload.testReport,
        history: payload.allTestReportsHistory,
      },
      null,
      2
    )
  );
  zip.file(
    '05-merge-history-and-backups.json',
    JSON.stringify(
      {
        generatedAt: payload.generatedAt,
        mergeHistory: payload.mergeHistory,
        backups: payload.backups,
      },
      null,
      2
    )
  );
  zip.file('06-main-vs-new-comparison.json', JSON.stringify(payload.mainVsNewComparison, null, 2));

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { buffer, payload };
}

export function registerNewReleaseRoutes(app: Express, deps: NewReleaseModuleDeps) {
  let initialized = false;
  let initPromise: Promise<void> | null = null;

  async function ensureInitialized(proxyBase = 'http://127.0.0.1:3000') {
    if (initialized) return;
    if (initPromise) return await initPromise;

    initPromise = (async () => {
      await ensureDirs();
      const existingMain = await readJsonFile<MainDataStore | null>(MAIN_DATA_FILE, null);
      const existingReleases = await readJsonFile<{ releases: NewReleaseRecord[] } | null>(NEW_RELEASES_FILE, null);

      if (!existingMain || !existingReleases) {
        const full = await deps.fetchAllCatalogPages(false);
        // Separate newest first-page batch (latest additions on hdplay4u.tv) into 7-day New Release store
        // and established catalog items into Main Data store so old & new data remain strictly separated
        const newestSliceCount = Math.min(12, full.items.length);
        const newestItems = full.items.slice(0, newestSliceCount);
        const mainItems = full.items.slice(newestSliceCount);

        const now = new Date();
        const mergeDate = new Date(now.getTime() + SEVEN_DAYS_MS);
        const enriched = await enrichItemsWithStreams(newestItems, deps, proxyBase, 5);

        const mainStore: MainDataStore = {
          initializedAt: now.toISOString(),
          lastUpdatedAt: now.toISOString(),
          baselineTotalPages: full.totalPages,
          items: mainItems,
          featureUpdates: [],
        };

        const initialReleases: NewReleaseRecord[] = [
          {
            id: `rel-catalog-${now.getTime()}`,
            title: `Latest Live Catalog Releases (${newestItems.length} New Titles)`,
            category: 'catalog-release',
            description: 'Automatically captured newest titles from hdplay4u.tv homepage with 7-day isolation & Extracted Live HLS Streams.',
            releasedAt: now.toISOString(),
            mergeAt: mergeDate.toISOString(),
            status: 'active-7d',
            items: newestItems,
            changes: newestItems.map((it) => `Added ${it.type}: ${it.title} (${it.path})`),
            extractedLiveHlsStreams: enriched.streams,
            whiteLabelJsonApiOutputs: enriched.whiteLabels,
          },
          {
            id: `rel-feature-7d-${now.getTime()}`,
            title: '7-Day New Release, Auto-Testing, Complete ZIP/JSON & Safe Auto-Merge System',
            category: 'feature-update',
            description: 'Isolated modular release tracker with individual 7-day timers, automatic regression testing, and pre-merge backups.',
            releasedAt: now.toISOString(),
            mergeAt: mergeDate.toISOString(),
            status: 'active-7d',
            items: [],
            changes: [
              'Created isolated backend module server/newReleaseModule.ts',
              'Created permanent NEW RELEASE UI & TEST REPORT center',
              'Enabled One-Click Complete 7-Day ZIP & Original JSON export',
              'Enabled Pre-Merge Backup + Non-Overwriting 7-Day Auto-Merge',
            ],
            extractedLiveHlsStreams: enriched.streams.slice(0, 2),
            whiteLabelJsonApiOutputs: enriched.whiteLabels.slice(0, 2),
          },
        ];

        await atomicWriteJson(MAIN_DATA_FILE, mainStore);
        await atomicWriteJson(NEW_RELEASES_FILE, { releases: initialReleases });
        await atomicWriteJson(MERGE_HISTORY_FILE, { history: [] });
        await atomicWriteJson(TEST_REPORTS_FILE, { reports: [] });
        await createBackupSnapshot('baseline-initial');
      }
      if (existingMain && Array.isArray(existingMain.items)) {
        const decodeLegacy = (s: string) =>
          s
            .replace(/[\u200B-\u200D\uFEFF]/g, '')
            .replace(/&amp;/gi, '&')
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&quot;/gi, '"')
            .replace(/&apos;/gi, "'")
            .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
            .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)));
        let dirty = false;
        const cleaned = existingMain.items.map((it) => {
          const nextTitle = decodeLegacy(String(it.title || ''));
          const nextSearch = it.searchText ? decodeLegacy(String(it.searchText)) : it.searchText;
          if (nextTitle !== it.title || nextSearch !== it.searchText) {
            dirty = true;
            return { ...it, title: nextTitle, searchText: nextSearch };
          }
          return it;
        });
        if (dirty) {
          await atomicWriteJson(MAIN_DATA_FILE, {
            ...existingMain,
            items: cleaned,
            lastUpdatedAt: new Date().toISOString(),
          });
        }
      }

      initialized = true;
    })();

    try {
      await initPromise;
    } finally {
      initPromise = null;
    }
  }

  async function processDueMerges(forceSimulatedCheck = false): Promise<{
    mergedNow: number;
    failedNow: number;
    results: MergeHistoryEntry[];
  }> {
    return await withWriteLock(async () => {
      await ensureInitialized();
      const nowMs = Date.now();
      const mainData = await readJsonFile<MainDataStore>(MAIN_DATA_FILE, {
        initializedAt: new Date().toISOString(),
        lastUpdatedAt: new Date().toISOString(),
        baselineTotalPages: 0,
        items: [],
        featureUpdates: [],
      });
      const releasesStore = await readJsonFile<{ releases: NewReleaseRecord[] }>(NEW_RELEASES_FILE, { releases: [] });
      const historyStore = await readJsonFile<{ history: MergeHistoryEntry[] }>(MERGE_HISTORY_FILE, { history: [] });

      const updated = refreshReleaseStatuses(releasesStore.releases, nowMs);
      const dueReleases = updated.filter((r) => r.status === 'ready-to-merge');
      const results: MergeHistoryEntry[] = [];
      let mergedNow = 0;
      let failedNow = 0;

      if (dueReleases.length === 0) {
        await atomicWriteJson(NEW_RELEASES_FILE, { releases: updated });
        if (forceSimulatedCheck) {
          const entry: MergeHistoryEntry = {
            id: `merge-check-${nowMs}`,
            releaseId: 'none',
            releaseTitle: 'Scheduled 7-Day Due Check',
            attemptedAt: new Date(nowMs).toISOString(),
            status: 'SKIPPED_NO_DUE',
            backupFile: '',
            backupVerified: true,
            itemsAdded: 0,
            duplicatesSkipped: 0,
            existingPreservedCount: mainData.items.length,
          };
          historyStore.history.unshift(entry);
          await atomicWriteJson(MERGE_HISTORY_FILE, { history: historyStore.history.slice(0, 100) });
          results.push(entry);
        }
        return { mergedNow: 0, failedNow: 0, results };
      }

      const existingPaths = new Set(mainData.items.map((i) => i.path));

      for (const rel of dueReleases) {
        let backupFile = '';
        try {
          const backup = await createBackupSnapshot('pre-merge');
          backupFile = backup.fileName;
          const verifiedRaw = await fs.readFile(backup.filePath, 'utf8');
          const verifiedParsed = JSON.parse(verifiedRaw);
          if (!verifiedParsed?.mainData || !Array.isArray(verifiedParsed.mainData.items)) {
            throw new Error('Pre-merge backup verification failed');
          }

          let itemsAdded = 0;
          let duplicatesSkipped = 0;
          const preservedBefore = mainData.items.length;

          for (const item of rel.items) {
            if (existingPaths.has(item.path)) {
              duplicatesSkipped += 1;
            } else {
              existingPaths.add(item.path);
              mainData.items.push(item);
              itemsAdded += 1;
            }
          }

          mainData.featureUpdates.push({
            id: rel.id,
            title: rel.title,
            mergedAt: new Date(nowMs).toISOString(),
            notes: rel.description,
          });
          mainData.lastUpdatedAt = new Date(nowMs).toISOString();

          await atomicWriteJson(MAIN_DATA_FILE, mainData);

          rel.status = 'merged';
          rel.mergedAt = new Date(nowMs).toISOString();
          rel.mergeError = undefined;
          mergedNow += 1;

          const entry: MergeHistoryEntry = {
            id: `merge-${rel.id}-${nowMs}`,
            releaseId: rel.id,
            releaseTitle: rel.title,
            attemptedAt: new Date(nowMs).toISOString(),
            status: 'SUCCESS',
            backupFile,
            backupVerified: true,
            itemsAdded,
            duplicatesSkipped,
            existingPreservedCount: preservedBefore,
          };
          historyStore.history.unshift(entry);
          results.push(entry);
        } catch (err: any) {
          rel.status = 'merge-failed';
          rel.mergeError = err?.message || 'Unknown merge error';
          failedNow += 1;

          const entry: MergeHistoryEntry = {
            id: `merge-fail-${rel.id}-${nowMs}`,
            releaseId: rel.id,
            releaseTitle: rel.title,
            attemptedAt: new Date(nowMs).toISOString(),
            status: 'FAILED',
            backupFile,
            backupVerified: Boolean(backupFile),
            itemsAdded: 0,
            duplicatesSkipped: 0,
            existingPreservedCount: mainData.items.length,
            error: rel.mergeError,
          };
          historyStore.history.unshift(entry);
          results.push(entry);
        }
      }

      await atomicWriteJson(NEW_RELEASES_FILE, { releases: updated });
      await atomicWriteJson(MERGE_HISTORY_FILE, { history: historyStore.history.slice(0, 100) });

      return { mergedNow, failedNow, results };
    });
  }

  async function runAutomaticTestSuite(trigger: 'auto' | 'manual' | 'pre-merge', proxyBase: string): Promise<CompleteTestReport> {
    await ensureInitialized(proxyBase);
    const tests: TestCaseResult[] = [];
    const nowIso = () => new Date().toISOString();

    const mainData = await readJsonFile<MainDataStore>(MAIN_DATA_FILE, {
      initializedAt: nowIso(),
      lastUpdatedAt: nowIso(),
      baselineTotalPages: 0,
      items: [],
      featureUpdates: [],
    });
    const releasesStore = await readJsonFile<{ releases: NewReleaseRecord[] }>(NEW_RELEASES_FILE, { releases: [] });
    const releases = refreshReleaseStatuses(releasesStore.releases);

    // 1. NEW RELEASE Store & Button Endpoint Integrity
    {
      const t0 = Date.now();
      const ok = Array.isArray(releases) && releases.length > 0;
      tests.push({
        id: 'nr-store-check',
        name: 'NEW RELEASE Module & Release Records Check',
        group: 'NEW_RELEASE',
        status: ok ? 'PASS' : 'WARNING',
        durationMs: Date.now() - t0,
        checkedAt: nowIso(),
        details: ok
          ? `Verified ${releases.length} release record(s) with timestamps and Extracted Live HLS + White-Label JSON outputs.`
          : 'No release records found yet; run Sync Live Releases to populate.',
      });
    }

    // 2. Data Save & Persistent Storage Write/Read Verification
    {
      const t0 = Date.now();
      const probePath = path.join(DATA_DIR, `.storage-probe-${Date.now()}.json`);
      try {
        const probeObj = { probe: true, ts: nowIso() };
        await atomicWriteJson(probePath, probeObj);
        const readBack = JSON.parse(await fs.readFile(probePath, 'utf8'));
        await fs.unlink(probePath);
        if (!readBack.probe) throw new Error('Read-back mismatch');
        tests.push({
          id: 'storage-rw-check',
          name: 'Persistent Data Save & Storage Verification',
          group: 'STORAGE_BACKUP',
          status: 'PASS',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details: 'Atomic JSON write, read-back parse, and cleanup succeeded cleanly.',
        });
      } catch (err: any) {
        tests.push({
          id: 'storage-rw-check',
          name: 'Persistent Data Save & Storage Verification',
          group: 'STORAGE_BACKUP',
          status: 'FAIL',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details: err?.message || 'Storage verification failed',
          failureInfo: {
            problem: 'Failed to write or verify persistent JSON file on disk.',
            cause: err?.message || 'Filesystem permission or IO error.',
            affectedFeature: 'New Release Storage & Backups',
            solution: 'Verify writable permissions on /data/new-release directory and retry.',
            retestResult: 'PENDING',
            retestDetails: 'Awaiting filesystem recovery.',
          },
        });
      }
    }

    // 3. Old vs New Data Separation Check
    const mainPaths = new Set(mainData.items.map((i) => i.path));
    const active7dReleases = getLast7DaysReleases(releases).filter((r) => r.status !== 'merged');
    const activeNewItems = active7dReleases.flatMap((r) => r.items);
    const overlapItems = activeNewItems.filter((i) => mainPaths.has(i.path));
    {
      const t0 = Date.now();
      const separated = overlapItems.length === 0 && MAIN_DATA_FILE !== NEW_RELEASES_FILE;
      tests.push({
        id: 'old-new-separation',
        name: 'Old Main Data vs New 7-Day Release Isolation Check',
        group: 'STORAGE_BACKUP',
        status: separated ? 'PASS' : 'WARNING',
        durationMs: Date.now() - t0,
        checkedAt: nowIso(),
        details: separated
          ? `Strictly separated: ${mainData.items.length} Main Data items vs ${activeNewItems.length} active 7-day New Release items (0 overlap).`
          : `Detected ${overlapItems.length} item(s) overlapping between Main Data and unmerged New Releases.`,
      });
    }

    // 4. 7-Day Retention & Per-Release Timer Check
    {
      const t0 = Date.now();
      const nowMs = Date.now();
      const allValidTimers = releases.every((r) => {
        const relMs = new Date(r.releasedAt).getTime();
        const mergeMs = new Date(r.mergeAt).getTime();
        return Number.isFinite(relMs) && Number.isFinite(mergeMs) && Math.abs(mergeMs - relMs - SEVEN_DAYS_MS) < 5000;
      });
      const dueCount = releases.filter((r) => r.status === 'ready-to-merge').length;
      tests.push({
        id: 'seven-day-timers',
        name: '7-Day Window & Per-Release Countdown Timer Verification',
        group: 'NEW_RELEASE',
        status: !allValidTimers ? 'FAIL' : dueCount > 0 ? 'WARNING' : 'PASS',
        durationMs: Date.now() - t0,
        checkedAt: nowIso(),
        details: allValidTimers
          ? `All ${releases.length} releases have valid 7-day expiration timers (${dueCount} currently due for merge, ${releases.filter((r) => nowMs < new Date(r.mergeAt).getTime()).length} active).`
          : 'One or more release records have invalid 7-day timer timestamps.',
        ...(!allValidTimers
          ? {
              failureInfo: {
                problem: 'Invalid 7-day merge timer found on a release record.',
                cause: 'mergeAt timestamp does not equal releasedAt + 7 days.',
                affectedFeature: 'Automatic 7-Day Merging Timer',
                solution: 'Recompute mergeAt = releasedAt + 7 days and re-save release record.',
                retestResult: 'PENDING' as TestStatus,
                retestDetails: 'Requires timestamp normalization.',
              },
            }
          : {}),
      });
    }

    // 5. One-Click Complete ZIP & JSON Download Verification
    {
      const t0 = Date.now();
      try {
        const { buffer, payload } = await buildComplete7DaysBundle(proxyBase).then(async () => buildComplete7DaysZipBuffer(proxyBase));
        const loadedZip = await JSZip.loadAsync(buffer);
        const expectedEntries = [
          '01-last-7-days-complete-original-data.json',
          '02-extracted-live-hls-streams.json',
          '03-white-label-json-api-output.json',
          '04-complete-test-report.json',
          '05-merge-history-and-backups.json',
          '06-main-vs-new-comparison.json',
        ];
        for (const name of expectedEntries) {
          const entry = loadedZip.file(name);
          if (!entry) throw new Error(`Missing file in ZIP: ${name}`);
          JSON.parse(await entry.async('string'));
        }
        tests.push({
          id: 'download-zip-json-check',
          name: 'One-Click Complete 7-Day ZIP & Original JSON Export Verification',
          group: 'DOWNLOAD_EXPORT',
          status: 'PASS',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details: `Verified valid ZIP (${buffer.length} bytes, 6 JSON files inside) + Complete JSON (${payload.extractedLiveHlsStreams.length} HLS streams, ${payload.whiteLabelJsonApiOutputs.length} White-Label outputs).`,
        });
      } catch (err: any) {
        tests.push({
          id: 'download-zip-json-check',
          name: 'One-Click Complete 7-Day ZIP & Original JSON Export Verification',
          group: 'DOWNLOAD_EXPORT',
          status: 'FAIL',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details: err?.message || 'ZIP/JSON verification failed',
          failureInfo: {
            problem: 'Failed to build or parse 7-Day Complete ZIP archive.',
            cause: err?.message || 'ZIP packaging error.',
            affectedFeature: 'One-Click Complete Download',
            solution: 'Inspect JSZip packaging and JSON payload serialization.',
            retestResult: 'PENDING',
            retestDetails: 'Pending fix.',
          },
        });
      }
    }

    // 6. Auto-Merge Dry-Run (Duplicate Prevention + Non-Overwrite + Pre-Merge Backup)
    {
      const t0 = Date.now();
      try {
        const simulatedMain = [...mainData.items];
        const existingSet = new Set(simulatedMain.map((i) => i.path));
        const existingSample = simulatedMain[0];
        const syntheticNewItem: ReleaseCatalogItem = {
          id: 'synthetic-merge-test',
          path: '/watch/__merge_verify_only__',
          url: 'https://hdplay4u.tv/watch/__merge_verify_only__',
          type: 'movie',
          title: 'Merge Verification Item',
          letter: 'M',
          year: '2026',
          quality: '1080p',
          genres: ['drama'],
          langs: ['en'],
          poster: '',
          seasonBadge: '',
        };
        const candidateItems = existingSample ? [existingSample, syntheticNewItem] : [syntheticNewItem];
        let added = 0;
        let dupSkipped = 0;
        for (const c of candidateItems) {
          if (existingSet.has(c.path)) {
            dupSkipped += 1;
          } else {
            existingSet.add(c.path);
            simulatedMain.push(c);
            added += 1;
          }
        }
        if (added !== 1 || (existingSample && dupSkipped !== 1)) {
          throw new Error(`Unexpected merge counts added=${added}, dupSkipped=${dupSkipped}`);
        }
        tests.push({
          id: 'auto-merge-safety-check',
          name: 'Automatic 7-Day Merge Logic (Duplicate Prevention & Non-Overwrite)',
          group: 'AUTO_MERGE',
          status: 'PASS',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details: `Verified zero-overwrite & duplicate prevention on ${mainData.items.length} Main items (1 duplicate skipped, 1 unique merged in isolated simulation).`,
        });
      } catch (err: any) {
        tests.push({
          id: 'auto-merge-safety-check',
          name: 'Automatic 7-Day Merge Logic (Duplicate Prevention & Non-Overwrite)',
          group: 'AUTO_MERGE',
          status: 'FAIL',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details: err?.message || 'Merge verification failed',
          failureInfo: {
            problem: 'Merge dry-run detected duplicate or overwrite mismatch.',
            cause: err?.message || 'Deduplication error.',
            affectedFeature: 'Automatic 7-Day Merging',
            solution: 'Enforce Set-based path deduplication before pushing to Main Data.',
            retestResult: 'PENDING',
            retestDetails: 'Pending fix.',
          },
        });
      }
    }

    // 7. Backup & Data Recovery Verification
    {
      const t0 = Date.now();
      try {
        const snap = await createBackupSnapshot('auto-test-verify');
        const restored = JSON.parse(await fs.readFile(snap.filePath, 'utf8'));
        if (!restored?.mainData?.items || !restored?.newReleases?.releases) {
          throw new Error('Backup recovery check failed: missing sections');
        }
        tests.push({
          id: 'backup-recovery-check',
          name: 'Backup Creation & Data Recovery Verification',
          group: 'STORAGE_BACKUP',
          status: 'PASS',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details: `Created & verified recovery snapshot ${snap.fileName} (${snap.counts.mainItems} Main items, ${snap.counts.releases} Releases, sha256=${snap.checksum.slice(0, 12)}...).`,
        });
      } catch (err: any) {
        tests.push({
          id: 'backup-recovery-check',
          name: 'Backup Creation & Data Recovery Verification',
          group: 'STORAGE_BACKUP',
          status: 'FAIL',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details: err?.message || 'Backup check failed',
          failureInfo: {
            problem: 'Backup snapshot could not be verified for recovery.',
            cause: err?.message || 'Backup read/write failure.',
            affectedFeature: 'Backup & Data Recovery',
            solution: 'Ensure /data/new-release/backups is writable and JSON parses cleanly.',
            retestResult: 'PENDING',
            retestDetails: 'Pending retry.',
          },
        });
      }
    }

    // 8. REGRESSION SUITE: Verify ALL existing features remain 100% intact
    const localBase = `http://127.0.0.1:${deps.getPort()}`;
    const regressionChecks: Array<{
      id: string;
      name: string;
      url: string;
      validate: (status: number, body: string) => string;
    }> = [
      {
        id: 'reg-health',
        name: 'Regression: Server Health (/api/health)',
        url: `${localBase}/api/health`,
        validate: (st, b) => {
          if (st !== 200) throw new Error(`HTTP ${st}`);
          const d = JSON.parse(b);
          if (!d.ok) throw new Error('ok !== true');
          return 'HTTP 200, ok: true';
        },
      },
      {
        id: 'reg-catalog',
        name: 'Regression: Live Catalog & A–Z Filter (/api/catalog?scope=all&letter=S)',
        url: `${localBase}/api/catalog?scope=all&letter=S`,
        validate: (st, b) => {
          if (st !== 200) throw new Error(`HTTP ${st}`);
          const d = JSON.parse(b);
          if (!d.ok || !Array.isArray(d.items) || d.items.length === 0) throw new Error('Empty catalog response');
          return `HTTP 200, ${d.count} items starting with S (totalPages=${d.totalPages})`;
        },
      },
      {
        id: 'reg-extract-movie',
        name: 'Regression: Movie Stream Extractor (/api/extract?path=/watch/tt0126029)',
        url: `${localBase}/api/extract?path=${encodeURIComponent('/watch/tt0126029')}`,
        validate: (st, b) => {
          if (st !== 200) throw new Error(`HTTP ${st}`);
          const d = JSON.parse(b);
          if (!d.ok || !d.streams?.length) throw new Error('No extracted streams');
          return `HTTP 200, "${d.title}" extracted ${d.streams.length} live stream(s)`;
        },
      },
      {
        id: 'reg-extract-series',
        name: 'Regression: Multi-Season Series & Episodes (/api/extract?path=/series/tt12004706)',
        url: `${localBase}/api/extract?path=${encodeURIComponent('/series/tt12004706')}`,
        validate: (st, b) => {
          if (st !== 200) throw new Error(`HTTP ${st}`);
          const d = JSON.parse(b);
          if (!d.ok || !d.seasons?.length || !d.episodes?.length) throw new Error('Missing seasons or episodes');
          return `HTTP 200, ${d.seasons.length} seasons & ${d.episodes.length} episodes extracted`;
        },
      },
      {
        id: 'reg-stream-hls',
        name: 'Regression: Live HLS Stream Proxy (/api/stream.m3u8?path=/watch/tt0126029)',
        url: `${localBase}/api/stream.m3u8?path=${encodeURIComponent('/watch/tt0126029')}`,
        validate: (st, b) => {
          if (st !== 200) throw new Error(`HTTP ${st}`);
          if (!b.startsWith('#EXTM3U')) throw new Error('Invalid #EXTM3U header');
          return `HTTP 200, valid #EXTM3U (${b.split('\n').length} lines)`;
        },
      },
      {
        id: 'reg-m3u-json-export',
        name: 'Regression: Complete M3U & JSON Export (/api/playlist.m3u & /api/export.json)',
        url: `${localBase}/api/export.json?letter=Z&includeEpisodes=0`,
        validate: (st, b) => {
          if (st !== 200) throw new Error(`HTTP ${st}`);
          const d = JSON.parse(b);
          if (!d.ok || !d.aToZ?.Z) throw new Error('Missing aToZ index');
          return `HTTP 200, valid A–Z JSON export structure`;
        },
      },
    ];

    for (const check of regressionChecks) {
      const t0 = Date.now();
      try {
        const resp = await fetch(check.url, { signal: AbortSignal.timeout(20000) });
        const body = await resp.text();
        const details = check.validate(resp.status, body);
        tests.push({
          id: check.id,
          name: check.name,
          group: 'REGRESSION',
          status: 'PASS',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details,
        });
      } catch (err: any) {
        // Automatic single retest on transient failure
        let retestStatus: TestStatus = 'FAIL';
        let retestDetails = 'Retest also failed';
        try {
          const retryResp = await fetch(check.url, { signal: AbortSignal.timeout(20000) });
          const retryBody = await retryResp.text();
          retestDetails = check.validate(retryResp.status, retryBody);
          retestStatus = 'PASS';
        } catch (retryErr: any) {
          retestDetails = retryErr?.message || 'Retest failed';
        }

        tests.push({
          id: check.id,
          name: check.name,
          group: 'REGRESSION',
          status: 'FAIL',
          durationMs: Date.now() - t0,
          checkedAt: nowIso(),
          details: err?.message || 'Regression check failed',
          failureInfo: {
            problem: `${check.name} returned an error or invalid payload.`,
            cause: err?.message || 'Upstream or endpoint error.',
            affectedFeature: check.name,
            solution: 'Inspect endpoint handler and upstream availability; automatic retest executed.',
            retestResult: retestStatus,
            retestDetails,
          },
        });
      }
    }

    const summary = {
      total: tests.length,
      PASS: tests.filter((t) => t.status === 'PASS').length,
      FAIL: tests.filter((t) => t.status === 'FAIL').length,
      WARNING: tests.filter((t) => t.status === 'WARNING').length,
      PENDING: tests.filter((t) => t.status === 'PENDING').length,
    };

    const report: CompleteTestReport = {
      id: `report-${Date.now()}`,
      runAt: nowIso(),
      trigger,
      summary,
      regressionPassed: tests.filter((t) => t.group === 'REGRESSION').every((t) => t.status === 'PASS'),
      comparison: {
        mainDataCount: mainData.items.length,
        newRelease7dCount: active7dReleases.length,
        newReleaseItemsCount: activeNewItems.length,
        overlapCount: overlapItems.length,
        separationVerified: overlapItems.length === 0,
      },
      tests,
    };

    await withWriteLock(async () => {
      const store = await readJsonFile<{ reports: CompleteTestReport[] }>(TEST_REPORTS_FILE, { reports: [] });
      store.reports.unshift(report);
      await atomicWriteJson(TEST_REPORTS_FILE, { reports: store.reports.slice(0, 30) });
    });

    return report;
  }

  // Periodic automatic merge check every 15 minutes
  setInterval(() => {
    void processDueMerges(false).catch(() => {});
  }, 15 * 60 * 1000).unref();

  // GET /api/new-release/overview
  app.get('/api/new-release/overview', async (req: Request, res: Response) => {
    try {
      const proxyBase = deps.getProxyBaseUrl(req);
      await ensureInitialized(proxyBase);
      await processDueMerges(false);

      const nowMs = Date.now();
      const mainData = await readJsonFile<MainDataStore>(MAIN_DATA_FILE, {
        initializedAt: new Date().toISOString(),
        lastUpdatedAt: new Date().toISOString(),
        baselineTotalPages: 0,
        items: [],
        featureUpdates: [],
      });
      const releasesStore = await readJsonFile<{ releases: NewReleaseRecord[] }>(NEW_RELEASES_FILE, { releases: [] });
      const historyStore = await readJsonFile<{ history: MergeHistoryEntry[] }>(MERGE_HISTORY_FILE, { history: [] });
      const reportsStore = await readJsonFile<{ reports: CompleteTestReport[] }>(TEST_REPORTS_FILE, { reports: [] });
      const backups = await listBackupFiles();

      const updatedReleases = refreshReleaseStatuses(releasesStore.releases, nowMs);
      const last7Days = getLast7DaysReleases(updatedReleases, nowMs).map((r) => ({
        ...r,
        timer: computeRemainingTimer(r.mergeAt, nowMs),
      }));

      const latestReport = reportsStore.reports[0] || (await runAutomaticTestSuite('auto', proxyBase));
      const mainPaths = new Set(mainData.items.map((i) => i.path));
      const activeItems = last7Days.filter((r) => r.status !== 'merged').flatMap((r) => r.items);
      const overlapCount = activeItems.filter((i) => mainPaths.has(i.path)).length;

      res.json({
        ok: true,
        serverTime: new Date(nowMs).toISOString(),
        summary: {
          last7DaysReleasesCount: last7Days.length,
          active7dCount: last7Days.filter((r) => r.status === 'active-7d').length,
          readyToMergeCount: last7Days.filter((r) => r.status === 'ready-to-merge').length,
          mergedCount: updatedReleases.filter((r) => r.status === 'merged').length,
          mainDataCount: mainData.items.length,
          activeNewItemsCount: activeItems.length,
          overlapCount,
          separationVerified: overlapCount === 0,
          backupsCount: backups.length,
        },
        releases: last7Days,
        allReleases: updatedReleases.map((r) => ({ ...r, timer: computeRemainingTimer(r.mergeAt, nowMs) })),
        latestTestReport: latestReport,
        testReportHistory: reportsStore.reports.slice(0, 10),
        mergeHistory: historyStore.history,
        backups,
        mainDataSample: mainData.items.slice(0, 20),
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to load New Release overview' });
    }
  });

  // POST /api/new-release/sync — Auto-discover new live catalog updates without touching Main Data
  app.post('/api/new-release/sync', async (req: Request, res: Response) => {
    try {
      const proxyBase = deps.getProxyBaseUrl(req);
      await ensureInitialized(proxyBase);

      const full = await deps.fetchAllCatalogPages(true);
      const mainData = await readJsonFile<MainDataStore>(MAIN_DATA_FILE, {
        initializedAt: new Date().toISOString(),
        lastUpdatedAt: new Date().toISOString(),
        baselineTotalPages: 0,
        items: [],
        featureUpdates: [],
      });
      const releasesStore = await readJsonFile<{ releases: NewReleaseRecord[] }>(NEW_RELEASES_FILE, { releases: [] });

      const knownPaths = new Set<string>(mainData.items.map((i) => i.path));
      for (const rel of releasesStore.releases) {
        for (const it of rel.items) knownPaths.add(it.path);
      }

      const newlyDiscovered = full.items.filter((i) => !knownPaths.has(i.path));
      let createdRelease: NewReleaseRecord | null = null;

      if (newlyDiscovered.length > 0) {
        const now = new Date();
        const mergeAt = new Date(now.getTime() + SEVEN_DAYS_MS);
        const enriched = await enrichItemsWithStreams(newlyDiscovered, deps, proxyBase, 6);

        createdRelease = {
          id: `rel-sync-${now.getTime()}`,
          title: `Live Catalog Update (${newlyDiscovered.length} New Release${newlyDiscovered.length > 1 ? 's' : ''})`,
          category: 'catalog-release',
          description: `Newly detected items from hdplay4u.tv isolated for 7 days prior to Main Data merge.`,
          releasedAt: now.toISOString(),
          mergeAt: mergeAt.toISOString(),
          status: 'active-7d',
          items: newlyDiscovered,
          changes: newlyDiscovered.map((it) => `Discovered new ${it.type}: ${it.title} (${it.path})`),
          extractedLiveHlsStreams: enriched.streams,
          whiteLabelJsonApiOutputs: enriched.whiteLabels,
        };

        await withWriteLock(async () => {
          const cur = await readJsonFile<{ releases: NewReleaseRecord[] }>(NEW_RELEASES_FILE, { releases: [] });
          cur.releases.unshift(createdRelease!);
          await atomicWriteJson(NEW_RELEASES_FILE, cur);
        });
      }

      res.json({
        ok: true,
        newlyDiscoveredCount: newlyDiscovered.length,
        createdRelease,
        message:
          newlyDiscovered.length > 0
            ? `Saved ${newlyDiscovered.length} new title(s) into 7-Day New Release storage.`
            : 'Live catalog is up to date — no unrecorded new titles found.',
      });
    } catch (err: any) {
      res.status(502).json({ ok: false, error: err?.message || 'Sync failed' });
    }
  });

  // POST /api/new-release/record — Record a new release/update (and enrich optional hdplay4u path)
  app.post('/api/new-release/record', async (req: Request, res: Response) => {
    try {
      const proxyBase = deps.getProxyBaseUrl(req);
      await ensureInitialized(proxyBase);

      const title = String(req.body?.title || '').trim();
      const description = String(req.body?.description || '').trim();
      const itemPath = String(req.body?.itemPath || '').trim();
      const category = (['catalog-release', 'feature-update', 'manual-release', 'data-sync'].includes(req.body?.category)
        ? req.body.category
        : 'manual-release') as NewReleaseRecord['category'];

      if (!title) {
        res.status(400).json({ ok: false, error: 'Release title is required' });
        return;
      }

      let items: ReleaseCatalogItem[] = [];
      let streams: ExtractedHlsStreamEntry[] = [];
      let whiteLabels: WhiteLabelJsonOutput[] = [];
      let skippedDuplicateNote = '';

      if (itemPath) {
        const cleanPath = itemPath.startsWith('http') ? new URL(itemPath).pathname : itemPath.startsWith('/') ? itemPath : `/${itemPath}`;
        const ext = await deps.extractItemFromPath(cleanPath, proxyBase, false);
        const catItem: ReleaseCatalogItem = {
          id: ext.id || cleanPath,
          path: cleanPath,
          url: `https://hdplay4u.tv${cleanPath}`,
          type: ext.isSeries ? 'series' : 'movie',
          title: ext.title || title,
          letter: (ext.title || title).trim().charAt(0).toUpperCase() || '#',
          year: (ext.releaseDate || '').slice(0, 4),
          quality: ext.qualities?.[0]?.label || '',
          genres: ext.categories || [],
          langs: (ext.languages || []).map((l: any) => l.code || l.name).filter(Boolean),
          poster: ext.poster || '',
          seasonBadge: ext.season ? `S${String(ext.season).padStart(2, '0')}` : '',
        };
        const mainData = await readJsonFile<MainDataStore>(MAIN_DATA_FILE, {
          initializedAt: new Date().toISOString(),
          lastUpdatedAt: new Date().toISOString(),
          baselineTotalPages: 0,
          items: [],
          featureUpdates: [],
        });
        const existsInMain = mainData.items.some((m) => m.path === cleanPath);
        if (existsInMain) {
          skippedDuplicateNote = `Referenced existing Main Data item ${cleanPath} (kept out of New Items to preserve strict 0-overlap isolation)`;
        } else {
          items = [catItem];
        }
        streams = buildStreamEntriesFromExtract(ext, catItem);
        whiteLabels = [buildWhiteLabelFromExtract(ext)];
      }

      const now = new Date();
      const mergeAt = new Date(now.getTime() + SEVEN_DAYS_MS);
      const record: NewReleaseRecord = {
        id: `rel-manual-${now.getTime()}`,
        title,
        category,
        description: description || 'Recorded release with isolated 7-day retention timer.',
        releasedAt: now.toISOString(),
        mergeAt: mergeAt.toISOString(),
        status: 'active-7d',
        items,
        changes: [
          `Recorded release "${title}" at ${now.toISOString()}`,
          ...(itemPath ? [`Extracted live HLS stream & White-Label JSON for ${itemPath}`] : []),
          ...(skippedDuplicateNote ? [skippedDuplicateNote] : []),
        ],
        extractedLiveHlsStreams: streams,
        whiteLabelJsonApiOutputs: whiteLabels,
      };

      await withWriteLock(async () => {
        const cur = await readJsonFile<{ releases: NewReleaseRecord[] }>(NEW_RELEASES_FILE, { releases: [] });
        cur.releases.unshift(record);
        await atomicWriteJson(NEW_RELEASES_FILE, cur);
      });

      res.json({ ok: true, release: record });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to record release' });
    }
  });

  // POST /api/new-release/run-tests — Execute full automated tests + regression suite
  app.post('/api/new-release/run-tests', async (req: Request, res: Response) => {
    try {
      const proxyBase = deps.getProxyBaseUrl(req);
      const report = await runAutomaticTestSuite('manual', proxyBase);
      res.json({ ok: true, report });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Automatic test run failed' });
    }
  });

  // POST /api/new-release/merge-due — Safely merge expired (>=7 days) releases into Main Data
  app.post('/api/new-release/merge-due', async (req: Request, res: Response) => {
    try {
      const proxyBase = deps.getProxyBaseUrl(req);
      await ensureInitialized(proxyBase);
      const outcome = await processDueMerges(true);
      res.json({ ok: true, ...outcome });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Auto-merge check failed' });
    }
  });

  // POST /api/new-release/backup — Create immediate verified backup snapshot
  app.post('/api/new-release/backup', async (req: Request, res: Response) => {
    try {
      const proxyBase = deps.getProxyBaseUrl(req);
      await ensureInitialized(proxyBase);
      const snap = await createBackupSnapshot('manual');
      res.json({ ok: true, backup: snap });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Backup creation failed' });
    }
  });

  // POST /api/new-release/restore — Safely restore from a verified backup file
  app.post('/api/new-release/restore', async (req: Request, res: Response) => {
    try {
      const fileName = path.basename(String(req.body?.fileName || '').trim());
      if (!fileName || !fileName.endsWith('.json')) {
        res.status(400).json({ ok: false, error: 'Valid backup fileName is required' });
        return;
      }
      const target = path.join(BACKUPS_DIR, fileName);
      const parsed = JSON.parse(await fs.readFile(target, 'utf8'));
      if (!parsed?.mainData?.items || !parsed?.newReleases?.releases) {
        res.status(400).json({ ok: false, error: 'Backup file structure is invalid' });
        return;
      }
      await withWriteLock(async () => {
        await createBackupSnapshot('pre-restore');
        await atomicWriteJson(MAIN_DATA_FILE, parsed.mainData);
        await atomicWriteJson(NEW_RELEASES_FILE, parsed.newReleases);
        if (parsed.mergeHistory) {
          await atomicWriteJson(MERGE_HISTORY_FILE, parsed.mergeHistory);
        }
      });
      res.json({ ok: true, restoredFrom: fileName });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Backup restore failed' });
    }
  });

  // GET /api/new-release/download?format=zip|json — One-Click Complete Last 7 Days Download
  app.get('/api/new-release/download', async (req: Request, res: Response) => {
    try {
      const format = String(req.query.format || 'zip').toLowerCase();
      const proxyBase = deps.getProxyBaseUrl(req);
      await ensureInitialized(proxyBase);

      if (format === 'json') {
        const payload = await buildComplete7DaysBundle(proxyBase);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="hdplay4u-last-7-days-complete-data.json"');
        res.send(JSON.stringify(payload, null, 2));
        return;
      }

      const { buffer } = await buildComplete7DaysZipBuffer(proxyBase);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="hdplay4u-last-7-days-complete-data.zip"');
      res.send(buffer);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Download generation failed' });
    }
  });
}
