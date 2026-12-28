/**
 * Vite dev/preview middleware plugin for MPG Ranch Mavic 3M ODM Cloud-Optimized
 * GeoTIFF imagery (/api/mpg/titiler/*).
 *
 * Security:
 * - Never accepts raw client COG URLs (any `url`, `cog`, `src`, or `href` query
 *   param is rejected with 400).
 * - Resolves items strictly from the server-side catalog and verifies resolved
 *   COG URLs against MPG_COG_ALLOWED_PREFIXES before proxying to MPG_TITILER_URL.
 * - Offline fixture mode generates valid 256x256 RGBA PNG tiles via node:zlib
 *   with geographically coherent ranch gradients and 204 outside the item bbox.
 */
import { deflateSync } from 'node:zlib';
import { MPG_ODM_PRODUCTS } from '../../src/layers/mpgImagery/source.js';
import { createBoundedCache } from './common/boundedCache.js';
import {
  coalesceProxyRequest,
  readResponseBytesCapped,
  readResponseJsonCapped,
} from './common/http.js';
import { clientKey, makeRateLimiter } from './common/rate-limit.js';
import { admitSameSiteKeyless } from './common/same-site.js';
import {
  evaluateRanchField,
  filterCatalogItems,
  getCatalogItems,
  isAllowedCogUrl,
  MPG_RANCH_BOUNDS,
  parseAllowedCogPrefixes,
  resolveCatalogAsset,
  serializePublicCatalogItem,
} from './mpgTitiler/catalog.mjs';

const ROUTE = '/api/mpg/titiler';
const TILE_SIZE = 256;
const INFO_TTL_MS = 600_000;
const TILE_CACHE_MAX = 128;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_TILE_BYTES = 4 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 15_000;

const PRODUCT_SET = new Set(MPG_ODM_PRODUCTS);
const FORBIDDEN_URL_PARAMS = ['url', 'cog', 'src', 'href'];
const COLORMAP_RE = /^[a-z0-9_-]{1,32}$/i;
const RESCALE_RE = /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/;
const INFO_PATH_RE = /^\/info\/([^/]+)\/([^/]+)$/;
const POINT_PATH_RE = /^\/point\/([^/]+)\/([^/]+)$/;
const TILE_PATH_RE =
  /^\/tiles\/([^/]+)\/([^/]+)\/(\d{1,2})\/(\d+)\/(\d+)\.png$/;

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

// Standard IEEE 802.3 CRC32 lookup table for PNG chunk checksums.
const CRC32_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[n] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c = CRC32_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, crcInput, crcBuf]);
}

function encodeRgbaPng(width, height, rawScanlines) {
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const compressed = deflateSync(rawScanlines, { level: 1 });
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function tileBoundsWgs84(z, x, y) {
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const latAt = (ty) =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
  return [west, latAt(y + 1), east, latAt(y)];
}

function lerpStops(t, stops) {
  const clamped = Math.min(1, Math.max(0, t));
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * frac),
    Math.round(a[1] + (b[1] - a[1]) * frac),
    Math.round(a[2] + (b[2] - a[2]) * frac),
  ];
}

const NDVI_STOPS = [
  [165, 42, 42],
  [217, 138, 54],
  [244, 224, 92],
  [124, 198, 72],
  [24, 118, 52],
];

const NDRE_STOPS = [
  [82, 42, 118],
  [54, 110, 152],
  [44, 168, 138],
  [146, 212, 82],
  [246, 232, 68],
];

const CHM_STOPS = [
  [214, 196, 154],
  [164, 186, 112],
  [76, 154, 118],
  [30, 112, 128],
  [36, 58, 124],
];

function colorizeSample(product, sample, rescale) {
  if (product === 'rgb') {
    const [r, g, b] = sample.value;
    return [r, g, b, 225];
  }
  const defaults =
    product === 'ndvi'
      ? [0.05, 0.85]
      : product === 'ndre'
        ? [0.1, 0.72]
        : [0, 22];
  const [min, max] = rescale ?? defaults;
  const span = max > min ? max - min : 1;
  const norm = (sample.value - min) / span;
  const stops =
    product === 'ndvi'
      ? NDVI_STOPS
      : product === 'ndre'
        ? NDRE_STOPS
        : CHM_STOPS;
  const [r, g, b] = lerpStops(norm, stops);
  return [r, g, b, 204];
}

