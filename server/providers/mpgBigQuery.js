/**
 * Vite dev/preview middleware plugin for MPG Ranch field monitoring data
 * (/api/mpg/ranch/*). Serves realistic Western Montana fixtures offline or
 * proxies Google BigQuery REST queries with same-site gating, rate limiting,
 * bounded caching, stale fallback, and in-flight request coalescing.
 */
import { createBoundedCache } from './common/boundedCache.js';
import { coalesceProxyRequest } from './common/http.js';
import { clientKey, makeRateLimiter } from './common/rate-limit.js';
import { admitSameSiteKeyless } from './common/same-site.js';
import { createMpgBigQueryClient } from './mpgBigQuery/client.js';

const ROUTE = '/api/mpg/ranch';
const SNAPSHOT_TTL_MS = 300_000;
const SERIES_TTL_MS = 120_000;
const STALE_MAX_MS = 24 * 60 * 60 * 1000;

const VALID_DATASETS = new Set([
  'trailCameras',
  'weatherStations',
  'botanicalPlots',
  'h3Cells',
]);
const SERIES_DATASETS = new Set([
  'trailCameras',
  'weatherStations',
  'botanicalPlots',
]);
const VALID_H3_METRICS = new Set([
  'trailDetections',
  'meanNdre',
  'meanSoilVwcPct',
  'plotCount',
]);
const STATION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SERIES_PATH_RE = /^\/series\/([^/]+)\/([^/]+)$/;

function parseIsoParam(raw) {
  if (raw === null || raw === '') return { ok: true, value: undefined };
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return { ok: false };
  return { ok: true, value: new Date(parsed).toISOString() };
}

function parseDatasetsParam(raw) {
  if (raw === null || raw.trim() === '') return { ok: true, value: undefined };
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return { ok: true, value: undefined };
  for (const part of parts) {
    if (!VALID_DATASETS.has(part)) return { ok: false };
  }
  return { ok: true, value: [...new Set(parts)].sort() };
}

/**
 * Vite plugin mounting `/api/mpg/ranch` (`/status`, `/snapshot`, `/h3`,
 * `/series/:dataset/:stationId`) on both dev and preview servers.
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {() => number} [options.now]
 * @param {string|null} [options.cacheDir]
 * @param {Record<string, string|undefined>} [options.env]
 */
