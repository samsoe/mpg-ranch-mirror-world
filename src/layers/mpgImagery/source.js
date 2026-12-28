/**
 * Portable client source for the MPG Ranch Mavic 3M ODM TiTiler / STAC proxy
 * (/api/mpg/titiler). No DOM, Node, Cesium, Vite, or UI dependencies.
 */
import { sourceResponseError } from '../../sources/capability.js';
import { readResponseJsonCapped } from '../../sources/httpBody.js';
import { requestWithDeadline } from '../../sources/requestDeadline.js';

export const MPG_ODM_PRODUCTS = Object.freeze(['rgb', 'ndvi', 'ndre', 'chm']);

const PRODUCT_SET = new Set(MPG_ODM_PRODUCTS);
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_ERROR_BYTES = 64 * 1024;

function normalizeBase(base) {
  return String(base || '/api/mpg/titiler').replace(/\/+$/, '');
}

function assertItemAndProduct(itemId, product) {
  const cleanItem = String(itemId ?? '').trim();
  const cleanProduct = String(product ?? '')
    .trim()
    .toLowerCase();
  if (!cleanItem) throw new Error('itemId is required');
  if (!PRODUCT_SET.has(cleanProduct))
    throw new Error(`Unsupported MPG ODM product: ${product}`);
  return { itemId: cleanItem, product: cleanProduct };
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

function formatBbox(bbox) {
  if (Array.isArray(bbox) && bbox.length === 4) {
    const nums = bbox.map(Number);
    if (nums.every(Number.isFinite)) return nums.join(',');
  }
  if (
    bbox &&
    typeof bbox === 'object' &&
    ['west', 'south', 'east', 'north'].every((k) => Number.isFinite(bbox[k]))
  ) {
    return `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`;
  }
  if (typeof bbox === 'string' && bbox.trim()) return bbox.trim();
  return undefined;
}

function formatRescale(rescale) {
  if (Array.isArray(rescale) && rescale.length === 2) {
    const nums = rescale.map(Number);
    if (nums.every(Number.isFinite)) return `${nums[0]},${nums[1]}`;
  }
  if (typeof rescale === 'string' && rescale.trim()) return rescale.trim();
  return undefined;
}

async function readErrorBody(response, signal) {
  try {
    return await readResponseJsonCapped(response, MAX_ERROR_BYTES, signal);
  } catch {
    return null;
  }
}

/**
 * Create a portable data source for MPG Ranch ODM COG imagery and point queries.
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} [options.base]
 * @param {number} [options.timeoutMs]
 */
export function createMpgTitilerSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
  base = '/api/mpg/titiler',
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
            `MPG TiTiler proxy HTTP ${response.status}`,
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
    /** Probe TiTiler proxy status, mode, and catalog summary. */
    async getStatus({ signal } = {}) {
      const payload = await requestJson('/status', null, signal);
      if (!payload || typeof payload !== 'object')
        throw new Error('Malformed MPG TiTiler status response');
      return payload;
    },

    /** Search available GCP-verified Mavic 3M ODM flight items. */
    async searchItems({ bbox, datetime, product, signal } = {}) {
      const cleanProduct =
        product !== undefined && product !== null && String(product).trim()
          ? String(product).trim().toLowerCase()
          : undefined;
      if (cleanProduct && !PRODUCT_SET.has(cleanProduct))
        throw new Error(`Unsupported MPG ODM product: ${product}`);
      const payload = await requestJson(
        '/stac/items',
        {
          bbox: formatBbox(bbox),
          datetime:
            typeof datetime === 'string' && datetime.trim()
              ? datetime.trim()
              : undefined,
          product: cleanProduct,
        },
        signal,
      );
      if (!payload || !Array.isArray(payload.items))
        throw new Error('Malformed MPG STAC items response');
      return payload;
    },

    /** Fetch COG raster metadata (bounds, zoom range, CRS, statistics). */
    async getInfo(itemId, product, { signal } = {}) {
      const checked = assertItemAndProduct(itemId, product);
      const payload = await requestJson(
        `/info/${encodeURIComponent(checked.itemId)}/${encodeURIComponent(checked.product)}`,
        null,
        signal,
      );
      if (!payload || typeof payload !== 'object')
        throw new Error('Malformed MPG COG info response');
      return payload;
    },

    /**
     * Build a Cesium-ready XYZ tile template URL routed through the proxy.
     * Client code never passes raw COG URLs.
     */
    getTileTemplate(itemId, product, { colormap, rescale } = {}) {
      const checked = assertItemAndProduct(itemId, product);
      const templatePath = `${root}/tiles/${encodeURIComponent(checked.itemId)}/${encodeURIComponent(checked.product)}/{z}/{x}/{y}.png`;
      const query = new URLSearchParams();
      if (typeof colormap === 'string' && colormap.trim())
        query.set('colormap', colormap.trim());
      const formattedRescale = formatRescale(rescale);
      if (formattedRescale) query.set('rescale', formattedRescale);
      const suffix = query.toString();
      return suffix ? `${templatePath}?${suffix}` : templatePath;
    },

    /** Sample raster pixel value at a geographic coordinate. */
    async samplePoint(itemId, product, { lon, lat, signal } = {}) {
      const checked = assertItemAndProduct(itemId, product);
      const numLon = Number(lon);
      const numLat = Number(lat);
      if (
        !Number.isFinite(numLon) ||
        numLon < -180 ||
        numLon > 180 ||
        !Number.isFinite(numLat) ||
        numLat < -90 ||
        numLat > 90
      ) {
        throw new Error('Valid finite lon and lat are required');
      }
      const payload = await requestJson(
        `/point/${encodeURIComponent(checked.itemId)}/${encodeURIComponent(checked.product)}`,
        { lon: numLon, lat: numLat },
        signal,
      );
      if (!payload || typeof payload !== 'object')
        throw new Error('Malformed MPG point sample response');
      return payload;
    },
  };
}
