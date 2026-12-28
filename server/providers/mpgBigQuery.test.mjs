import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { getResolution, isValidCell } from 'h3-js';
import { MPG_RANCH_BOUNDS } from '../../src/layers/mpgRanch/records.js';
import { mpgBigQueryProxy } from './mpgBigQuery.js';

function install(options = {}, hook = 'configureServer') {
  let handler;
  const plugin = mpgBigQueryProxy(options);
  assert.equal(typeof plugin.configureServer, 'function');
  assert.equal(typeof plugin.configurePreviewServer, 'function');
  plugin[hook]({
    middlewares: {
      use(route, callback) {
        assert.equal(route, '/api/mpg/ranch');
        handler = callback;
      },
    },
  });
  return async (
    url = '/status',
    { method = 'GET', peer = '127.0.0.1', headers = {} } = {},
  ) => {
    const res = {
      statusCode: 0,
      get status() {
        return this.statusCode;
      },
      headers: {},
      rawBody: '',
      body: null,
      setHeader(name, value) {
        this.headers[name.toLowerCase()] = value;
      },
      writeHead(status, hdrs = {}) {
        this.statusCode = status;
        for (const [k, v] of Object.entries(hdrs))
          this.headers[k.toLowerCase()] = v;
      },
      end(chunk = '') {
        this.rawBody = typeof chunk === 'string' ? chunk : String(chunk);
        this.body = this.rawBody ? JSON.parse(this.rawBody) : null;
      },
    };
    const req = {
      url,
      method,
      headers: { host: 'localhost:5173', ...headers },
      socket: { remoteAddress: peer },
    };
    await handler(req, res);
    return res;
  };
}

function insideBounds(lat, lon) {
  return (
    lon >= MPG_RANCH_BOUNDS.west &&
    lon <= MPG_RANCH_BOUNDS.east &&
    lat >= MPG_RANCH_BOUNDS.south &&
    lat <= MPG_RANCH_BOUNDS.north
  );
}

