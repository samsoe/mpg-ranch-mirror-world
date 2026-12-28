/**
 * MPG Ranch BigQuery client with clean switch between offline fixture mode
 * (default when MPG_BIGQUERY_PROJECT / MPG_BIGQUERY_DATASET are unset or
 * MPG_BIGQUERY_MODE=fixture) and live BigQuery REST API mode.
 */
import { promises as fsp } from 'node:fs';
import { latLngToCell } from 'h3-js';
import {
  MPG_RANCH_BOUNDS,
  normalizeBotanicalPlot,
  normalizeRanchSnapshot,
  normalizeTrailCamera,
  normalizeWeatherSoilStation,
} from '../../../src/layers/mpgRanch/records.js';
import { readResponseJsonCapped } from '../common/http.js';
import {
  buildFixtureSeries,
  buildFixtureSnapshot,
  buildH3SummaryCells,
} from './fixtures.mjs';

const DEFAULT_BQ_API_BASE = 'https://bigquery.googleapis.com/bigquery/v2';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
const BQ_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const BQ_TIMEOUT_MS = 20_000;
const PROJECT_RE = /^[a-zA-Z0-9_.:-]{1,128}$/;
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,127}$/;

function sanitizeIdentifier(value, fallback) {
  const raw = String(value ?? '').trim();
  if (!raw) return fallback;
  return IDENTIFIER_RE.test(raw) ? raw : null;
}

/**
 * Resolve BigQuery connection configuration from environment variables.
 * Never logs or returns access token values in public status payloads.
 */
export function resolveBigQueryConfig(env = process.env) {
  const requestedMode = String(env?.MPG_BIGQUERY_MODE ?? '')
    .trim()
    .toLowerCase();
  const project = String(env?.MPG_BIGQUERY_PROJECT ?? '').trim();
  const dataset = String(env?.MPG_BIGQUERY_DATASET ?? '').trim();
  const location = String(env?.MPG_BIGQUERY_LOCATION ?? 'US').trim() || 'US';
  const accessToken = String(env?.MPG_BIGQUERY_ACCESS_TOKEN ?? '').trim();
  const credentialsFile = String(
    env?.GOOGLE_APPLICATION_CREDENTIALS ?? '',
  ).trim();
  const apiBaseRaw = String(
    env?.MPG_BIGQUERY_API_BASE ?? DEFAULT_BQ_API_BASE,
  ).trim();
  const camerasTable = sanitizeIdentifier(
    env?.MPG_BIGQUERY_CAMERAS_TABLE,
    'trail_cameras',
  );
  const weatherTable = sanitizeIdentifier(
    env?.MPG_BIGQUERY_WEATHER_TABLE,
    'weather_soil_stations',
  );
  const plotsTable = sanitizeIdentifier(
    env?.MPG_BIGQUERY_PLOTS_TABLE,
    'botanical_plots',
  );
  const seriesTable = sanitizeIdentifier(
    env?.MPG_BIGQUERY_SERIES_TABLE,
    'sensor_observations',
  );

  const validIdentifiers =
    (!project || PROJECT_RE.test(project)) &&
    (!dataset || IDENTIFIER_RE.test(dataset)) &&
    Boolean(camerasTable && weatherTable && plotsTable && seriesTable);

  const configured = Boolean(project && dataset && validIdentifiers);
  const mode = requestedMode === 'fixture' || !configured ? 'fixture' : 'live';

  return {
    mode,
    configured,
    project: configured ? project : '',
    dataset: configured ? dataset : '',
    location,
    apiBase: apiBaseRaw.replace(/\/+$/, ''),
    hasAccessToken: Boolean(accessToken),
    accessToken,
    credentialsFile,
    tables: {
      trailCameras: camerasTable || 'trail_cameras',
      weatherStations: weatherTable || 'weather_soil_stations',
      botanicalPlots: plotsTable || 'botanical_plots',
      series: seriesTable || 'sensor_observations',
    },
  };
}

