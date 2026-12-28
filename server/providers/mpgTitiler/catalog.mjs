/**
 * Server-side STAC/COG catalog for MPG Ranch Mavic 3M OpenDroneMap flights.
 * All flights are annually GCP-verified and locked to EPSG:32612 / NAVD88 at
 * 1.3 cm GSD inside MPG_RANCH_BOUNDS. Clients reference items strictly by
 * catalog itemId + product; raw COG URLs are resolved only on the server and
 * verified against MPG_COG_ALLOWED_PREFIXES.
 */
import { MPG_ODM_PRODUCTS } from '../../../src/layers/mpgImagery/source.js';
import { MPG_RANCH_BOUNDS } from '../../../src/layers/mpgRanch/records.js';

const DEFAULT_COG_BASE_URL = 'https://storage.googleapis.com/mpg-ranch-odm';
const DEFAULT_ALLOWED_PREFIXES = Object.freeze([
  'https://storage.googleapis.com/mpg-ranch-odm/',
  'gs://mpg-ranch-odm/',
]);

export const PRODUCT_METADATA = Object.freeze({
  rgb: Object.freeze({
    title: 'RGB Orthomosaic',
    bandCount: 3,
    dtype: 'uint8',
    units: 'reflectance',
    min: 0,
    max: 255,
    mean: 118,
    std: 36,
    defaultColormap: null,
  }),
  ndvi: Object.freeze({
    title: 'Normalized Difference Vegetation Index (NDVI)',
    bandCount: 1,
    dtype: 'float32',
    units: 'index',
    min: -0.1,
    max: 0.9,
    mean: 0.52,
    std: 0.16,
    defaultColormap: 'rdylgn',
  }),
  ndre: Object.freeze({
    title: 'Normalized Difference Red Edge (NDRE)',
    bandCount: 1,
    dtype: 'float32',
    units: 'index',
    min: 0.05,
    max: 0.78,
    mean: 0.41,
    std: 0.13,
    defaultColormap: 'viridis',
  }),
  chm: Object.freeze({
    title: 'Canopy Height Model (CHM)',
    bandCount: 1,
    dtype: 'float32',
    units: 'm',
    min: 0,
    max: 26,
    mean: 4.8,
    std: 5.4,
    defaultColormap: 'terrain',
  }),
});

const RAW_FLIGHTS = Object.freeze([
  Object.freeze({
    id: 'mpg-2023-06-spring',
    title: 'MPG Ranch Spring Peak Greenup (Mavic 3M ODM)',
    datetime: '2023-06-14T16:30:00Z',
    season: 'spring',
    sensor: 'DJI Mavic 3 Multispectral',
    pipeline: 'OpenDroneMap',
    crs: 'EPSG:32612',
    verticalDatum: 'NAVD88',
    gsdCm: 1.3,
    gcpVerified: true,
    gcpCount: 24,
    rmseCm: 1.8,
    bbox: Object.freeze([-114.065, 46.674, -113.984, 46.736]),
    products: MPG_ODM_PRODUCTS,
    pathPrefix: '2023-06-spring',
  }),
  Object.freeze({
    id: 'mpg-2024-08-summer',
    title: 'MPG Ranch Late Summer Senescence (Mavic 3M ODM)',
    datetime: '2024-08-21T17:15:00Z',
    season: 'summer',
    sensor: 'DJI Mavic 3 Multispectral',
    pipeline: 'OpenDroneMap',
    crs: 'EPSG:32612',
    verticalDatum: 'NAVD88',
    gsdCm: 1.3,
    gcpVerified: true,
    gcpCount: 26,
    rmseCm: 1.6,
    bbox: Object.freeze([-114.066, 46.672, -113.983, 46.738]),
    products: MPG_ODM_PRODUCTS,
    pathPrefix: '2024-08-summer',
  }),
  Object.freeze({
    id: 'mpg-2025-05-snowmelt',
    title: 'MPG Ranch Spring Snowmelt & Runoff (Mavic 3M ODM)',
    datetime: '2025-05-11T16:00:00Z',
    season: 'snowmelt',
    sensor: 'DJI Mavic 3 Multispectral',
    pipeline: 'OpenDroneMap',
    crs: 'EPSG:32612',
    verticalDatum: 'NAVD88',
    gsdCm: 1.3,
    gcpVerified: true,
    gcpCount: 28,
    rmseCm: 1.4,
    bbox: Object.freeze([-114.064, 46.675, -113.985, 46.735]),
    products: MPG_ODM_PRODUCTS,
    pathPrefix: '2025-05-snowmelt',
  }),
]);

