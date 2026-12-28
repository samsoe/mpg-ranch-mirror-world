import { msg } from '../../i18n/marker.js';
import { fromDegrees } from '../../geo/ellipsoid.js';
import { inputFor } from '../../input/dispatcher.js';
import { hexColor } from '../../render/color.js';
import { drawOf, findCamera, findFrame } from '../../render/rendererOf.js';

export const MPG_BOTANICAL_PLOTS_LAYER_ID = 'mpg-botanical-plots';
const PICK_PREFIX = 'mpg-plot:';
const OUTLINE_SUFFIX = ':outline';

export const PLOT_TREATMENTS = Object.freeze([
  'all',
  'restored',
  'control',
  'invasive-watch',
  'exclosure',
]);

export const TREATMENT_COLORS = Object.freeze({
  restored: '#22c55e',
  control: '#38bdf8',
  'invasive-watch': '#f97316',
  exclosure: '#a855f7',
});

const TREATMENT_LABELS = Object.freeze({
  all: 'All',
  restored: 'Restored',
  control: 'Control',
  'invasive-watch': 'Invasive watch',
  exclosure: 'Exclosure',
});

const ANALYST_FIELDS = Object.freeze([
  'id',
  'name',
  'treatment',
  'lat',
  'lon',
  'elevationM',
  'nativeCoverPct',
  'invasiveCoverPct',
  'shrubHeightCm',
  'dominantSpecies',
  'surveyYear',
  'h3Index',
  'notes',
]);

let nextInstanceId = 0;

function isValidPair(pair) {
  return (
    Array.isArray(pair) &&
    pair.length >= 2 &&
    Number.isFinite(pair[0]) &&
    Number.isFinite(pair[1]) &&
    pair[0] >= -180 &&
    pair[0] <= 180 &&
    pair[1] >= -90 &&
    pair[1] <= 90
  );
}

function isValidRing(ring) {
  return (
    Array.isArray(ring) &&
    ring.length >= 3 &&
    ring.every((pair) => isValidPair(pair))
  );
}

function normalizeTreatment(value) {
  return Object.hasOwn(TREATMENT_COLORS, value) ? value : 'control';
}

function normalizeTreatmentFilter(value, fallback) {
  if (value === undefined) return fallback;
  const candidate = String(value ?? '').toLowerCase();
  return PLOT_TREATMENTS.includes(candidate) ? candidate : null;
}

function closedRingEcef(ring) {
  const positions = ring.map(([lon, lat]) => fromDegrees(lon, lat));
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    positions.push(fromDegrees(first[0], first[1]));
  }
  return positions;
}

function toCardRecord(record) {
  return {
    id: record.id,
    name: record.name,
    treatment: normalizeTreatment(record.treatment),
    lat: record.lat,
    lon: record.lon,
    elevationM: record.elevationM ?? null,
    nativeCoverPct: record.nativeCoverPct ?? null,
    invasiveCoverPct: record.invasiveCoverPct ?? null,
    shrubHeightCm: record.shrubHeightCm ?? null,
    dominantSpecies: record.dominantSpecies ?? null,
    surveyYear: record.surveyYear ?? null,
    h3Index: record.h3Index ?? null,
    notes: record.notes ?? null,
  };
}

/**
 * MPG Ranch botanical & restoration plots layer: draws draped plot polygons
 * and crisp outlines colour-coded by restoration treatment, with treatment
 * filter chips and Context card selection.
 */
