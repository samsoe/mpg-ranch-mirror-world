import { msg } from '../../i18n/marker.js';
import { fromDegrees } from '../../geo/ellipsoid.js';
import { inputFor } from '../../input/dispatcher.js';
import { hexColor } from '../../render/color.js';
import { drawOf, findCamera, findFrame } from '../../render/rendererOf.js';

export const MPG_WEATHER_SOIL_LAYER_ID = 'mpg-weather-soil';
const PICK_PREFIX = 'mpg-wx:';

export const WEATHER_METRICS = Object.freeze([
  'temp',
  'soil',
  'wind',
  'precip',
]);

const METRIC_LABELS = Object.freeze({
  temp: 'Temp °C',
  soil: 'Soil VWC',
  wind: 'Wind',
  precip: 'Precip 24h',
});

const METRIC_SWATCH_COLORS = Object.freeze({
  temp: '#f59e0b',
  soil: '#06b6d4',
  wind: '#2dd4bf',
  precip: '#3b82f6',
});

const ANALYST_FIELDS = Object.freeze([
  'id',
  'name',
  'lat',
  'lon',
  'elevationM',
  'aspect',
  'slopeDeg',
  'hasSoilProbe',
  'tempC',
  'rhPct',
  'windMps',
  'precipMm24h',
  'soilVwcPct',
  'soilTempC',
  'moistureConfidence',
  'observedAt',
  'h3Index',
  'notes',
]);

const OUTLINE_DARK = hexColor('#0b1420', 0.92);
const OUTLINE_SELECTED = hexColor('#ffffff', 1);
const SOIL_PROBE_OUTLINE = hexColor('#e0f2fe', 0.96);
const WEATHER_ONLY_FILL = hexColor('#0f172a', 0.25);
const WEATHER_ONLY_OUTLINE = hexColor('#94a3b8', 0.85);

let nextInstanceId = 0;

function isValidCoordinate(lat, lon) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

function normalizeMetric(value, fallback) {
  if (value === undefined) return fallback;
  const candidate = String(value ?? '').toLowerCase();
  return WEATHER_METRICS.includes(candidate) ? candidate : null;
}

function tempColorHex(tempC) {
  if (!Number.isFinite(tempC)) return '#94a3b8';
  if (tempC <= 2) return '#38bdf8';
  if (tempC <= 14) return '#4ade80';
  if (tempC <= 24) return '#f59e0b';
  return '#ef4444';
}

function soilProbeColorHex(vwcPct) {
  if (!Number.isFinite(vwcPct)) return '#38bdf8';
  if (vwcPct < 12) return '#7dd3fc';
  if (vwcPct < 24) return '#06b6d4';
  return '#0284c7';
}

function windColorHex(windMps) {
  if (!Number.isFinite(windMps)) return '#94a3b8';
  if (windMps < 3) return '#93c5fd';
  if (windMps < 7) return '#2dd4bf';
  if (windMps < 12) return '#fbbf24';
  return '#f43f5e';
}

function precipColorHex(precipMm) {
  if (!Number.isFinite(precipMm) || precipMm <= 0) return '#94a3b8';
  if (precipMm < 2) return '#7dd3fc';
  if (precipMm < 10) return '#3b82f6';
  return '#6366f1';
}

function stationStyle(record, metric, selected) {
  if (metric === 'soil') {
    if (record.hasSoilProbe) {
      return {
        pixelSize: selected ? 17 : 13,
        color: hexColor(soilProbeColorHex(record.soilVwcPct), 0.98),
        outlineColor: selected ? OUTLINE_SELECTED : SOIL_PROBE_OUTLINE,
        outlineWidth: selected ? 3.5 : 2.5,
      };
    }
    return {
      pixelSize: selected ? 13 : 9,
      color: WEATHER_ONLY_FILL,
      outlineColor: selected ? OUTLINE_SELECTED : WEATHER_ONLY_OUTLINE,
      outlineWidth: selected ? 3 : 2,
    };
  }
  const hex =
    metric === 'temp'
      ? tempColorHex(record.tempC)
      : metric === 'wind'
        ? windColorHex(record.windMps)
        : precipColorHex(record.precipMm24h);
  return {
    pixelSize: selected ? 16 : 11,
    color: hexColor(hex, selected ? 1 : 0.94),
    outlineColor: selected ? OUTLINE_SELECTED : OUTLINE_DARK,
    outlineWidth: selected ? 3 : 1.5,
  };
}