/** Parse comma- or whitespace-separated allowed COG URL prefixes from env. */
export function parseAllowedCogPrefixes(env = process.env) {
  const raw = String(env?.MPG_COG_ALLOWED_PREFIXES ?? '').trim();
  if (!raw) return [...DEFAULT_ALLOWED_PREFIXES];
  return raw
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Strictly verify that a resolved server-side COG URL matches one of the
 * configured allowed prefixes without path traversal, credentials, or host
 * confusion.
 */
export function isAllowedCogUrl(cogUrl, allowedPrefixes) {
  if (typeof cogUrl !== 'string' || !cogUrl.trim()) return false;
  if (/[\r\n\0\\]/.test(cogUrl)) return false;
  if (!Array.isArray(allowedPrefixes) || !allowedPrefixes.length) return false;

  let parsed;
  try {
    parsed = new URL(cogUrl);
  } catch {
    return false;
  }
  if (!['https:', 'http:', 'gs:', 's3:'].includes(parsed.protocol))
    return false;
  if (parsed.username || parsed.password) return false;
  const decodedPath = decodeURIComponent(parsed.pathname);
  if (decodedPath.split('/').includes('..')) return false;

  const normalizedTarget = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  for (const prefix of allowedPrefixes) {
    let parsedPrefix;
    try {
      parsedPrefix = new URL(prefix);
    } catch {
      continue;
    }
    if (
      parsedPrefix.protocol !== parsed.protocol ||
      parsedPrefix.host !== parsed.host
    ) {
      continue;
    }
    const basePrefix = `${parsedPrefix.protocol}//${parsedPrefix.host}${parsedPrefix.pathname}`;
    const boundary = basePrefix.endsWith('/') ? basePrefix : `${basePrefix}/`;
    if (
      normalizedTarget === basePrefix ||
      normalizedTarget.startsWith(boundary)
    )
      return true;
  }
  return false;
}

/** Return the list of catalog items with server-resolved COG asset URLs. */
export function getCatalogItems(env = process.env) {
  const baseUrl = String(env?.MPG_COG_BASE_URL ?? DEFAULT_COG_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  return RAW_FLIGHTS.map((flight) => {
    const assets = {};
    for (const product of flight.products) {
      assets[product] = {
        ...PRODUCT_METADATA[product],
        href: `${baseUrl}/${flight.pathPrefix}/${product}.cog.tif`,
      };
    }
    return {
      ...flight,
      bbox: [...flight.bbox],
      products: [...flight.products],
      assets,
    };
  });
}

/** Strip raw server COG hrefs when returning STAC items to the client. */
export function serializePublicCatalogItem(item) {
  const productsMeta = {};
  for (const product of item.products) {
    const { href: _href, ...meta } = item.assets[product];
    productsMeta[product] = meta;
  }
  return {
    id: item.id,
    title: item.title,
    datetime: item.datetime,
    season: item.season,
    sensor: item.sensor,
    pipeline: item.pipeline,
    crs: item.crs,
    verticalDatum: item.verticalDatum,
    gsdCm: item.gsdCm,
    gcpVerified: item.gcpVerified,
    gcpCount: item.gcpCount,
    rmseCm: item.rmseCm,
    bbox: [...item.bbox],
    products: [...item.products],
    productMetadata: productsMeta,
  };
}

/** Resolve one catalog item + product to its server-side COG URL and metadata. */
export function resolveCatalogAsset(itemId, product, env = process.env) {
  const items = getCatalogItems(env);
  const item = items.find((entry) => entry.id === itemId);
  if (!item) return null;
  const cleanProduct = String(product ?? '')
    .trim()
    .toLowerCase();
  const asset = item.assets[cleanProduct];
  if (!asset) return null;
  return {
    item,
    product: cleanProduct,
    cogUrl: asset.href,
    meta: PRODUCT_METADATA[cleanProduct],
  };
}

function bboxesIntersect(a, b) {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function matchesDatetime(itemIso, filter) {
  if (!filter) return true;
  const itemMs = Date.parse(itemIso);
  if (!Number.isFinite(itemMs)) return false;
  if (filter.includes('/')) {
    const [startRaw, endRaw] = filter.split('/');
    if (startRaw && startRaw !== '..') {
      const startMs = Date.parse(startRaw);
      if (Number.isFinite(startMs) && itemMs < startMs) return false;
    }
    if (endRaw && endRaw !== '..') {
      const endMs = Date.parse(endRaw);
      if (Number.isFinite(endMs) && itemMs > endMs) return false;
    }
    return true;
  }
  if (/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(filter)) {
    return itemIso.startsWith(filter);
  }
  const exactMs = Date.parse(filter);
  return Number.isFinite(exactMs)
    ? Math.abs(itemMs - exactMs) < 86_400_000
    : false;
}

/** Filter catalog items by optional bbox, datetime, and product criteria. */
export function filterCatalogItems(items, { bbox, datetime, product } = {}) {
  return items.filter((item) => {
    if (product && !item.products.includes(product)) return false;
    if (bbox && !bboxesIntersect(item.bbox, bbox)) return false;
    if (datetime && !matchesDatetime(item.datetime, datetime)) return false;
    return true;
  });
}

/**
 * Deterministic spatial elevation & ecological raster model over MPG Ranch
 * (Bitterroot Valley floodplain ~975 m on the west climbing to Mount Baldy
 * ~1,860 m on the east/northeast). Shared by the offline PNG tile renderer
 * and the /point/:itemId/:product sampler so tile colors and sampled values
 * match exactly.
 */
export function evaluateRanchField(lon, lat, item, product) {
  const [west, south, east, north] = item.bbox;
  const u = Math.min(1, Math.max(0, (lon - west) / (east - west)));
  const v = Math.min(1, Math.max(0, (lat - south) / (north - south)));

  // Smooth elevation gradient from Bitterroot River (u=0) up to Mount Baldy (u~0.95, v~0.72)
  const baldyDist = Math.hypot((u - 0.94) * 1.1, (v - 0.72) * 1.2);
  const slopeFactor = Math.min(1, u * 2.8);
  const ridge = Math.exp(-baldyDist * baldyDist * 3.0) * 310 * slopeFactor;
  const draws =
    (Math.sin(v * Math.PI * 5.2 + u * 2.4) * 34 +
      Math.cos(u * Math.PI * 6.0 - v * 3.1) * 20) *
    slopeFactor;
  const elevationM = Number(
    Math.min(
      1865,
      Math.max(972, 976 + Math.pow(u, 1.35) * 630 + ridge + draws),
    ).toFixed(1),
  );

  // Riparian wetness near Bitterroot River (west side) and draw bottoms
  const riparian = Math.exp(-Math.pow(u / 0.17, 2));
  const drawMoisture = Math.max(0, -Math.sin(v * Math.PI * 5.2 + u * 2.4));
  const patchNoise =
    0.5 * Math.sin(u * 19.5 + v * 14.3) +
    0.35 * Math.cos(u * 31.0 - v * 27.0) +
    0.15 * Math.sin((u + v) * 47.0);

  const season = item.season || 'spring';
  const snowMask =
    season === 'snowmelt'
      ? Math.max(0, Math.min(1, (elevationM - 1610) / 180 + patchNoise * 0.15))
      : 0;

  if (product === 'ndvi') {
    const seasonShift =
      season === 'spring' ? 0.11 : season === 'summer' ? -0.1 : -0.02;
    const base =
      0.39 +
      riparian * 0.34 +
      drawMoisture * 0.14 +
      (u > 0.45 && u < 0.85 ? 0.1 : 0) -
      Math.max(0, (elevationM - 1720) / 500) * 0.25 +
      seasonShift +
      patchNoise * 0.07 -
      snowMask * 0.42;
    const value = Number(Math.min(0.89, Math.max(-0.08, base)).toFixed(3));
    return { value, units: 'index', elevationM };
  }

  if (product === 'ndre') {
    const seasonShift =
      season === 'spring' ? 0.08 : season === 'summer' ? -0.07 : -0.01;
    const base =
      0.3 +
      riparian * 0.26 +
      drawMoisture * 0.11 +
      (u > 0.4 && u < 0.82 ? 0.08 : 0) -
      Math.max(0, (elevationM - 1710) / 550) * 0.18 +
      seasonShift +
      patchNoise * 0.055 -
      snowMask * 0.3;
    const value = Number(Math.min(0.76, Math.max(0.05, base)).toFixed(3));
    return { value, units: 'index', elevationM };
  }

  if (product === 'chm') {
    // Tall cottonwoods along Bitterroot floodplain + Douglas-fir in mid-upper draws,
    // low bunchgrass/sagebrush on open benches and exposed Baldy summit bald.
    const riparianCanopy = riparian * (14 + patchNoise * 4.5);
    const montaneForest =
      u > 0.42 && u < 0.88
        ? (0.55 + drawMoisture * 0.45) *
          Math.sin(((u - 0.42) / 0.46) * Math.PI) *
          (15.5 + patchNoise * 4.0)
        : 0;
    const shrubBase = 0.6 + Math.max(0, patchNoise) * 1.1;
    const summitOpen = Math.max(0, 1 - Math.max(0, (elevationM - 1740) / 110));
    const heightM = Math.max(
      0,
      Math.min(25.5, (shrubBase + riparianCanopy + montaneForest) * summitOpen),
    );
    return { value: Number(heightM.toFixed(2)), units: 'm', elevationM };
  }

  // RGB reflectance tuple [r, g, b] in 0..255
  const ndviProxy =
    0.42 +
    riparian * 0.34 +
    drawMoisture * 0.13 +
    (season === 'spring' ? 0.1 : season === 'summer' ? -0.11 : -0.02) +
    patchNoise * 0.06;
  const veg = Math.min(1, Math.max(0, ndviProxy));
  let r = Math.round(
    148 - veg * 86 + (elevationM - 980) * 0.025 + patchNoise * 12,
  );
  let g = Math.round(134 - (1 - veg) * 26 + riparian * 28 + patchNoise * 10);
  let b = Math.round(
    92 - veg * 42 + (elevationM - 980) * 0.018 + patchNoise * 8,
  );
  if (snowMask > 0.05) {
    r = Math.round(r * (1 - snowMask) + 236 * snowMask);
    g = Math.round(g * (1 - snowMask) + 241 * snowMask);
    b = Math.round(b * (1 - snowMask) + 247 * snowMask);
  }
  const clamp = (c) => Math.min(255, Math.max(0, c));
  return {
    value: [clamp(r), clamp(g), clamp(b)],
    units: 'reflectance',
    elevationM,
  };
}

export { DEFAULT_ALLOWED_PREFIXES, MPG_RANCH_BOUNDS };