export function createMpgBotanicalPlotsLayer({
  source,
  picking = null,
  pointer = null,
  input = (viewer) => inputFor(viewer),
  openCard = null,
  closeCard = null,
} = {}) {
  if (typeof source?.getSnapshot !== 'function') {
    throw new TypeError('MPG Botanical Plots layer requires a snapshot source');
  }

  const instanceId = ++nextInstanceId;
  let _viewer = null;
  let _panel = null;
  let _shapes = null;
  let _lines = null;
  let _enabled = false;
  let _request = null;
  let _clickUnsubscribe = null;
  let _records = new Map();
  let _snapshot = null;
  let _lastError = null;
  let _treatment = 'all';
  let _selectedId = null;

  const notifyRow = () => _panel?.invalidate();
  const requestRender = () => {
    if (_viewer) {
      findFrame(_viewer)?.requestRender(MPG_BOTANICAL_PLOTS_LAYER_ID);
    }
  };

  function isRecordVisible(record) {
    if (!record) return false;
    if (_treatment === 'all') return true;
    return normalizeTreatment(record.treatment) === _treatment;
  }

  function rebuildGeometry() {
    if (!_shapes || !_lines) return;
    const shapeItems = [];
    const lineItems = [];
    for (const record of _records.values()) {
      if (!isRecordVisible(record)) continue;
      const selected = record.id === _selectedId;
      const treatment = normalizeTreatment(record.treatment);
      const colorHex = TREATMENT_COLORS[treatment];
      const meta = {
        layerId: MPG_BOTANICAL_PLOTS_LAYER_ID,
        recordId: record.id,
        treatment,
      };
      if (isValidRing(record.ring)) {
        shapeItems.push({
          id: `${PICK_PREFIX}${record.id}`,
          geometry: {
            kind: 'polygon',
            rings: [record.ring.map(([lon, lat]) => ({ lon, lat }))],
          },
          fill: hexColor(colorHex, selected ? 0.52 : 0.3),
          height: 'clampGround',
          clampTo: 'both',
          meta,
          show: true,
          pickable: true,
        });
        lineItems.push({
          id: `${PICK_PREFIX}${record.id}${OUTLINE_SUFFIX}`,
          positions: closedRingEcef(record.ring),
          widthPx: selected ? 3.2 : 1.8,
          mode: 'draped',
          clampTo: 'both',
          style: {
            kind: 'solid',
            color: hexColor(
              selected ? '#ffffff' : colorHex,
              selected ? 0.98 : 0.92,
            ),
          },
          meta,
          show: true,
          pickable: true,
        });
      }
    }
    _shapes.set(shapeItems);
    _lines.set(lineItems);
    requestRender();
  }

  function openSelectedCard(record) {
    if (!record || typeof openCard !== 'function') return;
    openCard({
      layerId: MPG_BOTANICAL_PLOTS_LAYER_ID,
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
    rebuildGeometry();
    openSelectedCard(record);
    if (center && _viewer) {
      findCamera(_viewer)?.flyToBounds?.(
        {
          center: fromDegrees(
            record.lon,
            record.lat,
            Number.isFinite(record.elevationM) ? record.elevationM : 0,
          ),
          radius: 750,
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
    let id = pickId.slice(PICK_PREFIX.length);
    if (id.endsWith(OUTLINE_SUFFIX)) {
      id = id.slice(0, -OUTLINE_SUFFIX.length);
    }
    const record = _records.get(id);
    return isRecordVisible(record) ? id : null;
  }

  function installClickHandler() {
    if (_clickUnsubscribe || !_viewer) return;
    picking?.registerPickOwner?.(
      MPG_BOTANICAL_PLOTS_LAYER_ID,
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
        picking?.isOwnedByOtherLayer?.(MPG_BOTANICAL_PLOTS_LAYER_ID, pickId)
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
    picking?.unregisterPickOwner?.(MPG_BOTANICAL_PLOTS_LAYER_ID);
  }

  const layer = {
    id: MPG_BOTANICAL_PLOTS_LAYER_ID,
    name: 'Botanical & Restoration Plots',
    icon: '🌿',
    source: 'MPG Ranch BigQuery',
    updateInterval: 0,

    init(viewer, { panel = null } = {}) {
      if (_viewer) {
        throw new Error('MPG Botanical Plots layer is already initialized');
      }
      _viewer = viewer;
      _panel = panel;
      const draw = drawOf(viewer);
      _shapes = draw.shapes({
        id: `${MPG_BOTANICAL_PLOTS_LAYER_ID}:${instanceId}:shapes`,
        clampTo: 'both',
        drawOrder: 0,
        show: false,
      });
      _lines = draw.lines({
        id: `${MPG_BOTANICAL_PLOTS_LAYER_ID}:${instanceId}:lines`,
        clampTo: 'both',
        drawOrder: 1,
        show: false,
      });
    },

    enable() {
      _enabled = true;
      if (_shapes) _shapes.show = true;
      if (_lines) _lines.show = true;
      installClickHandler();
      rebuildGeometry();
    },

    disable() {
      _enabled = false;
      _request?.abort();
      _request = null;
      if (_shapes) _shapes.show = false;
      if (_lines) _lines.show = false;
      removeClickHandler();
      layer.clearSelection();
      requestRender();
    },

    async update({ signal } = {}) {
      if (!_enabled || !_shapes || !_lines) return false;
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
          datasets: ['botanicalPlots'],
          signal: request.signal,
        });
        if (request.signal.aborted || _request !== request || !_enabled) {
          return false;
        }
        const rows = Array.isArray(snapshot?.datasets?.botanicalPlots)
          ? snapshot.datasets.botanicalPlots
          : [];
        const nextRecords = new Map();
        for (const row of rows) {
          if (
            !row ||
            row.id == null ||
            !Number.isFinite(Number(row.lat)) ||
            !Number.isFinite(Number(row.lon))
          ) {
            continue;
          }
          const id = String(row.id);
          nextRecords.set(id, {
            ...row,
            id,
            lat: Number(row.lat),
            lon: Number(row.lon),
            treatment: normalizeTreatment(row.treatment),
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
          rebuildGeometry();
          if (_selectedId) openSelectedCard(_records.get(_selectedId));
        }
        notifyRow();
        return true;
      } catch (error) {
        if (request.signal.aborted || _request !== request || !_enabled) {
          return false;
        }
        _lastError = error?.message || msg('Botanical plots feed unavailable');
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
      if (_shapes) {
        _shapes.dispose();
        _shapes = null;
      }
      if (_lines) {
        _lines.dispose();
        _lines = null;
      }
      _records = new Map();
      _snapshot = null;
      _lastError = null;
      _selectedId = null;
      _viewer = null;
      _panel = null;
    },

    getParams() {
      return { treatment: _treatment };
    },

    setParams(params = {}) {
      if (!params || typeof params !== 'object') return false;
      const nextTreatment = normalizeTreatmentFilter(
        params.treatment,
        _treatment,
      );
      if (nextTreatment === null) return false;
      if (nextTreatment === _treatment) return true;
      _treatment = nextTreatment;
      if (_selectedId && !isRecordVisible(_records.get(_selectedId))) {
        layer.clearSelection();
      } else {
        rebuildGeometry();
      }
      notifyRow();
      return true;
    },

    getMapSwatch() {
      return [
        { color: TREATMENT_COLORS.restored, label: TREATMENT_LABELS.restored },
        { color: TREATMENT_COLORS.control, label: TREATMENT_LABELS.control },
        {
          color: TREATMENT_COLORS['invasive-watch'],
          label: TREATMENT_LABELS['invasive-watch'],
        },
        {
          color: TREATMENT_COLORS.exclosure,
          label: TREATMENT_LABELS.exclosure,
        },
      ];
    },

    getRowControls() {
      const counts = {
        all: 0,
        restored: 0,
        control: 0,
        'invasive-watch': 0,
        exclosure: 0,
      };
      let visibleNativeSum = 0;
      let visibleNativeN = 0;
      let visibleInvasiveSum = 0;
      let visibleInvasiveN = 0;

      for (const record of _records.values()) {
        counts.all += 1;
        const treatment = normalizeTreatment(record.treatment);
        if (Object.hasOwn(counts, treatment)) counts[treatment] += 1;
        if (isRecordVisible(record)) {
          if (Number.isFinite(record.nativeCoverPct)) {
            visibleNativeSum += record.nativeCoverPct;
            visibleNativeN += 1;
          }
          if (Number.isFinite(record.invasiveCoverPct)) {
            visibleInvasiveSum += record.invasiveCoverPct;
            visibleInvasiveN += 1;
          }
        }
      }

      const chips = PLOT_TREATMENTS.map((treatment) => ({
        id: `treatment-${treatment}`,
        label: TREATMENT_LABELS[treatment],
        active: _treatment === treatment,
        params: { treatment },
        count: counts[treatment],
        ...(treatment !== 'all' ? { swatch: TREATMENT_COLORS[treatment] } : {}),
      }));

      const avgNative = visibleNativeN
        ? Math.round(visibleNativeSum / visibleNativeN)
        : null;
      const avgInvasive = visibleInvasiveN
        ? Math.round(visibleInvasiveSum / visibleInvasiveN)
        : null;
      const info =
        avgNative != null && avgInvasive != null
          ? `${'Mean cover'}: ${avgNative}% ${'native'} · ${avgInvasive}% ${'invasive'}`
          : 'Draped botanical & restoration monitoring plots';

      return {
        chips,
        info,
        infoTitle: msg(
          'Long-term botanical monitoring and restoration treatment plots draped on terrain. Click any polygon for native vs. invasive cover and dominant species.',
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
      closeCard?.({ layerId: MPG_BOTANICAL_PLOTS_LAYER_ID, id: prev });
      rebuildGeometry();
      return true;
    },
  };

  return layer;
}