/** Render a 256x256 RGBA PNG tile for one catalog item and product. */
export function renderFixtureTilePng(item, product, z, x, y, { rescale } = {}) {
  const [itemWest, itemSouth, itemEast, itemNorth] = item.bbox;
  const n = 2 ** z;
  const rowStride = 1 + TILE_SIZE * 4;
  const raw = Buffer.alloc(TILE_SIZE * rowStride);

  const lons = new Float64Array(TILE_SIZE);
  for (let px = 0; px < TILE_SIZE; px++) {
    lons[px] = ((x + (px + 0.5) / TILE_SIZE) / n) * 360 - 180;
  }

  for (let py = 0; py < TILE_SIZE; py++) {
    const mercY = Math.PI * (1 - (2 * (y + (py + 0.5) / TILE_SIZE)) / n);
    const lat = (Math.atan(Math.sinh(mercY)) * 180) / Math.PI;
    if (lat < itemSouth || lat > itemNorth) continue;
    const rowStart = py * rowStride;
    raw[rowStart] = 0; // filter = None
    for (let px = 0; px < TILE_SIZE; px++) {
      const lon = lons[px];
      if (lon < itemWest || lon > itemEast) continue;
      const sample = evaluateRanchField(lon, lat, item, product);
      const [r, g, b, a] = colorizeSample(product, sample, rescale);
      const offset = rowStart + 1 + px * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }

  return encodeRgbaPng(TILE_SIZE, TILE_SIZE, raw);
}

function resolveTitilerBaseUrl(env) {
  const raw = String(env?.MPG_TITILER_URL ?? '').trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  if (parsed.username || parsed.password) return null;
  return parsed.href.replace(/\/+$/, '');
}

function parseBboxParam(raw) {
  if (raw === null || raw.trim() === '') return { ok: true, value: null };
  const parts = raw.split(',').map((v) => Number(v.trim()));
  if (parts.length !== 4 || !parts.every(Number.isFinite)) return { ok: false };
  const [west, south, east, north] = parts;
  if (
    west < -180 ||
    east > 180 ||
    south < -90 ||
    north > 90 ||
    west >= east ||
    south >= north
  )
    return { ok: false };
  return { ok: true, value: parts };
}

function parseRescaleParam(raw) {
  if (raw === null || raw === '') return { ok: true, value: null };
  if (!RESCALE_RE.test(raw)) return { ok: false };
  const [min, max] = raw.split(',').map(Number);
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min)
    return { ok: false };
  return { ok: true, value: [min, max], raw };
}

function hasForbiddenUrlParam(params) {
  return FORBIDDEN_URL_PARAMS.some((name) => params.has(name));
}