function coerceFieldValue(field, rawValue) {
  if (rawValue === null || rawValue === undefined) return null;
  if (field.mode === 'REPEATED' && Array.isArray(rawValue)) {
    return rawValue.map((entry) =>
      coerceFieldValue({ ...field, mode: 'NULLABLE' }, entry?.v),
    );
  }
  const type = String(field.type || '').toUpperCase();
  if (type === 'RECORD' || type === 'STRUCT') {
    if (!rawValue || typeof rawValue !== 'object' || !Array.isArray(rawValue.f))
      return null;
    const nested = {};
    const subFields = field.fields || [];
    for (let i = 0; i < subFields.length; i++) {
      nested[subFields[i].name] = coerceFieldValue(
        subFields[i],
        rawValue.f[i]?.v,
      );
    }
    return nested;
  }
  if (type === 'INTEGER' || type === 'INT64') {
    const n = Number(rawValue);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
  if (
    type === 'FLOAT' ||
    type === 'FLOAT64' ||
    type === 'NUMERIC' ||
    type === 'BIGNUMERIC'
  ) {
    const n = Number(rawValue);
    return Number.isFinite(n) ? n : null;
  }
  if (type === 'BOOLEAN' || type === 'BOOL') {
    return rawValue === true || rawValue === 'true';
  }
  if (type === 'TIMESTAMP') {
    const seconds = Number(rawValue);
    if (Number.isFinite(seconds)) return new Date(seconds * 1000).toISOString();
    return String(rawValue);
  }
  if (type === 'JSON') {
    if (typeof rawValue === 'string') {
      try {
        return JSON.parse(rawValue);
      } catch {
        return rawValue;
      }
    }
    return rawValue;
  }
  return String(rawValue);
}

/** Parse BigQuery REST `queries` response schema + rows into plain objects. */
export function parseBigQueryRows(payload) {
  const fields = payload?.schema?.fields;
  const rows = payload?.rows;
  if (!Array.isArray(fields) || !Array.isArray(rows)) return [];
  const out = [];
  for (const row of rows) {
    if (!Array.isArray(row?.f)) continue;
    const record = {};
    for (let i = 0; i < fields.length; i++) {
      record[fields[i].name] = coerceFieldValue(fields[i], row.f[i]?.v);
    }
    out.push(record);
  }
  return out;
}

function maybeParseJsonField(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function attachH3IfMissing(record) {
  if (!record || record.h3Index) return record;
  return {
    ...record,
    h3Index: latLngToCell(record.lat, record.lon, 9),
  };
}

/**
 * Create an MPG BigQuery data client supporting both fixture and live REST modes.
 */
export function createMpgBigQueryClient({
  env = process.env,
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  getAccessToken,
} = {}) {
  let cachedToken = null;

  async function resolveAccessToken(config, signal) {
    if (typeof getAccessToken === 'function') return getAccessToken(signal);
    if (config.accessToken) return config.accessToken;
    if (cachedToken && cachedToken.expiresAt > now() + 30_000)
      return cachedToken.value;

    if (config.credentialsFile) {
      const creds = JSON.parse(
        await fsp.readFile(config.credentialsFile, 'utf8'),
      );
      if (
        creds.type === 'authorized_user' &&
        creds.client_id &&
        creds.client_secret &&
        creds.refresh_token
      ) {
        const tokenResponse = await fetchImpl(OAUTH_TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: creds.client_id,
            client_secret: creds.client_secret,
            refresh_token: creds.refresh_token,
            grant_type: 'refresh_token',
          }).toString(),
          signal,
          redirect: 'error',
        });
        if (!tokenResponse.ok) {
          await tokenResponse.body?.cancel?.().catch(() => {});
          throw new Error('bigquery_adc_refresh_failed');
        }
        const tokenPayload = await readResponseJsonCapped(
          tokenResponse,
          64 * 1024,
          signal,
        );
        if (!tokenPayload?.access_token)
          throw new Error('bigquery_adc_token_missing');
        cachedToken = {
          value: tokenPayload.access_token,
          expiresAt:
            now() +
            Math.max(60, Number(tokenPayload.expires_in) || 3600) * 1000,
        };
        return cachedToken.value;
      }
    }

    const metadataResponse = await fetchImpl(METADATA_TOKEN_URL, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal,
      redirect: 'error',
    });
    if (!metadataResponse.ok) {
      await metadataResponse.body?.cancel?.().catch(() => {});
      throw new Error('bigquery_credentials_unavailable');
    }
    const metaPayload = await readResponseJsonCapped(
      metadataResponse,
      64 * 1024,
      signal,
    );
    if (!metaPayload?.access_token)
      throw new Error('bigquery_credentials_unavailable');
    cachedToken = {
      value: metaPayload.access_token,
      expiresAt:
        now() + Math.max(60, Number(metaPayload.expires_in) || 1800) * 1000,
    };
    return cachedToken.value;
  }

  async function runQuery(config, sql, queryParameters = [], signal) {
    const combinedSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(BQ_TIMEOUT_MS)])
      : AbortSignal.timeout(BQ_TIMEOUT_MS);
    const token = await resolveAccessToken(config, combinedSignal);
    const endpoint = `${config.apiBase}/projects/${encodeURIComponent(config.project)}/queries`;
    const body = {
      query: sql,
      useLegacySql: false,
      location: config.location,
      timeoutMs: BQ_TIMEOUT_MS - 2000,
      ...(queryParameters.length
        ? { parameterMode: 'NAMED', queryParameters }
        : {}),
    };
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: combinedSignal,
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      throw new Error(`bigquery_http_${response.status}`);
    }
    const payload = await readResponseJsonCapped(
      response,
      BQ_MAX_RESPONSE_BYTES,
      combinedSignal,
    );
    if (payload?.jobComplete === false)
      throw new Error('bigquery_query_incomplete');
    return parseBigQueryRows(payload);
  }

  function tableRef(config, tableName) {
    return `\`${config.project}.${config.dataset}.${tableName}\``;
  }

  return {
    getConfig() {
      return resolveBigQueryConfig(env);
    },

    getStatus() {
      const config = resolveBigQueryConfig(env);
      return {
        ok: true,
        mode: config.mode,
        configured: config.configured,
        source:
          config.mode === 'live' ? 'mpg-bigquery' : 'mpg-bigquery-fixture',
        project: config.configured ? config.project : null,
        dataset: config.configured ? config.dataset : null,
        datasets: [
          'trailCameras',
          'weatherStations',
          'botanicalPlots',
          'h3Cells',
        ],
        bounds: MPG_RANCH_BOUNDS,
        checkedAt: now(),
      };
    },

    async getSnapshot({ datasets, since, until, signal } = {}) {
      const config = resolveBigQueryConfig(env);
      if (config.mode === 'fixture') {
        return buildFixtureSnapshot({ datasets, since, until, now });
      }
      const selected =
        Array.isArray(datasets) && datasets.length ? new Set(datasets) : null;
      const wantCameras = !selected || selected.has('trailCameras');
      const wantWeather = !selected || selected.has('weatherStations');
      const wantPlots = !selected || selected.has('botanicalPlots');
      const wantH3 = !selected || selected.has('h3Cells');

      const timeParams = [];
      const timeClauses = [];
      if (since) {
        timeClauses.push('latest_timestamp >= @since');
        timeParams.push({
          name: 'since',
          parameterType: { type: 'TIMESTAMP' },
          parameterValue: { value: since },
        });
      }
      if (until) {
        timeClauses.push('latest_timestamp <= @until');
        timeParams.push({
          name: 'until',
          parameterType: { type: 'TIMESTAMP' },
          parameterValue: { value: until },
        });
      }
      const whereCameras = timeClauses.length
        ? ` WHERE ${timeClauses.join(' AND ')}`
        : '';

      const [rawCameras, rawWeather, rawPlots] = await Promise.all([
        wantCameras || wantH3
          ? runQuery(
              config,
              `SELECT * FROM ${tableRef(config, config.tables.trailCameras)}${whereCameras} LIMIT 2000`,
              timeParams,
              signal,
            )
          : [],
        wantWeather || wantH3
          ? runQuery(
              config,
              `SELECT * FROM ${tableRef(config, config.tables.weatherStations)} LIMIT 2000`,
              [],
              signal,
            )
          : [],
        wantPlots || wantH3
          ? runQuery(
              config,
              `SELECT * FROM ${tableRef(config, config.tables.botanicalPlots)} LIMIT 2000`,
              [],
              signal,
            )
          : [],
      ]);

      const trailCameras = rawCameras
        .map((row) =>
          normalizeTrailCamera({
            ...row,
            detections_by_year: maybeParseJsonField(
              row.detections_by_year ?? row.detectionsByYear,
            ),
            recent_species: maybeParseJsonField(
              row.recent_species ?? row.recentSpecies,
            ),
          }),
        )
        .filter(Boolean)
        .map(attachH3IfMissing);

      const weatherStations = rawWeather
        .map((row) => normalizeWeatherSoilStation(row))
        .filter(Boolean)
        .map(attachH3IfMissing);

      const botanicalPlots = rawPlots
        .map((row) =>
          normalizeBotanicalPlot({
            ...row,
            ring: maybeParseJsonField(row.ring),
            geometry: maybeParseJsonField(row.geometry),
            dominant_species: maybeParseJsonField(
              row.dominant_species ?? row.dominantSpecies,
            ),
          }),
        )
        .filter(Boolean)
        .map(attachH3IfMissing);

      const h3Cells = wantH3
        ? buildH3SummaryCells(
            { trailCameras, weatherStations, botanicalPlots },
            9,
          )
        : [];

      return normalizeRanchSnapshot({
        mode: 'live',
        source: 'mpg-bigquery',
        fetchedAt: now(),
        stale: false,
        datasets: {
          trailCameras: wantCameras ? trailCameras : [],
          weatherStations: wantWeather ? weatherStations : [],
          botanicalPlots: wantPlots ? botanicalPlots : [],
          h3Cells,
        },
      });
    },

    async getH3Summary({ res = 9, metric = 'trailDetections', signal } = {}) {
      const snapshot = await this.getSnapshot({ signal });
      const cells = buildH3SummaryCells(snapshot.datasets, res);
      return {
        mode: snapshot.mode,
        resolution: res,
        metric,
        fetchedAt: snapshot.fetchedAt,
        stale: snapshot.stale,
        cells,
      };
    },

    async getSeries(dataset, stationId, { hours = 72, signal } = {}) {
      const config = resolveBigQueryConfig(env);
      if (config.mode === 'fixture') {
        return buildFixtureSeries(dataset, stationId, { hours, now });
      }
      const rows = await runQuery(
        config,
        `SELECT * FROM ${tableRef(config, config.tables.series)} ` +
          'WHERE dataset = @dataset AND station_id = @stationId ' +
          'AND observed_at >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @hours HOUR) ' +
          'ORDER BY observed_at ASC LIMIT 2000',
        [
          {
            name: 'dataset',
            parameterType: { type: 'STRING' },
            parameterValue: { value: dataset },
          },
          {
            name: 'stationId',
            parameterType: { type: 'STRING' },
            parameterValue: { value: stationId },
          },
          {
            name: 'hours',
            parameterType: { type: 'INT64' },
            parameterValue: { value: String(hours) },
          },
        ],
        signal,
      );
      if (!rows.length) return null;
      return {
        mode: 'live',
        dataset,
        stationId,
        hours,
        fetchedAt: now(),
        points: rows,
      };
    },
  };
}
