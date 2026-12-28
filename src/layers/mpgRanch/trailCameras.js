import { msg } from '../../i18n/marker.js';
import { fromDegrees } from '../../geo/ellipsoid.js';
import { inputFor } from '../../input/dispatcher.js';
import { hexColor } from '../../render/color.js';
import { drawOf, findCamera, findFrame } from '../../render/rendererOf.js';

export const MPG_TRAIL_CAMERAS_LAYER_ID = 'mpg-trail-cameras';
const PICK_PREFIX = 'mpg-cam:';

export const SPECIES_GROUPS = Object.freeze([
  'all',
  'elk',
  'deer',
  'bear',
  'predator',
]);

export const SPECIES_COLORS = Object.freeze({
  elk: '#f59e0b',
  deer: '#38bdf8',
  bear: '#ef4444',
  predator: '#c084fc',
  other: '#94a3b8',
});

const SPECIES_LABELS = Object.freeze({
  all: 'All',
  elk: 'Elk',
  deer: 'Deer',
  bear: 'Bear',
  predator: 'Predator',
  other: 'Other',
});

const ANALYST_FIELDS = Object.freeze([
  'id',
  'name',
  'lat',
  'lon',
  'elevationM',
  'habitat',
  'cameraYearStart',
  'totalDetections',
  'latestTimestamp',
  'latestSpecies',
  'speciesGroup',
  'recentSpecies',
  'detectionsByYear',
  'h3Index',
  'notes',
]);

const OUTLINE_IDLE = hexColor('#0b1420', 0.9);
const OUTLINE_SELECTED = hexColor('#ffffff', 1);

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

function normalizeSpeciesGroup(group) {
  return Object.hasOwn(SPECIES_COLORS, group) ? group : 'other';
}

function normalizeSpeciesFilter(value, fallback) {
  if (value === undefined) return fallback;
  const candidate = String(value ?? '').toLowerCase();
  return SPECIES_GROUPS.includes(candidate) ? candidate : null;
}

function pointPixelSize(record, selected) {
  const detections = Number.isFinite(record.totalDetections)
    ? Math.max(0, record.totalDetections)
    : 0;
  const base = Math.round(9 + Math.min(4, Math.log10(1 + detections)));
  return selected ? base + 5 : base;
}

function toCardRecord(record) {
  return {
    id: record.id,
    name: record.name,
    lat: record.lat,
    lon: record.lon,
    elevationM: record.elevationM ?? null,
    habitat: record.habitat ?? null,
    cameraYearStart: record.cameraYearStart ?? null,
    totalDetections: record.totalDetections ?? 0,
    latestTimestamp: record.latestTimestamp ?? null,
    latestSpecies: record.latestSpecies ?? null,
    speciesGroup: normalizeSpeciesGroup(record.speciesGroup),
    recentSpecies: Array.isArray(record.recentSpecies)
      ? [...record.recentSpecies]
      : [],
    detectionsByYear:
      record.detectionsByYear && typeof record.detectionsByYear === 'object'
        ? { ...record.detectionsByYear }
        : {},
    h3Index: record.h3Index ?? null,
    notes: record.notes ?? null,
  };
}

/**
 * MPG Ranch trail camera network layer: draws camera sites colour-coded by
 * primary species group, with species filter chips and Context card selection.
 */