function toCardRecord(record) {
  return {
    id: record.id,
    name: record.name,
    lat: record.lat,
    lon: record.lon,
    elevationM: record.elevationM ?? null,
    aspect: record.aspect ?? null,
    slopeDeg: record.slopeDeg ?? null,
    hasSoilProbe: Boolean(record.hasSoilProbe),
    tempC: record.tempC ?? null,
    rhPct: record.rhPct ?? null,
    windMps: record.windMps ?? null,
    precipMm24h: record.precipMm24h ?? null,
    soilVwcPct: record.soilVwcPct ?? null,
    soilTempC: record.soilTempC ?? null,
    moistureConfidence:
      record.moistureConfidence ??
      (record.hasSoilProbe ? 'probe' : 'estimated'),
    observedAt: record.observedAt ?? null,
    h3Index: record.h3Index ?? null,
    notes: record.notes ?? null,
  };
}

/**
 * MPG Ranch weather stations & soil moisture probes layer.
 * In `soil` mode, clearly distinguishes probe-instrumented stations (bright
 * cyan glow with VWC%) from weather-only stations (muted hollow ring with
 * slope/weather moisture proxy note).
 */
export function createMpgWeatherSoilLayer({
  source,
  picking = null,
  pointer = null,
  input = (viewer) => inputFor(viewer),
  openCard = null,
  closeCard = null,
} = {}) {
  if (typeof source?.getSnapshot !== 'function') {
    throw new TypeError('MPG Weather & Soil layer requires a snapshot source');
  }

  const instanceId = ++nextInstanceId;
  let _viewer = null;
  let _panel = null;
  let _points = null;
  let _enabled = false;
  let _request = null;
  let _clickUnsubscribe = null;
  let _records = new Map();
  let _snapshot = null;
  let _lastError = null;
  let _metric = 'temp';
  let _selectedId = null;

  const notifyRow = () => _panel?.invalidate();
  const requestRender = () => {
    if (_viewer) findFrame(_viewer)?.requestRender(MPG_WEATHER_SOIL_LAYER_ID);
  };

  function rebuildPoints() {
    if (!_points) return;
    const items = [];
    for (const record of _records.values()) {
      const selected = record.id === _selectedId;
      const style = stationStyle(record, _metric, selected);
      items.push({
        id: `${PICK_PREFIX}${record.id}`,
        pos: fromDegrees(record.lon, record.lat),
        height: 'clampGround',
        pixelSize: style.pixelSize,
        color: style.color,
        outlineColor: style.outlineColor,
        outlineWidth: style.outlineWidth,
        disableDepthTest: Number.POSITIVE_INFINITY,
        meta: {
          layerId: MPG_WEATHER_SOIL_LAYER_ID,
          recordId: record.id,
          hasSoilProbe: Boolean(record.hasSoilProbe),
        },
        show: true,
        pickable: true,
      });
    }
    _points.set(items);
    requestRender();
  }

  function openSelectedCard(record) {
    if (!record || typeof openCard !== 'function') return;
    openCard({
      layerId: MPG_WEATHER_SOIL_LAYER_ID,
      id: record.id,
      label: record.name || record.id,
      lat: record.lat,
      lon: record.lon,
      record: toCardRecord(record),
    });
  }

  function selectRecord(id, { center = false } = {}) {
    const record = _records.get(String(id));
    if (!record) return false;
    _selectedId = record.id;
    rebuildPoints();
    openSelectedCard(record);
    if (center && _viewer) {
      findCamera(_viewer)?.flyToBounds?.(
        {
          center: fromDegrees(
            record.lon,
            record.lat,
            Number.isFinite(record.elevationM) ? record.elevationM : 0,
          ),
          radius: 1000,
        },
        { durationS: 1.2, easing: 'cubicInOut' },
      );
    }
    return true;
  }

  function pickedRecordId(pickId) {
    if (typeof pickId !== 'string' || !pickId.startsWith(PICK_PREFIX)) {
      return null;
    }
    const id = pickId.slice(PICK_PREFIX.length);
    return _records.has(id) ? id : null;
  }

  function installClickHandler() {
    if (_clickUnsubscribe || !_viewer) return;
    picking?.registerPickOwner?.(
      MPG_WEATHER_SOIL_LAYER_ID,
      (pickedId) =>
        typeof pickedId === 'string' && pickedId.startsWith(PICK_PREFIX),
    );
    let dispatcher = null;
    try {
      dispatcher =
        typeof input === 'function' ? (input(_viewer) ?? null) : null;
    } catch {
      dispatcher = null;
    }
    if (!dispatcher?.onClick) return;
    _clickUnsubscribe = dispatcher.onClick((click) => {
      if (pointer && pointer.isPointerFree?.() === false) return;
      if (picking?.clickCard?.(click)) return;
      const hit = click.topHit ?? click.drawHit ?? null;
      const pickId = hit
        ? (picking?.resolvePickId?.(hit) ??
          (hit.id != null ? String(hit.id) : null))
        : null;
      const id = pickedRecordId(pickId);
      if (id) {
        selectRecord(id, { center: false });
        return;
      }
      if (
        pickId &&
        picking?.isOwnedByOtherLayer?.(MPG_WEATHER_SOIL_LAYER_ID, pickId)
      ) {
        return;
      }
      if (_selectedId !== null) {
        layer.clearSelection();
      }
    });
  }

  function removeClickHandler() {
    _clickUnsubscribe?.();
    _clickUnsubscribe = null;
    picking?.unregisterPickOwner?.(MPG_WEATHER_SOIL_LAYER_ID);
  }

  const layer = {
    id: MPG_WEATHER_SOIL_LAYER_ID,
    name: 'Weather & Soil Probes',
    icon: '🌡',
    source: 'MPG Ranch BigQuery',
    updateInterval: 300_000,

    init(viewer, { panel = null } = {}) {
      if (_viewer) {
        throw new Error('MPG Weather & Soil layer is already initialized');
      }
      _viewer = viewer;
      _panel = panel;
      _points = drawOf(viewer).points({
        id: `${MPG_WEATHER_SOIL_LAYER_ID}:${instanceId}:points`,
        horizonCull: true,
        show: false,
      });
    },

    enable() {
      _enabled = true;
      if (_points) _points.show = true;
      installClickHandler();
      rebuildPoints();
    },

    disable() {
      _enabled = false;
      _request?.abort();
      _request = null;
      if (_points) _points.show = false;
      removeClickHandler();
      layer.clearSelection();
      requestRender();
    },

    async update({ signal } = {}) {
      if (!_enabled || !_points) return false;
      _request?.abort();
      const request = new AbortController();
      _request = request;
      const onAbort = () => request.abort();
      if (signal) {
        if (signal.aborted) request.abort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        const snapshot = await source.getSnapshot({
          datasets: ['weatherStations'],
          signal: request.signal,
        });
        if (request.signal.aborted || _request !== request || !_enabled) {
          return false;
        }
        const rows = Array.isArray(snapshot?.datasets?.weatherStations)
          ? snapshot.datasets.weatherStations
          : [];
        const nextRecords = new Map();
        for (const row of rows) {
          if (
            !row ||
            row.id == null ||
            !isValidCoordinate(Number(row.lat), Number(row.lon))
          ) {
            continue;
          }
          const id = String(row.id);
          nextRecords.set(id, {
            ...row,
            id,
            lat: Number(row.lat),
            lon: Number(row.lon),
            hasSoilProbe: Boolean(row.hasSoilProbe),
          });
        }
        _records = nextRecords;
        _snapshot = {
          mode: snapshot?.mode ?? null,
          source: snapshot?.source ?? null,
          fetchedAt: snapshot?.fetchedAt ?? Date.now(),
          stale: snapshot?.stale === true,
        };
        _lastError = null;
        if (_selectedId && !_records.has(_selectedId)) {
          layer.clearSelection();
        } else {
          rebuildPoints();
          if (_selectedId) openSelectedCard(_records.get(_selectedId));
        }
        notifyRow();
        return true;
      } catch (error) {
        if (request.signal.aborted || _request !== request || !_enabled) {
          return false;
        }
        _lastError = error?.message || msg('Weather & soil feed unavailable');
        if (_snapshot) _snapshot = { ..._snapshot, stale: true };
        notifyRow();
        return false;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        if (_request === request) _request = null;
      }
    },

    destroy() {
      layer.disable();
      if (_points) {
        _points.dispose();
        _points = null;
      }
      _records = new Map();
      _snapshot = null;
      _lastError = null;
      _selectedId = null;
      _viewer = null;
      _panel = null;
    },

    getParams() {
      return { metric: _metric };
    },

    setParams(params = {}) {
      if (!params || typeof params !== 'object') return false;
      const nextMetric = normalizeMetric(params.metric, _metric);
      if (nextMetric === null) return false;
      if (nextMetric === _metric) return true;
      _metric = nextMetric;
      rebuildPoints();
      notifyRow();
      return true;
    },

    getMapSwatch() {
      if (_metric === 'soil') {
        return [
          { color: '#06b6d4', label: msg('Soil probe (VWC %)') },
          {
            color: '#94a3b8',
            label: msg('Weather-only proxy'),
            hollow: true,
          },
        ];
      }
      if (_metric === 'temp') {
        return [
          { color: '#38bdf8', label: msg('Cool') },
          { color: '#4ade80', label: msg('Mild') },
          { color: '#f59e0b', label: msg('Warm') },
          { color: '#ef4444', label: msg('Hot') },
        ];
      }
      if (_metric === 'wind') {
        return [
          { color: '#93c5fd', label: msg('Calm') },
          { color: '#2dd4bf', label: msg('Breezy') },
          { color: '#fbbf24', label: msg('Gusty') },
        ];
      }
      return [
        { color: '#94a3b8', label: msg('Dry') },
        { color: '#7dd3fc', label: msg('Light') },
        { color: '#3b82f6', label: msg('Wet') },
      ];
    },

    getRowControls() {
      let probeCount = 0;
      for (const record of _records.values()) {
        if (record.hasSoilProbe) probeCount += 1;
      }
      const total = _records.size;
      const chips = WEATHER_METRICS.map((metric) => ({
        id: `metric-${metric}`,
        label: METRIC_LABELS[metric],
        active: _metric === metric,
        params: { metric },
        swatch: METRIC_SWATCH_COLORS[metric],
        ...(metric === 'soil' && total > 0 ? { count: probeCount } : {}),
      }));

      let info;
      let infoTitle;
      if (_metric === 'soil') {
        info =
          total > 0
            ? `${probeCount}/${total} ${'stations have direct soil probes · hollow rings use slope/weather proxy'}`
            : msg(
                'Sparse soil probe coverage · weather-only stations show slope/weather proxy',
              );
        infoTitle = msg(
          'Only a subset of MPG Ranch weather stations carry buried soil-moisture (VWC %) probes. Glowing cyan markers are direct probe measurements; muted hollow rings indicate weather-only stations where moisture is estimated from slope, aspect and precipitation.',
        );
      } else if (_metric === 'temp') {
        info = 'Air temperature across ranch elevation & aspect gradients';
        infoTitle = msg(
          'Station air temperature (°C) across MPG Ranch terrain. Click any station for full weather and soil telemetry.',
        );
      } else if (_metric === 'wind') {
        info = msg('Surface wind speed (m/s) across ridge & draw stations');
        infoTitle = msg(
          'Observed surface wind speed (m/s). Click any station for temperature, humidity, precipitation and soil probe status.',
        );
      } else {
        info = msg('24-hour precipitation accumulation (mm)');
        infoTitle = msg(
          'Rolling 24-hour precipitation (mm) at MPG Ranch weather stations.',
        );
      }

      const legend =
        _metric === 'soil'
          ? [
              {
                label: msg('Direct soil probe (VWC %)'),
                color: '#06b6d4',
                count: probeCount,
              },
              {
                label: msg('Weather-only (slope/weather proxy)'),
                color: '#94a3b8',
                count: Math.max(0, total - probeCount),
              },
            ]
          : [];

      return {
        chips,
        ...(legend.length ? { legend } : {}),
        info,
        infoTitle,
      };
    },

    getStats() {
      return {
        count: _records.size,
        lastUpdate: _snapshot?.fetchedAt ?? null,
        stale: _snapshot?.stale === true,
        error: _lastError,
      };
    },

    getAnalystRecords(maxCount = 2000) {
      if (!_enabled) return [];
      const limit =
        Number.isFinite(maxCount) && maxCount > 0 ? Math.floor(maxCount) : 2000;
      const out = [];
      for (const record of _records.values()) {
        if (out.length >= limit) break;
        out.push(toCardRecord(record));
      }
      return out;
    },

    getAnalystFields() {
      return ANALYST_FIELDS;
    },

    recordIdForPick(pickId) {
      return pickedRecordId(pickId);
    },

    pickById(id, { center = true } = {}) {
      if (!_enabled || id == null) return false;
      return selectRecord(id, { center });
    },

    isSelected(id) {
      return id != null && _selectedId === String(id);
    },

    clearSelection(id) {
      if (id != null && _selectedId !== String(id)) return false;
      if (_selectedId === null) return false;
      const prev = _selectedId;
      _selectedId = null;
      closeCard?.({ layerId: MPG_WEATHER_SOIL_LAYER_ID, id: prev });
      rebuildPoints();
      return true;
    },
  };

  return layer;
}
