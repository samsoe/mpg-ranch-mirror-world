import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MPG_RANCH_BOUNDS,
  normalizeBotanicalPlot,
  normalizeH3Cell,
  normalizeRanchSnapshot,
  normalizeTrailCamera,
  normalizeWeatherSoilStation,
} from './records.js';
import { createMpgRanchSource } from './source.js';
import {
  createMpgTitilerSource,
  MPG_ODM_PRODUCTS,
} from '../mpgImagery/source.js';
import { mpgBigQueryProxy } from '../../../server/providers/mpgBigQuery.js';
import { mpgTitilerProxy } from '../../../server/providers/mpgTitiler.js';

function createMiddlewareFetch(plugin, mountPrefix) {
  let handler;
  plugin.configureServer({
    middlewares: {
      use(route, fn) {
        assert.equal(route, mountPrefix);
        handler = fn;
      },
    },
  });
  return async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    assert.ok(url.startsWith(mountPrefix), `unexpected url ${url}`);
    const subUrl = url.slice(mountPrefix.length) || '/';
    const res = {
      status: 200,
      headers: {},
      chunks: [],
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v;
      },
      writeHead(status, hdrs = {}) {
        this.status = status;
        for (const [k, v] of Object.entries(hdrs))
          this.headers[k.toLowerCase()] = v;
      },
      end(chunk) {
        if (chunk !== undefined && chunk !== null) {
          this.chunks.push(
            Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)),
          );
        }
      },
    };
    await handler(
      {
        url: subUrl,
        method: init.method || 'GET',
        headers: { host: 'localhost:5173', ...(init.headers || {}) },
        socket: { remoteAddress: '127.0.0.1' },
      },
      res,
    );
    const body = res.chunks.length ? Buffer.concat(res.chunks) : null;
    return new Response(body, { status: res.status, headers: res.headers });
  };
}

test('MPG_RANCH_BOUNDS and record normalizers enforce schema invariants', () => {
  assert.deepEqual(MPG_RANCH_BOUNDS, {
    west: -114.075,
    south: 46.665,
    east: -113.975,
    north: 46.745,
  });
  assert.ok(Object.isFrozen(MPG_RANCH_BOUNDS));

  // Trail camera normalization & speciesGroup inference
  const cam = normalizeTrailCamera({
    camera_id: 'cam-1',
    camera_name: 'Ridge Cam',
    latitude: 46.71,
    longitude: -114.02,
    elevation_m: 1420,
    camera_year_start: 2020,
    latest_timestamp: '2026-09-01T12:00:00Z',
    latest_species: 'Mountain lion',
    recent_species: 'Mountain lion, Elk, Elk',
    detections_by_year: { 2020: 10, 2021: 25 },
  });
  assert.equal(cam.id, 'cam-1');
  assert.equal(cam.speciesGroup, 'predator');
  assert.equal(cam.totalDetections, 35);
  assert.deepEqual(cam.recentSpecies, ['Mountain lion', 'Elk']);
  assert.equal(normalizeTrailCamera({ id: 'bad', lat: 95, lon: -114 }), null);

  // Weather station enforces weather-only null soil values & moistureConfidence
  const noProbe = normalizeWeatherSoilStation({
    station_id: 'wx-1',
    lat: 46.7,
    lon: -114.05,
    has_soil_probe: false,
    soil_vwc_pct: 22.5,
    soil_temp_c: 9.1,
    moisture_confidence: 'probe',
  });
  assert.equal(noProbe.hasSoilProbe, false);
  assert.equal(noProbe.soilVwcPct, null);
  assert.equal(noProbe.soilTempC, null);
  assert.equal(noProbe.moistureConfidence, 'estimated');

  const withProbe = normalizeWeatherSoilStation({
    id: 'wx-2',
    lat: 46.7,
    lon: -114.05,
    hasSoilProbe: true,
    soilVwcPct: 19.4,
    soilTempC: 8.2,
  });
  assert.equal(withProbe.hasSoilProbe, true);
  assert.equal(withProbe.soilVwcPct, 19.4);
  assert.equal(withProbe.soilTempC, 8.2);
  assert.equal(withProbe.moistureConfidence, 'probe');

  // Botanical plot closes open rings and computes centroid when lat/lon omitted
  const plot = normalizeBotanicalPlot({
    plot_id: 'plot-1',
    treatment: 'invasive_watch',
    ring: [
      [-114.04, 46.7],
      [-114.036, 46.7],
      [-114.036, 46.704],
      [-114.04, 46.704],
    ],
    native_cover_pct: 33.2,
    invasive_cover_pct: 41.5,
    dominant_species: ['Leafy spurge', 'Cheatgrass'],
  });
  assert.equal(plot.treatment, 'invasive-watch');
  assert.equal(plot.ring.length, 5);
  assert.deepEqual(plot.ring[0], plot.ring[4]);
  assert.ok(Math.abs(plot.lon - -114.038) < 1e-6);
  assert.ok(Math.abs(plot.lat - 46.702) < 1e-6);
  assert.equal(normalizeBotanicalPlot({ id: 'bad', ring: [[0, 0]] }), null);

  // H3 cell & full snapshot deduplication
  const cell = normalizeH3Cell({
    h3_index: '892898d9a0fffff',
    lat: 46.705,
    lon: -114.025,
    trail_detections: 120,
    mean_ndre: 0.45,
    mean_soil_vwc_pct: null,
    plot_count: 2,
  });
  assert.equal(cell.resolution, 9);
  assert.equal(cell.trailDetections, 120);

  const snap = normalizeRanchSnapshot({
    mode: 'live',
    fetchedAt: '2026-10-16T00:00:00Z',
    stale: true,
    datasets: {
      trailCameras: [cam, cam],
      weatherStations: [withProbe, noProbe],
      botanicalPlots: [plot],
      h3Cells: [cell, cell],
    },
  });
  assert.equal(snap.mode, 'live');
  assert.equal(snap.stale, true);
  assert.equal(snap.fetchedAt, Date.parse('2026-10-16T00:00:00Z'));
  assert.equal(snap.datasets.trailCameras.length, 1);
  assert.equal(snap.datasets.h3Cells.length, 1);
});