for (const hook of ['configureServer', 'configurePreviewServer']) {
  test(`${hook}: fixture status and snapshot expose realistic MPG Ranch datasets with H3 res-9 indices`, async () => {
    const request = install({ now: () => 1_700_000_000_000, env: {} }, hook);

    const status = await request('/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.ok, true);
    assert.equal(status.body.mode, 'fixture');
    assert.equal(status.body.configured, false);
    assert.deepEqual(status.body.bounds, MPG_RANCH_BOUNDS);

    const snap = await request('/snapshot');
    assert.equal(snap.status, 200);
    assert.equal(snap.body.mode, 'fixture');
    assert.equal(snap.body.stale, false);
    assert.equal(snap.body.fetchedAt, 1_700_000_000_000);

    const { trailCameras, weatherStations, botanicalPlots, h3Cells } =
      snap.body.datasets;

    // 12 multi-year trail cameras (2019-2026)
    assert.equal(trailCameras.length, 12);
    const groups = new Set(trailCameras.map((c) => c.speciesGroup));
    assert.ok(groups.has('elk'));
    assert.ok(groups.has('deer'));
    assert.ok(groups.has('bear'));
    assert.ok(groups.has('predator'));
    assert.ok(groups.has('other'));
    for (const cam of trailCameras) {
      assert.ok(insideBounds(cam.lat, cam.lon), `camera ${cam.id} in bounds`);
      assert.ok(cam.elevationM >= 970 && cam.elevationM <= 1870);
      assert.ok(cam.cameraYearStart >= 2019 && cam.cameraYearStart <= 2022);
      assert.ok(cam.totalDetections > 0);
      assert.ok(isValidCell(cam.h3Index));
      assert.equal(getResolution(cam.h3Index), 9);
    }

    // 8 weather stations: EXACTLY 3 physical soil probes and 5 weather-only
    assert.equal(weatherStations.length, 8);
    const withProbe = weatherStations.filter((s) => s.hasSoilProbe);
    const withoutProbe = weatherStations.filter((s) => !s.hasSoilProbe);
    assert.equal(withProbe.length, 3);
    assert.equal(withoutProbe.length, 5);
    for (const s of withProbe) {
      assert.equal(s.moistureConfidence, 'probe');
      assert.equal(typeof s.soilVwcPct, 'number');
      assert.equal(typeof s.soilTempC, 'number');
      assert.ok(insideBounds(s.lat, s.lon));
      assert.ok(isValidCell(s.h3Index));
      assert.equal(getResolution(s.h3Index), 9);
    }
    for (const s of withoutProbe) {
      assert.equal(s.moistureConfidence, 'estimated');
      assert.equal(s.soilVwcPct, null);
      assert.equal(s.soilTempC, null);
      assert.ok(insideBounds(s.lat, s.lon));
      assert.ok(isValidCell(s.h3Index));
      assert.equal(getResolution(s.h3Index), 9);
    }

    // 8 botanical restoration plots with closed polygon rings across all 4 treatments
    assert.equal(botanicalPlots.length, 8);
    const treatments = new Set(botanicalPlots.map((p) => p.treatment));
    assert.deepEqual(
      treatments,
      new Set(['restored', 'control', 'invasive-watch', 'exclosure']),
    );
    for (const plot of botanicalPlots) {
      assert.ok(plot.ring.length >= 4);
      assert.deepEqual(plot.ring[0], plot.ring.at(-1));
      for (const [lon, lat] of plot.ring) {
        assert.ok(insideBounds(lat, lon), `plot ${plot.id} vertex in bounds`);
      }
      assert.ok(isValidCell(plot.h3Index));
      assert.equal(getResolution(plot.h3Index), 9);
    }

    // H3 summary cells
    assert.ok(h3Cells.length > 0);
    for (const cell of h3Cells) {
      assert.ok(isValidCell(cell.h3Index));
      assert.equal(cell.resolution, 9);
      assert.equal(getResolution(cell.h3Index), 9);
      assert.ok(cell.meanNdre >= 0.1 && cell.meanNdre <= 0.8);
    }
    assert.ok(h3Cells.some((c) => c.meanSoilVwcPct !== null));
    assert.ok(h3Cells.some((c) => c.meanSoilVwcPct === null));
  });
}

test('snapshot filters datasets and date range and rejects bad parameters', async () => {
  const request = install({ env: {} });
  const filtered = await request(
    '/snapshot?datasets=trailCameras&since=2024-01-01T00:00:00Z&until=2025-12-31T23:59:59Z',
  );
  assert.equal(filtered.status, 200);
  assert.equal(filtered.body.datasets.trailCameras.length, 12);
  assert.equal(filtered.body.datasets.weatherStations.length, 0);
  assert.equal(filtered.body.datasets.botanicalPlots.length, 0);
  for (const cam of filtered.body.datasets.trailCameras) {
    assert.deepEqual(Object.keys(cam.detectionsByYear), ['2024', '2025']);
  }

  assert.equal((await request('/snapshot?datasets=invalidName')).status, 400);
  assert.equal((await request('/snapshot?since=not-a-date')).status, 400);
});

test('H3 summary route supports custom resolution and metric and validates input', async () => {
  const request = install({ env: {} });
  const res8 = await request('/h3?res=8&metric=meanNdre');
  assert.equal(res8.status, 200);
  assert.equal(res8.body.resolution, 8);
  assert.equal(res8.body.metric, 'meanNdre');
  assert.ok(res8.body.cells.length > 0);
  for (const cell of res8.body.cells) {
    assert.equal(getResolution(cell.h3Index), 8);
  }
  assert.equal((await request('/h3?res=15')).status, 400);
  assert.equal((await request('/h3?metric=bogus')).status, 400);
});

test('series endpoint serves probe vs weather-only stations, cameras, plots, and rejects bad ids', async () => {
  const request = install({ now: () => 1_750_000_000_000, env: {} });

  const probe = await request(
    '/series/weatherStations/wx-floodplain-01?hours=24',
  );
  assert.equal(probe.status, 200);
  assert.equal(probe.body.hasSoilProbe, true);
  assert.equal(probe.body.points.length, 24);
  assert.equal(typeof probe.body.points[0].soilVwcPct, 'number');

  const noProbe = await request(
    '/series/weatherStations/wx-slough-02?hours=12',
  );
  assert.equal(noProbe.status, 200);
  assert.equal(noProbe.body.hasSoilProbe, false);
  assert.equal(noProbe.body.points.length, 12);
  assert.equal(noProbe.body.points[0].soilVwcPct, null);

  const camSeries = await request('/series/trailCameras/cam-north-bench-04');
  assert.equal(camSeries.status, 200);
  assert.ok(camSeries.body.points.length >= 6);

  const plotSeries = await request(
    '/series/botanicalPlots/plot-woodchuck-exclosure-05',
  );
  assert.equal(plotSeries.status, 200);
  assert.equal(plotSeries.body.treatment, 'exclosure');
  assert.ok(plotSeries.body.points.length >= 5);

  assert.equal(
    (await request('/series/weatherStations/does-not-exist')).status,
    404,
  );
  assert.equal((await request('/series/unknown/wx-floodplain-01')).status, 400);
  assert.equal(
    (await request('/series/weatherStations/bad%20id!')).status,
    400,
  );
  assert.equal(
    (await request('/series/weatherStations/wx-floodplain-01?hours=9999'))
      .status,
    400,
  );
});

test('live BigQuery mode executes parameterized REST queries, coalesces, caches, and serves stale on refresh failure', async () => {
  let clock = 1_000_000;
  let queryCalls = 0;
  let failUpstream = false;
  let releasePending;
  const gate = new Promise((resolve) => {
    releasePending = resolve;
  });

  const makeBqResponse = (fields, rows) =>
    Response.json({
      jobComplete: true,
      schema: { fields },
      rows: rows.map((vals) => ({ f: vals.map((v) => ({ v })) })),
    });

  const request = install({
    now: () => clock,
    env: {
      MPG_BIGQUERY_PROJECT: 'mpg-science-prod',
      MPG_BIGQUERY_DATASET: 'mpg_ranch_mirror',
      MPG_BIGQUERY_ACCESS_TOKEN: 'secret-token-value',
    },
    fetchImpl: async (url, options) => {
      queryCalls++;
      assert.equal(
        url,
        'https://bigquery.googleapis.com/bigquery/v2/projects/mpg-science-prod/queries',
      );
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer secret-token-value');
      if (queryCalls <= 3) await gate;
      if (failUpstream) throw new Error('network down');
      const body = JSON.parse(options.body);
      assert.equal(body.useLegacySql, false);
      if (body.query.includes('trail_cameras')) {
        return makeBqResponse(
          [
            { name: 'id', type: 'STRING' },
            { name: 'name', type: 'STRING' },
            { name: 'lat', type: 'FLOAT64' },
            { name: 'lon', type: 'FLOAT64' },
            { name: 'elevation_m', type: 'FLOAT64' },
            { name: 'latest_species', type: 'STRING' },
            { name: 'total_detections', type: 'INT64' },
            { name: 'detections_by_year', type: 'JSON' },
          ],
          [
            [
              'cam-live-1',
              'Live Elk Ridge',
              '46.71',
              '-114.02',
              '1350',
              'Elk',
              '142',
              JSON.stringify({ 2025: 142 }),
            ],
          ],
        );
      }
      if (body.query.includes('weather_soil_stations')) {
        return makeBqResponse(
          [
            { name: 'id', type: 'STRING' },
            { name: 'name', type: 'STRING' },
            { name: 'lat', type: 'FLOAT64' },
            { name: 'lon', type: 'FLOAT64' },
            { name: 'has_soil_probe', type: 'BOOL' },
            { name: 'temp_c', type: 'FLOAT64' },
            { name: 'soil_vwc_pct', type: 'FLOAT64' },
          ],
          [
            [
              'wx-live-1',
              'Live Probe',
              '46.705',
              '-114.055',
              'true',
              '11.5',
              '21.3',
            ],
            [
              'wx-live-2',
              'Live Met',
              '46.715',
              '-114.01',
              'false',
              '9.2',
              null,
            ],
          ],
        );
      }
      return makeBqResponse(
        [
          { name: 'id', type: 'STRING' },
          { name: 'name', type: 'STRING' },
          { name: 'treatment', type: 'STRING' },
          { name: 'ring', type: 'JSON' },
          { name: 'native_cover_pct', type: 'FLOAT64' },
        ],
        [
          [
            'plot-live-1',
            'Live Plot',
            'restored',
            JSON.stringify([
              [-114.04, 46.7],
              [-114.038, 46.7],
              [-114.038, 46.702],
              [-114.04, 46.7],
            ]),
            '76.5',
          ],
        ],
      );
    },
  });

  // Status never leaks the access token
  const status = await request('/status');
  assert.equal(status.status, 200);
  assert.equal(status.body.mode, 'live');
  assert.equal(status.body.project, 'mpg-science-prod');
  assert.ok(!status.rawBody.includes('secret-token-value'));

  // Concurrent requests coalesce into a single set of 3 BigQuery table queries
  const pendingA = request('/snapshot');
  const pendingB = request('/snapshot');
  releasePending();
  const [resA, resB] = await Promise.all([pendingA, pendingB]);
  assert.equal(resA.status, 200);
  assert.equal(resB.status, 200);
  assert.equal(queryCalls, 3);
  assert.equal(resA.body.mode, 'live');
  assert.equal(resA.body.datasets.trailCameras[0].id, 'cam-live-1');
  assert.ok(isValidCell(resA.body.datasets.trailCameras[0].h3Index));
  assert.equal(
    resA.body.datasets.weatherStations[0].moistureConfidence,
    'probe',
  );
  assert.equal(
    resA.body.datasets.weatherStations[1].moistureConfidence,
    'estimated',
  );
  assert.equal(resA.body.datasets.weatherStations[1].soilVwcPct, null);

  // Within TTL: served from cache without hitting BigQuery
  const cached = await request('/snapshot');
  assert.equal(cached.status, 200);
  assert.equal(queryCalls, 3);

  // After TTL expires + upstream outage: serves stale snapshot with X-Data-Stale
  clock += 301_000;
  failUpstream = true;
  const stale = await request('/snapshot');
  assert.equal(stale.status, 200);
  assert.equal(stale.body.stale, true);
  assert.equal(stale.headers['x-data-stale'], 'true');
  assert.equal(stale.body.datasets.trailCameras[0].id, 'cam-live-1');
});

test('same-site gate, method guard, rate limit, unknown route, and disk cache work', async () => {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mpg-bq-cache-'));
  try {
    const request = install({ env: {}, cacheDir: tempDir });

    const crossSite = await request('/status', {
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    assert.equal(crossSite.status, 403);

    const foreignOrigin = await request('/status', {
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(foreignOrigin.status, 403);

    const post = await request('/snapshot', { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.allow, 'GET');

    const unknown = await request('/does-not-exist');
    assert.equal(unknown.status, 404);

    // Populate disk cache
    assert.equal((await request('/snapshot')).status, 200);
    const files = await fsp.readdir(tempDir);
    assert.ok(files.some((name) => name.endsWith('.json')));

    // Per-IP rate limit (120/min)
    const rateRequest = install({ env: {} });
    for (let i = 0; i < 120; i++) {
      assert.equal(
        (await rateRequest('/status', { peer: '10.0.0.5' })).status,
        200,
      );
    }
    const limited = await rateRequest('/status', { peer: '10.0.0.5' });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers['retry-after'], '60');
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true });
  }
});
