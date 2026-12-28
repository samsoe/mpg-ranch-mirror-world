import { msg } from '../../i18n/marker.js';
import { NO_IMAGERY_HOST } from '../../maps/imageryHost.js';
import { findFrame, findGlobe } from '../../render/rendererOf.js';

export const MPG_ODM_OVERLAY_LAYER_ID = 'mpg-odm-overlay';

const ZOOM_HINT_ABOVE_M = 60_000;
const DEFAULT_OPACITY = 82;

export const ODM_PRODUCTS = Object.freeze(['rgb', 'ndvi', 'ndre', 'chm']);

const PRODUCT_META = Object.freeze({
  rgb: Object.freeze({
    label: msg('RGB Ortho'),
    swatch: '#a3e635',
    tileOptions: Object.freeze({}),
    explanation: 'RGB Ortho: true-colour 3 cm drone orthomosaic',
  }),
  ndvi: Object.freeze({
    label: msg('NDVI'),
    swatch: '#22c55e',
    tileOptions: Object.freeze({ colormap: 'rdylgn', rescale: '-0.2,0.9' }),
    explanation: msg(
      'NDVI: green biomass & photosynthetic vigour from (NIR − Red) / (NIR + Red)',
    ),
  }),
  ndre: Object.freeze({
    label: msg('NDRE Red Edge'),
    swatch: '#10b981',
    tileOptions: Object.freeze({ colormap: 'ylgn', rescale: '0,0.7' }),
    explanation: msg(
      'NDRE Red Edge: penetrates dense canopy to flag early plant stress before NDVI drops',
    ),
  }),
  chm: Object.freeze({
    label: msg('CHM Canopy Height'),
    swatch: '#14b8a6',
    tileOptions: Object.freeze({ colormap: 'viridis', rescale: '0,25' }),
    explanation: msg(
      'CHM (DSM − DTM): plant & canopy height above bare ground in metres',
    ),
  }),
});

function normalizeProduct(value, fallback) {
  if (value === undefined) return fallback;
  const candidate = String(value ?? '').toLowerCase();
  return ODM_PRODUCTS.includes(candidate) ? candidate : null;
}