function bboxesOverlap(a, b) {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

/**
 * Vite plugin mounting `/api/mpg/titiler` (`/status`, `/stac/items`,
 * `/info/:itemId/:product`, `/tiles/:itemId/:product/:z/:x/:y.png`,
 * `/point/:itemId/:product`) on both dev and preview servers.
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {() => number} [options.now]
 * @param {string|null} [options.cacheDir]
 * @param {Record<string, string|undefined>} [options.env]
 */
export function mpgTitilerProxy({
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  cacheDir = null,
  env = process.env,
} = {}) {
  const infoCache = createBoundedCache({
    dir: cacheDir,
    ttlMs: INFO_TTL_MS,
    maxMemoryEntries: 64,
    maxDiskEntries: 128,
    maxDiskBytes: 16 * 1024 * 1024,
    now,
  });
  const tileCache = new Map();
  const inFlight = new Map();
  const allow = makeRateLimiter({
    windowMs: 60_000,
    max: 300,
    globalMax: 3000,
  });

  function rememberTile(key, buffer) {
    tileCache.delete(key);
    tileCache.set(key, buffer);
    while (tileCache.size > TILE_CACHE_MAX) {
      tileCache.delete(tileCache.keys().next().value);
    }
  }

  async function fetchLiveJson(url) {
    const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
    const response = await fetchImpl(url, { signal, redirect: 'error' });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      throw new Error(`titiler_http_${response.status}`);
    }
    return readResponseJsonCapped(response, MAX_JSON_BYTES, signal);
  }

  async function fetchLiveTile(url) {
    const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
    const response = await fetchImpl(url, { signal, redirect: 'error' });
    if (response.status === 204 || response.status === 404) {
      await response.body?.cancel?.().catch(() => {});
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      throw new Error(`titiler_tile_http_${response.status}`);
    }
    const bytes = await readResponseBytesCapped(
      response,
      MAX_TILE_BYTES,
      signal,
    );
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  async function handler(req, res) {
    if (admitSameSiteKeyless(req, res)) return;
    const sendJson = (status, body, extraHeaders = {}) => {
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

    if (req.method !== 'GET')
      return sendJson(405, { error: 'method_not_allowed' });

    if (!allow(clientKey(req))) return sendJson(429, { error: 'rate_limited' });

    const [pathname = '/', rawQuery = ''] = (req.url || '/').split('?');
    const params = new URLSearchParams(rawQuery);

    if (hasForbiddenUrlParam(params)) {
      return sendJson(400, { error: 'raw_cog_url_not_allowed' });
    }

    const titilerBase = resolveTitilerBaseUrl(env);
    const mode = titilerBase ? 'live' : 'fixture';
    const allowedPrefixes = parseAllowedCogPrefixes(env);

    if (pathname === '/status') {
      const items = getCatalogItems(env);
      return sendJson(200, {
        ok: true,
        mode,
        configured: Boolean(titilerBase),
        products: [...MPG_ODM_PRODUCTS],
        itemCount: items.length,
        crs: 'EPSG:32612',
        verticalDatum: 'NAVD88',
        gsdCm: 1.3,
        gcpVerified: true,
        bounds: MPG_RANCH_BOUNDS,
        checkedAt: now(),
      });
    }

    if (pathname === '/stac/items') {
      const bboxParsed = parseBboxParam(params.get('bbox'));
      if (!bboxParsed.ok) return sendJson(400, { error: 'invalid_bbox' });
      const rawProduct = params.get('product');
      const product = rawProduct ? rawProduct.trim().toLowerCase() : undefined;
      if (product && !PRODUCT_SET.has(product))
        return sendJson(400, { error: 'invalid_product' });
      const datetime = params.get('datetime')?.trim() || undefined;
      const items = filterCatalogItems(getCatalogItems(env), {
        bbox: bboxParsed.value,
        datetime,
        product,
      }).map(serializePublicCatalogItem);
      return sendJson(200, {
        mode,
        count: items.length,
        items,
        fetchedAt: now(),
      });
    }

    const infoMatch = INFO_PATH_RE.exec(pathname);
    if (infoMatch) {
      let itemId;
      let product;
      try {
        itemId = decodeURIComponent(infoMatch[1]);
        product = decodeURIComponent(infoMatch[2]).toLowerCase();
      } catch {
        return sendJson(400, { error: 'invalid_path' });
      }
      if (!PRODUCT_SET.has(product))
        return sendJson(400, { error: 'invalid_product' });
      const resolved = resolveCatalogAsset(itemId, product, env);
      if (!resolved) return sendJson(404, { error: 'item_not_found' });

      if (mode === 'live') {
        if (!isAllowedCogUrl(resolved.cogUrl, allowedPrefixes)) {
          return sendJson(403, { error: 'cog_url_not_allowed' });
        }
        const cacheKey = `info:${titilerBase}:${itemId}:${product}`;
        const cached = await infoCache.get(cacheKey);
        if (cached !== undefined) return sendJson(200, cached);
        try {
          const { promise } = coalesceProxyRequest(
            inFlight,
            cacheKey,
            async () => {
              const upstreamUrl = `${titilerBase}/cog/info?url=${encodeURIComponent(resolved.cogUrl)}`;
              const rawInfo = await fetchLiveJson(upstreamUrl);
              const normalized = {
                mode: 'live',
                itemId: resolved.item.id,
                product,
                bounds: rawInfo.bounds ?? resolved.item.bbox,
                minzoom: rawInfo.minzoom ?? 11,
                maxzoom: rawInfo.maxzoom ?? 20,
                dtype: rawInfo.dtype ?? resolved.meta.dtype,
                bandCount: rawInfo.count ?? resolved.meta.bandCount,
                crs: resolved.item.crs,
                verticalDatum: resolved.item.verticalDatum,
                gsdCm: resolved.item.gsdCm,
                gcpVerified: resolved.item.gcpVerified,
                units: resolved.meta.units,
                fetchedAt: now(),
              };
              await infoCache.set(cacheKey, normalized);
              return normalized;
            },
          );
          return sendJson(200, await promise);
        } catch {
          return sendJson(502, { error: 'mpg_titiler_unavailable' });
        }
      }

      return sendJson(200, {
        mode: 'fixture',
        itemId: resolved.item.id,
        product,
        title: resolved.meta.title,
        bounds: [...resolved.item.bbox],
        minzoom: 11,
        maxzoom: 20,
        dtype: resolved.meta.dtype,
        bandCount: resolved.meta.bandCount,
        crs: resolved.item.crs,
        verticalDatum: resolved.item.verticalDatum,
        gsdCm: resolved.item.gsdCm,
        gcpVerified: resolved.item.gcpVerified,
        units: resolved.meta.units,
        statistics: {
          min: resolved.meta.min,
          max: resolved.meta.max,
          mean: resolved.meta.mean,
          std: resolved.meta.std,
        },
        fetchedAt: now(),
      });
    }

    const tileMatch = TILE_PATH_RE.exec(pathname);
    if (tileMatch) {
      let itemId;
      let product;
      try {
        itemId = decodeURIComponent(tileMatch[1]);
        product = decodeURIComponent(tileMatch[2]).toLowerCase();
      } catch {
        return sendJson(400, { error: 'invalid_path' });
      }
      if (!PRODUCT_SET.has(product))
        return sendJson(400, { error: 'invalid_product' });
      const z = Number(tileMatch[3]);
      const x = Number(tileMatch[4]);
      const y = Number(tileMatch[5]);
      const maxIndex = 2 ** z;
      if (
        !Number.isInteger(z) ||
        z < 0 ||
        z > 22 ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        y < 0 ||
        x >= maxIndex ||
        y >= maxIndex
      ) {
        return sendJson(400, { error: 'invalid_tile_coordinates' });
      }
      const colormap = params.get('colormap')?.trim() || undefined;
      if (colormap && !COLORMAP_RE.test(colormap))
        return sendJson(400, { error: 'invalid_colormap' });
      const rescaleParsed = parseRescaleParam(params.get('rescale'));
      if (!rescaleParsed.ok) return sendJson(400, { error: 'invalid_rescale' });

      const resolved = resolveCatalogAsset(itemId, product, env);
      if (!resolved) return sendJson(404, { error: 'item_not_found' });

      const tileBbox = tileBoundsWgs84(z, x, y);
      if (!bboxesOverlap(tileBbox, resolved.item.bbox)) {
        if (res.destroyed) return;
        res.writeHead(204, { 'Cache-Control': 'public, max-age=300' });
        res.end();
        return;
      }

      const tileKey = `${mode}:${itemId}:${product}:${z}/${x}/${y}:${colormap || ''}:${rescaleParsed.raw || ''}`;
      const cachedTile = tileCache.get(tileKey);
      if (cachedTile) {
        if (res.destroyed) return;
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': cachedTile.byteLength,
          'Cache-Control': 'public, max-age=300',
        });
        res.end(cachedTile);
        return;
      }

      if (mode === 'live') {
        if (!isAllowedCogUrl(resolved.cogUrl, allowedPrefixes)) {
          return sendJson(403, { error: 'cog_url_not_allowed' });
        }
        try {
          const { promise } = coalesceProxyRequest(
            inFlight,
            tileKey,
            async () => {
              const upstreamQuery = new URLSearchParams({
                url: resolved.cogUrl,
              });
              if (colormap) upstreamQuery.set('colormap_name', colormap);
              if (rescaleParsed.raw)
                upstreamQuery.set('rescale', rescaleParsed.raw);
              const upstreamUrl = `${titilerBase}/cog/tiles/WebMercatorQuad/${z}/${x}/${y}@1x.png?${upstreamQuery.toString()}`;
              const png = await fetchLiveTile(upstreamUrl);
              if (png) rememberTile(tileKey, png);
              return png;
            },
          );
          const png = await promise;
          if (!png) {
            if (res.destroyed) return;
            res.writeHead(204, { 'Cache-Control': 'public, max-age=300' });
            res.end();
            return;
          }
          if (res.destroyed) return;
          res.writeHead(200, {
            'Content-Type': 'image/png',
            'Content-Length': png.byteLength,
            'Cache-Control': 'public, max-age=300',
          });
          res.end(png);
          return;
        } catch {
          return sendJson(502, { error: 'mpg_titiler_unavailable' });
        }
      }

      const png = renderFixtureTilePng(resolved.item, product, z, x, y, {
        rescale: rescaleParsed.value,
      });
      rememberTile(tileKey, png);
      if (res.destroyed) return;
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': png.byteLength,
        'Cache-Control': 'public, max-age=300',
      });
      res.end(png);
      return;
    }

    const pointMatch = POINT_PATH_RE.exec(pathname);
    if (pointMatch) {
      let itemId;
      let product;
      try {
        itemId = decodeURIComponent(pointMatch[1]);
        product = decodeURIComponent(pointMatch[2]).toLowerCase();
      } catch {
        return sendJson(400, { error: 'invalid_path' });
      }
      if (!PRODUCT_SET.has(product))
        return sendJson(400, { error: 'invalid_product' });
      const lon = Number(params.get('lon'));
      const lat = Number(params.get('lat'));
      if (
        !Number.isFinite(lon) ||
        lon < -180 ||
        lon > 180 ||
        !Number.isFinite(lat) ||
        lat < -90 ||
        lat > 90
      ) {
        return sendJson(400, { error: 'invalid_coordinates' });
      }
      const resolved = resolveCatalogAsset(itemId, product, env);
      if (!resolved) return sendJson(404, { error: 'item_not_found' });

      const [west, south, east, north] = resolved.item.bbox;
      const insideBounds =
        lon >= west && lon <= east && lat >= south && lat <= north;

      if (!insideBounds) {
        return sendJson(200, {
          mode,
          itemId: resolved.item.id,
          product,
          lon,
          lat,
          insideBounds: false,
          value: null,
          values: [],
          units: resolved.meta.units,
          crs: resolved.item.crs,
          gsdCm: resolved.item.gsdCm,
          fetchedAt: now(),
        });
      }

      if (mode === 'live') {
        if (!isAllowedCogUrl(resolved.cogUrl, allowedPrefixes)) {
          return sendJson(403, { error: 'cog_url_not_allowed' });
        }
        try {
          const upstreamUrl = `${titilerBase}/cog/point/${lon},${lat}?url=${encodeURIComponent(resolved.cogUrl)}`;
          const rawPoint = await fetchLiveJson(upstreamUrl);
          const values = Array.isArray(rawPoint?.values) ? rawPoint.values : [];
          return sendJson(200, {
            mode: 'live',
            itemId: resolved.item.id,
            product,
            lon,
            lat,
            insideBounds: true,
            value: product === 'rgb' ? values : (values[0] ?? null),
            values,
            units: resolved.meta.units,
            crs: resolved.item.crs,
            gsdCm: resolved.item.gsdCm,
            fetchedAt: now(),
          });
        } catch {
          return sendJson(502, { error: 'mpg_titiler_unavailable' });
        }
      }

      const sample = evaluateRanchField(lon, lat, resolved.item, product);
      return sendJson(200, {
        mode: 'fixture',
        itemId: resolved.item.id,
        product,
        lon,
        lat,
        insideBounds: true,
        value: sample.value,
        values: Array.isArray(sample.value) ? sample.value : [sample.value],
        units: sample.units,
        elevationM: sample.elevationM,
        crs: resolved.item.crs,
        gsdCm: resolved.item.gsdCm,
        fetchedAt: now(),
      });
    }

    return sendJson(404, { error: 'unknown_route' });
  }

  return {
    name: 'mpg-titiler',
    configureServer({ middlewares }) {
      middlewares.use(ROUTE, handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use(ROUTE, handler);
    },
  };
}