export function createMpgTrailCamerasLayer({
  source,
  picking = null,
  pointer = null,
  input = (viewer) => inputFor(viewer),
  openCard = null,
  closeCard = null,
} = {}) {
  if (typeof source?.getSnapshot !== 'function') {
    throw new TypeError('MPG Trail Cameras layer requires a snapshot source');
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
  let _species = 'all';
  let _selectedId = null;

  const notifyRow = () => _panel?.invalidate();
  const requestRender = () => {
    if (_viewer) findFrame(_viewer)?.requestRender(MPG_TRAIL_CAMERAS_LAYER_ID);
  };

  function isRecordVisible(record) {
    if (!record) return false;
    if (_species === 'all') return true;
    return normalizeSpeciesGroup(record.speciesGroup) === _species;
  }

  function rebuildPoints() {
    if (!_points) return;
    const items = [];
    for (const record of _records.values()) {
      if (!isRecordVisible(record)) continue;
      const selected = record.id === _selectedId;
      const group = normalizeSpeciesGroup(record.speciesGroup);
      items.push({
        id: `${PICK_PREFIX}${record.id}`,
        pos: fromDegrees(record.lon, record.lat),
        height: 'clampGround',
        pixelSize: pointPixelSize(record, selected),
        color: hexColor(SPECIES_COLORS[group], selected ? 1 : 0.92),
        outlineColor: selected ? OUTLINE_SELECTED : OUTLINE_IDLE,
        outlineWidth: selected ? 3 : 1.5,
        disableDepthTest: Number.POSITIVE_INFINITY,
        meta: {
          layerId: MPG_TRAIL_CAMERAS_LAYER_ID,
          recordId: record.id,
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
      layerId: MPG_TRAIL_CAMERAS_LAYER_ID,
      id: record.id,
      label: record.name || record.id,
      lat: record.lat,
      lon: record.lon,
      record: toCardRecord(record),
    });
  }

  function selectRecord(id, { center = false } = {}) {
    const record = _records.get(String(id));
    if (!record || !isRecordVisible(record)) return false;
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
          radius: 900,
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
    const record = _records.get(id);
    return isRecordVisible(record) ? id : null;
  }

  function installClickHandler() {
    if (_clickUnsubscribe || !_viewer) return;
    picking?.registerPickOwner?.(
      MPG_TRAIL_CAMERAS_LAYER_ID,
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
        picking?.isOwnedByOtherLayer?.(MPG_TRAIL_CAMERAS_LAYER_ID, pickId)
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
    picking?.unregisterPickOwner?.(MPG_TRAIL_CAMERAS_LAYER_ID);
  }

  const layer = {
    id: MPG_TRAIL_CAMERAS_LAYER_ID,
    name: 'Trail Camera Network',
    icon: '📷',
    source: 'MPG Ranch BigQuery',
    updateInterval: 300_000,

    init(viewer, { panel = null } = {}) {
      if (_viewer) {
        throw new Error('MPG Trail Cameras layer is already initialized');
      }
      _viewer = viewer;
      _panel = panel;
      _points = drawOf(viewer).points({
        id: `${MPG_TRAIL_CAMERAS_LAYER_ID}:${instanceId}:points`,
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
          datasets: ['trailCameras'],
          signal: request.signal,
        });
        if (request.signal.aborted || _request !== request || !_enabled) {
          return false;
        }
        const rows = Array.isArray(snapshot?.datasets?.trailCameras)
          ? snapshot.datasets.trailCameras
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
            speciesGroup: normalizeSpeciesGroup(row.speciesGroup),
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
        if (_selectedId && !isRecordVisible(_records.get(_selectedId))) {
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
        _lastError = error?.message || msg('Trail camera feed unavailable');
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
      return { species: _species };
    },

    setParams(params = {}) {
      if (!params || typeof params !== 'object') return false;
      const nextSpecies = normalizeSpeciesFilter(params.species, _species);
      if (nextSpecies === null) return false;
      if (nextSpecies === _species) return true;
      _species = nextSpecies;
      if (_selectedId && !isRecordVisible(_records.get(_selectedId))) {
        layer.clearSelection();
      } else {
        rebuildPoints();
      }
      notifyRow();
      return true;
    },

    getMapSwatch() {
      return [
        { color: SPECIES_COLORS.elk, label: SPECIES_LABELS.elk },
        { color: SPECIES_COLORS.deer, label: SPECIES_LABELS.deer },
        { color: SPECIES_COLORS.bear, label: SPECIES_LABELS.bear },
        { color: SPECIES_COLORS.predator, label: SPECIES_LABELS.predator },
      ];
    },

    getRowControls() {
      const counts = { all: 0, elk: 0, deer: 0, bear: 0, predator: 0 };
      for (const record of _records.values()) {
        counts.all += 1;
        const group = normalizeSpeciesGroup(record.speciesGroup);
        if (Object.hasOwn(counts, group)) counts[group] += 1;
      }
      const chips = SPECIES_GROUPS.map((species) => ({
        id: `species-${species}`,
        label: SPECIES_LABELS[species],
        active: _species === species,
        params: { species },
        count: counts[species],
        ...(species !== 'all' ? { swatch: SPECIES_COLORS[species] } : {}),
      }));
      const info =
        _records.size > 0
          ? _species === 'all'
            ? `${counts.all} cameras · ${'colour-coded by primary wildlife detections'}`
            : `${counts[_species]} ${SPECIES_LABELS[_species].toLowerCase()} ${'cameras shown'}`
          : 'MPG Ranch wildlife camera trap array';
      return {
        chips,
        info,
        infoTitle: msg(
          'Trail cameras across MPG Ranch habitats colour-coded by primary species group. Click any camera for detection history.',
        ),
      };
    },

    getStats() {
      let count = 0;
      for (const record of _records.values()) {
        if (isRecordVisible(record)) count += 1;
      }
      return {
        count,
        total: _records.size,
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
        if (!isRecordVisible(record)) continue;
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
      closeCard?.({ layerId: MPG_TRAIL_CAMERAS_LAYER_ID, id: prev });
      rebuildPoints();
      return true;
    },
  };

  return layer;
}