function normalizeOpacity(value, fallback) {
  if (value === undefined) return fallback;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

function flightChipLabel(item) {
  if (typeof item?.date === 'string' && item.date.length >= 7) {
    return item.date.slice(0, 7);
  }
  return String(item?.title || item?.id || '');
}

/**
 * MPG Ranch ODM drone imagery overlay (RGB, NDVI, NDRE Red Edge, CHM) served
 * via TiTiler XYZ tiles and draped onto the globe or 3D tileset.
 */
export function createMpgOdmOverlayLayer({ source, globeOf = findGlobe } = {}) {
  if (
    typeof source?.searchItems !== 'function' ||
    typeof source?.getTileTemplate !== 'function'
  ) {
    throw new TypeError(
      'MPG ODM Overlay layer requires a TiTiler source with searchItems and getTileTemplate',
    );
  }

  let viewer = null;
  let panel = null;
  let mapStack = null;
  let unsubscribeMap = null;
  let enabled = false;
  let surface = 'none';
  let owned = null;
  let activeSpecKey = null;
  let request = null;
  let items = [];
  let lastError = null;
  let lastUpdate = null;

  let product = 'rgb';
  let flightId = null;
  let opacity = DEFAULT_OPACITY;

  const notifyRow = () => panel?.invalidate();
  const requestRender = () => {
    if (viewer) findFrame(viewer)?.requestRender(MPG_ODM_OVERLAY_LAYER_ID);
  };

  function activeItem() {
    if (!items.length) return null;
    if (flightId) {
      const match = items.find((item) => item.id === flightId);
      if (match) return match;
    }
    return items[0];
  }

  function drapeSurface() {
    const recorded = mapStack?.getDrapeSurface?.();
    if (recorded) return recorded;
    return globeOf(viewer)?.isGlobeVisible?.() === true ? 'globe' : 'none';
  }

  function toGeoRect(bbox) {
    if (Array.isArray(bbox) && bbox.length === 4) {
      const [west, south, east, north] = bbox.map(Number);
      if ([west, south, east, north].every(Number.isFinite)) {
        return { west, south, east, north };
      }
      return null;
    }
    if (bbox && typeof bbox === 'object') {
      const west = Number(bbox.west);
      const south = Number(bbox.south);
      const east = Number(bbox.east);
      const north = Number(bbox.north);
      if ([west, south, east, north].every(Number.isFinite)) {
        return { west, south, east, north };
      }
    }
    return null;
  }

  function buildImagerySpec(item) {
    const meta = PRODUCT_META[product];
    const url = source.getTileTemplate(item.id, product, meta.tileOptions);
    const crs = item.crs || 'EPSG:32612';
    const datum = item.verticalDatum || 'NAVD88';
    const rectangle = toGeoRect(item.bbox);
    return {
      key: `${item.id}|${product}|${url}`,
      spec: {
        kind: 'xyz',
        url,
        tiling: 'webMercator',
        ...(rectangle ? { rectangle } : {}),
        minLevel: 11,
        maxLevel: 20,
        credit: {
          text: `MPG Ranch ODM · ${item.title || item.id} (${product.toUpperCase()} · ${crs} / ${datum})`,
        },
      },
    };
  }

  function sync() {
    if (!viewer) return;
    surface = enabled ? drapeSurface() : 'none';
    if (!enabled) {
      owned?.remove();
      owned = null;
      activeSpecKey = null;
      requestRender();
      return;
    }
    const item = activeItem();
    if (!item) {
      owned?.remove();
      owned = null;
      activeSpecKey = null;
      return;
    }
    const built = buildImagerySpec(item);
    if (owned && activeSpecKey === built.key) {
      owned.alpha = opacity / 100;
      requestRender();
      return;
    }
    owned?.remove();
    owned = globeOf(viewer)?.imagery.add(built.spec) ?? null;
    if (owned) {
      owned.alpha = opacity / 100;
      activeSpecKey = built.key;
    } else {
      activeSpecKey = null;
    }
    requestRender();
  }

  const layer = {
    id: MPG_ODM_OVERLAY_LAYER_ID,
    name: 'ODM Drone Imagery (NDVI / CHM)',
    icon: '🛰',
    source: 'MPG Ranch ODM / TiTiler',
    what: msg(
      'High-resolution drone orthomosaics, NDVI/NDRE vigour & canopy height',
    ),
    zoomHint: 'Over MPG Ranch · zoom in to inspect 3 cm imagery',
    zoomHintAboveM: ZOOM_HINT_ABOVE_M,
    updateInterval: 0,

    init(nextViewer, { panel: nextPanel = null } = {}) {
      viewer = nextViewer;
      panel = nextPanel;
    },

    attachMapStackController(controller) {
      unsubscribeMap?.();
      unsubscribeMap = null;
      mapStack = controller || null;
      const off = controller?.subscribe?.(() => {
        if (enabled) {
          sync();
          notifyRow();
        }
      });
      unsubscribeMap = typeof off === 'function' ? off : null;
    },

    enable() {
      enabled = true;
      sync();
    },

    disable() {
      enabled = false;
      request?.abort();
      request = null;
      sync();
    },

    async update({ signal } = {}) {
      if (!enabled) return false;
      request?.abort();
      const nextRequest = new AbortController();
      request = nextRequest;
      const onAbort = () => nextRequest.abort();
      if (signal) {
        if (signal.aborted) nextRequest.abort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        const result = await source.searchItems({
          product,
          signal: nextRequest.signal,
        });
        if (nextRequest.signal.aborted || request !== nextRequest || !enabled) {
          return false;
        }
        items = Array.isArray(result?.items)
          ? result.items.filter((item) => item && item.id)
          : [];
        if (!flightId || !items.some((item) => item.id === flightId)) {
          flightId = items[0]?.id ?? null;
        }
        lastUpdate = Date.now();
        lastError = null;
        sync();
        notifyRow();
        return true;
      } catch (error) {
        if (nextRequest.signal.aborted || request !== nextRequest || !enabled) {
          return false;
        }
        lastError = error?.message || msg('ODM drone imagery unavailable');
        notifyRow();
        return false;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        if (request === nextRequest) request = null;
      }
    },

    getParams() {
      return {
        product,
        flightId: activeItem()?.id ?? flightId,
        opacity,
      };
    },

    setParams(params = {}) {
      if (!params || typeof params !== 'object') return false;
      const nextProduct = normalizeProduct(params.product, product);
      if (nextProduct === null) return false;
      const nextOpacity = normalizeOpacity(params.opacity, opacity);
      if (nextOpacity === null) return false;

      let nextFlightId = flightId;
      if (params.flightId !== undefined) {
        if (params.flightId === null || params.flightId === '') {
          nextFlightId = items[0]?.id ?? null;
        } else {
          const requestedId = String(params.flightId);
          if (items.length && !items.some((item) => item.id === requestedId)) {
            return false;
          }
          nextFlightId = requestedId;
        }
      }

      const tileChanged = nextProduct !== product || nextFlightId !== flightId;
      const opacityChanged = nextOpacity !== opacity;
      if (!tileChanged && !opacityChanged) return true;

      product = nextProduct;
      flightId = nextFlightId;
      opacity = nextOpacity;

      if (enabled) {
        if (!tileChanged && owned) {
          owned.alpha = opacity / 100;
          requestRender();
        } else {
          sync();
        }
      }
      notifyRow();
      return true;
    },

    getMapSwatch() {
      const meta = PRODUCT_META[product];
      return [{ color: meta.swatch, label: meta.label }];
    },

    getRowControls() {
      const current = activeItem();
      const productChips = ODM_PRODUCTS.map((id) => ({
        id: `product-${id}`,
        group: 'Band',
        label: PRODUCT_META[id].label,
        active: product === id,
        params: { product: id },
        swatch: PRODUCT_META[id].swatch,
      }));
      const flightChips = items.map((item) => ({
        id: `flight-${item.id}`,
        group: 'Flight',
        label: flightChipLabel(item),
        title: item.title || item.id,
        active: current?.id === item.id,
        params: { flightId: item.id },
      }));

      const gcpBadge =
        current?.gcpVerified === false ? 'Unverified GCPs' : 'GCP-verified';
      const crs = current?.crs || 'EPSG:32612';
      const datum = current?.verticalDatum || 'NAVD88';
      const meta = PRODUCT_META[product];
      const info = `${gcpBadge} · ${crs} / ${datum} · ${meta.explanation}`;
      const gsdText = Number.isFinite(current?.gsdCm)
        ? `${current.gsdCm} cm GSD`
        : '3 cm GSD';
      const infoTitle = current
        ? `${current.title || current.id} (${gsdText}, ${crs} / ${datum}). ${meta.explanation}`
        : `${crs} / ${datum}. ${meta.explanation}`;

      return {
        chips: [...productChips, ...flightChips],
        slider: {
          id: 'opacity',
          label: msg('Opacity'),
          ariaLabel: msg('ODM imagery opacity'),
          min: 0,
          max: 100,
          step: 1,
          value: opacity,
          valueText: `${opacity}%`,
          previewText: (value) => `${Math.round(Number(value))}%`,
          params: (value) => ({ opacity: Math.round(Number(value)) }),
        },
        info,
        infoTitle,
      };
    },

    async samplePoint({ lon, lat, signal } = {}) {
      const current = activeItem();
      if (!current || typeof source.samplePoint !== 'function') return null;
      return source.samplePoint(current.id, product, { lon, lat, signal });
    },

    getStats() {
      if (enabled && !unsubscribeMap) surface = drapeSurface();
      if (enabled && !owned && activeItem()) sync();
      return {
        count: enabled && activeItem() ? 1 : 0,
        lastUpdate,
        error:
          lastError || (enabled && surface === 'none' ? NO_IMAGERY_HOST : null),
      };
    },

    diagnostics() {
      return {
        host: surface,
        ownedCount: owned ? 1 : 0,
        product,
        flightId: activeItem()?.id ?? flightId,
        opacity,
      };
    },

    destroy() {
      enabled = false;
      request?.abort();
      request = null;
      owned?.remove();
      owned = null;
      activeSpecKey = null;
      unsubscribeMap?.();
      unsubscribeMap = null;
      mapStack = null;
      viewer = null;
      panel = null;
      surface = 'none';
      items = [];
      lastError = null;
    },
  };

  return layer;
}