test('createMpgRanchSource integrates end-to-end with mpgBigQueryProxy and surfaces HTTP errors cleanly', async () => {
  const fetchImpl = createMiddlewareFetch(
    mpgBigQueryProxy({ env: {}, now: () => 1_760_000_000_000 }),
    '/api/mpg/ranch',
  );
  const source = createMpgRanchSource({ fetchImpl });

  const status = await source.getStatus();
  assert.equal(status.mode, 'fixture');
  assert.equal(status.ok, true);

  const snap = await source.getSnapshot({
    datasets: ['trailCameras', 'weatherStations', 'botanicalPlots', 'h3Cells'],
  });
  assert.equal(snap.datasets.trailCameras.length, 12);
  assert.equal(snap.datasets.weatherStations.length, 8);
  assert.equal(snap.datasets.botanicalPlots.length, 8);
  assert.ok(snap.datasets.h3Cells.length > 0);

  const h3 = await source.getH3Summary({ res: 8, metric: 'trailDetections' });
  assert.equal(h3.resolution, 8);
  assert.ok(h3.cells.length > 0);

  const series = await source.getSeries('weatherStations', 'wx-floodplain-01', {
    hours: 18,
  });
  assert.equal(series.points.length, 18);
  assert.equal(series.hasSoilProbe, true);

  await assert.rejects(
    () => source.getSeries('weatherStations', 'missing-station'),
    (error) => error.status === 404,
  );

  // Error propagation with Retry-After
  const throttledSource = createMpgRanchSource({
    fetchImpl: async () =>
      new Response(JSON.stringify({ code: 'RATE_LIMITED' }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': '15',
        },
      }),
  });
  await assert.rejects(
    () => throttledSource.getSnapshot(),
    (error) => error.status === 429 && error.retryAfterMs === 15_000,
  );
});

test('createMpgTitilerSource integrates end-to-end with mpgTitilerProxy and builds safe tile templates', async () => {
  assert.deepEqual(MPG_ODM_PRODUCTS, ['rgb', 'ndvi', 'ndre', 'chm']);
  assert.ok(Object.isFrozen(MPG_ODM_PRODUCTS));

  const fetchImpl = createMiddlewareFetch(
    mpgTitilerProxy({ env: {}, now: () => 1_760_000_000_000 }),
    '/api/mpg/titiler',
  );
  const source = createMpgTitilerSource({ fetchImpl });

  const status = await source.getStatus();
  assert.equal(status.mode, 'fixture');
  assert.equal(status.crs, 'EPSG:32612');

  const catalog = await source.searchItems({
    bbox: MPG_RANCH_BOUNDS,
    product: 'ndre',
  });
  assert.equal(catalog.count, 3);

  const info = await source.getInfo('mpg-2023-06-spring', 'ndre');
  assert.equal(info.itemId, 'mpg-2023-06-spring');
  assert.equal(info.product, 'ndre');
  assert.equal(info.gsdCm, 1.3);

  assert.equal(
    source.getTileTemplate('mpg-2023-06-spring', 'ndvi'),
    '/api/mpg/titiler/tiles/mpg-2023-06-spring/ndvi/{z}/{x}/{y}.png',
  );
  assert.equal(
    source.getTileTemplate('mpg-2023-06-spring', 'ndvi', {
      colormap: 'rdylgn',
      rescale: [0.1, 0.85],
    }),
    '/api/mpg/titiler/tiles/mpg-2023-06-spring/ndvi/{z}/{x}/{y}.png?colormap=rdylgn&rescale=0.1%2C0.85',
  );
  assert.throws(() => source.getTileTemplate('mpg-2023-06-spring', 'thermal'));

  const sample = await source.samplePoint('mpg-2023-06-spring', 'ndre', {
    lon: -114.032,
    lat: 46.698,
  });
  assert.equal(sample.insideBounds, true);
  assert.equal(typeof sample.value, 'number');
  assert.equal(sample.units, 'index');

  await assert.rejects(() =>
    source.samplePoint('mpg-2023-06-spring', 'ndre', { lon: NaN, lat: 46.7 }),
  );
});
