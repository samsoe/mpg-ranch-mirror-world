/**
 * Portable client source for the MPG Ranch BigQuery proxy (/api/mpg/ranch).
 * No DOM, Node, Cesium, Vite, or UI dependencies.
 */
import { sourceResponseError } from '../../sources/capability.js';
import { readResponseJsonCapped } from '../../sources/httpBody.js';
import { requestWithDeadline } from '../../sources/requestDeadline.js';
import { normalizeH3Cell, normalizeRanchSnapshot } from './records.js';

const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_ERROR_BYTES = 64 * 1024;

function normalizeBase(base) {
  return String(base || '/api/mpg/ranch').replace(/\/+$/, '');
}

function buildUrl(base, path, params) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === '') continue;
    query.set(key, String(value));
  }
  const suffix = query.toString();
  return suffix ? `${base}${path}?${suffix}` : `${base}${path}`;
}

async function readErrorBody(response, signal) {
  try {
    return await readResponseJsonCapped(response, MAX_ERROR_BYTES, signal);
  } catch {
    return null;
  }
}

/**
 * Create a portable data source talking to the MPG Ranch proxy routes.
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} [options.base]
 * @param {number} [options.timeoutMs]
 */
export function createMpgRanchSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
  base = '/api/mpg/ranch',
  timeoutMs = 15_000,
} = {}) {
  const root = normalizeBase(base);

  async function requestJson(path, params, signal) {
    const url = buildUrl(root, path, params);
    return requestWithDeadline(
      async (deadlineSignal) => {
        const response = await fetchImpl(url, { signal: deadlineSignal });
        if (!response.ok) {
          const body = await readErrorBody(response, deadlineSignal);
          throw sourceResponseError(
            body,
            response,
            `MPG Ranch proxy HTTP ${response.status}`,
          );
        }
        return readResponseJsonCapped(
          response,
          MAX_RESPONSE_BYTES,
          deadlineSignal,
        );
      },
      { signal, timeoutMs },
    );
  }

  return {
    /** Probe MPG Ranch BigQuery proxy status and mode. */
    async getStatus({ signal } = {}) {
      const payload = await requestJson('/status', null, signal);
      if (!payload || typeof payload !== 'object')
        throw new Error('Malformed MPG Ranch status response');
      return payload;
    },

    /** Fetch and normalize the multi-dataset MPG Ranch snapshot. */
    async getSnapshot({ datasets, since, until, signal } = {}) {
      const datasetParam = Array.isArray(datasets)
        ? datasets.filter(Boolean).join(',')
        : typeof datasets === 'string'
          ? datasets.trim()
          : undefined;
      const sinceParam =
        since instanceof Date
          ? since.toISOString()
          : typeof since === 'number' && Number.isFinite(since)
            ? new Date(since).toISOString()
            : typeof since === 'string'
              ? since.trim()
              : undefined;
      const untilParam =
        until instanceof Date
          ? until.toISOString()
          : typeof until === 'number' && Number.isFinite(until)
            ? new Date(until).toISOString()
            : typeof until === 'string'
              ? until.trim()
              : undefined;
      const payload = await requestJson(
        '/snapshot',
        { datasets: datasetParam, since: sinceParam, until: untilParam },
        signal,
      );
      const snapshot = normalizeRanchSnapshot(payload);
      if (!snapshot) throw new Error('Malformed MPG Ranch snapshot response');
      return snapshot;
    },

    /** Fetch aggregated H3 hex summaries for a given resolution and metric. */
    async getH3Summary({ res, metric, signal } = {}) {
      const payload = await requestJson(
        '/h3',
        {
          res: Number.isFinite(Number(res))
            ? Math.round(Number(res))
            : undefined,
          metric: typeof metric === 'string' ? metric.trim() : undefined,
        },
        signal,
      );
      if (!payload || !Array.isArray(payload.cells))
        throw new Error('Malformed MPG Ranch H3 summary response');
      return {
        mode: payload.mode === 'live' ? 'live' : 'fixture',
        resolution: Number.isFinite(payload.resolution)
          ? payload.resolution
          : 9,
        metric:
          typeof payload.metric === 'string'
            ? payload.metric
            : 'trailDetections',
        fetchedAt: Number.isFinite(payload.fetchedAt)
          ? payload.fetchedAt
          : null,
        stale: payload.stale === true,
        cells: payload.cells.map(normalizeH3Cell).filter(Boolean),
      };
    },

    /** Fetch time-series history for one station, camera, or botanical plot. */
    async getSeries(dataset, stationId, { hours, signal } = {}) {
      const cleanDataset = String(dataset ?? '').trim();
      const cleanStationId = String(stationId ?? '').trim();
      if (!cleanDataset) throw new Error('dataset is required');
      if (!cleanStationId) throw new Error('stationId is required');
      const hoursParam =
        hours !== undefined && hours !== null && Number.isFinite(Number(hours))
          ? Math.round(Number(hours))
          : undefined;
      const payload = await requestJson(
        `/series/${encodeURIComponent(cleanDataset)}/${encodeURIComponent(cleanStationId)}`,
        { hours: hoursParam },
        signal,
      );
      if (!payload || !Array.isArray(payload.points))
        throw new Error('Malformed MPG Ranch series response');
      return payload;
    },
  };
}