export function mpgBigQueryProxy({
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  cacheDir = null,
  env = process.env,
} = {}) {
  const client = createMpgBigQueryClient({ env, fetchImpl, now });
  const cache = createBoundedCache({
    dir: cacheDir,
    ttlMs: SNAPSHOT_TTL_MS,
    maxMemoryEntries: 64,
    maxDiskEntries: 128,
    maxDiskBytes: 32 * 1024 * 1024,
    now,
  });
  const seriesCache = createBoundedCache({
    dir: null,
    ttlMs: SERIES_TTL_MS,
    maxMemoryEntries: 128,
    now,
  });
  const staleStore = new Map();
  const inFlight = new Map();
  const allow = makeRateLimiter({
    windowMs: 60_000,
    max: 120,
    globalMax: 1200,
  });

  function rememberStale(key, value) {
    staleStore.delete(key);
    staleStore.set(key, { value, savedAt: now() });
    while (staleStore.size > 64) {
      staleStore.delete(staleStore.keys().next().value);
    }
  }

  async function acquire(key, store, load, { allowStale = true } = {}) {
    const cached = await store.get(key);
    if (cached !== undefined) return { value: cached, stale: false };
    if (!inFlight.has(key) && inFlight.size >= 128) {
      throw Object.assign(new Error('busy'), { status: 429 });
    }
    try {
      const { promise } = coalesceProxyRequest(inFlight, key, async () => {
        const value = await load();
        if (value !== null && value !== undefined) {
          await store.set(key, value);
          if (allowStale) rememberStale(key, value);
        }
        return value;
      });
      return { value: await promise, stale: false };
    } catch (error) {
      if (allowStale) {
        const previous = staleStore.get(key);
        if (previous && now() - previous.savedAt <= STALE_MAX_MS) {
          return { value: previous.value, stale: true };
        }
      }
      throw error;
    }
  }

  async function handler(req, res) {
    if (admitSameSiteKeyless(req, res)) return;
    const send = (status, body, extraHeaders = {}) => {
      if (res.destroyed) return;
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...(status === 405 ? { Allow: 'GET' } : {}),
        ...(status === 429 ? { 'Retry-After': '60' } : {}),
        ...extraHeaders,
      });
      res.end(JSON.stringify(body));
    };

    if (req.method !== 'GET') return send(405, { error: 'method_not_allowed' });

    if (!allow(clientKey(req))) return send(429, { error: 'rate_limited' });

    const [pathname = '/', rawQuery = ''] = (req.url || '/').split('?');
    const params = new URLSearchParams(rawQuery);

    if (pathname === '/status') {
      return send(200, client.getStatus());
    }

    if (pathname === '/snapshot') {
      const datasetsParsed = parseDatasetsParam(params.get('datasets'));
      if (!datasetsParsed.ok) return send(400, { error: 'invalid_datasets' });
      const sinceParsed = parseIsoParam(params.get('since'));
      const untilParsed = parseIsoParam(params.get('until'));
      if (!sinceParsed.ok || !untilParsed.ok)
        return send(400, { error: 'invalid_time_range' });
      const mode = client.getConfig().mode;
      const cacheKey = `snapshot:${mode}:${(datasetsParsed.value || []).join(',')}:${sinceParsed.value || ''}:${untilParsed.value || ''}`;
      try {
        const { value, stale } = await acquire(cacheKey, cache, () =>
          client.getSnapshot({
            datasets: datasetsParsed.value,
            since: sinceParsed.value,
            until: untilParsed.value,
          }),
        );
        return send(
          200,
          stale ? { ...value, stale: true } : value,
          stale ? { 'X-Data-Stale': 'true' } : {},
        );
      } catch (error) {
        return send(error.status === 429 ? 429 : 502, {
          error: 'mpg_ranch_unavailable',
        });
      }
    }

    if (pathname === '/h3') {
      const rawRes = params.get('res');
      let resolution = 9;
      if (rawRes !== null && rawRes !== '') {
        const parsedRes = Number(rawRes);
        if (!Number.isInteger(parsedRes) || parsedRes < 6 || parsedRes > 11) {
          return send(400, { error: 'invalid_h3_resolution' });
        }
        resolution = parsedRes;
      }
      const rawMetric = params.get('metric');
      const metric = rawMetric ? rawMetric.trim() : 'trailDetections';
      if (!VALID_H3_METRICS.has(metric))
        return send(400, { error: 'invalid_h3_metric' });
      const mode = client.getConfig().mode;
      const cacheKey = `h3:${mode}:${resolution}:${metric}`;
      try {
        const { value, stale } = await acquire(cacheKey, cache, () =>
          client.getH3Summary({ res: resolution, metric }),
        );
        return send(
          200,
          stale ? { ...value, stale: true } : value,
          stale ? { 'X-Data-Stale': 'true' } : {},
        );
      } catch (error) {
        return send(error.status === 429 ? 429 : 502, {
          error: 'mpg_ranch_unavailable',
        });
      }
    }

    const seriesMatch = SERIES_PATH_RE.exec(pathname);
    if (seriesMatch) {
      let dataset;
      let stationId;
      try {
        dataset = decodeURIComponent(seriesMatch[1]);
        stationId = decodeURIComponent(seriesMatch[2]);
      } catch {
        return send(400, { error: 'invalid_series_path' });
      }
      if (!SERIES_DATASETS.has(dataset))
        return send(400, { error: 'invalid_dataset' });
      if (!STATION_ID_RE.test(stationId))
        return send(400, { error: 'invalid_station_id' });
      const rawHours = params.get('hours');
      let hours = 72;
      if (rawHours !== null && rawHours !== '') {
        const parsedHours = Number(rawHours);
        if (
          !Number.isInteger(parsedHours) ||
          parsedHours < 1 ||
          parsedHours > 720
        ) {
          return send(400, { error: 'invalid_hours' });
        }
        hours = parsedHours;
      }
      const mode = client.getConfig().mode;
      const cacheKey = `series:${mode}:${dataset}:${stationId}:${hours}`;
      try {
        const { value, stale } = await acquire(
          cacheKey,
          seriesCache,
          () => client.getSeries(dataset, stationId, { hours }),
          { allowStale: true },
        );
        if (!value) return send(404, { error: 'station_not_found' });
        return send(
          200,
          stale ? { ...value, stale: true } : value,
          stale ? { 'X-Data-Stale': 'true' } : {},
        );
      } catch (error) {
        return send(error.status === 429 ? 429 : 502, {
          error: 'mpg_ranch_unavailable',
        });
      }
    }

    return send(404, { error: 'unknown_route' });
  }

  return {
    name: 'mpg-bigquery',
    configureServer({ middlewares }) {
      middlewares.use(ROUTE, handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use(ROUTE, handler);
    },
  };
}
