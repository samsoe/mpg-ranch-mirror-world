import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { MPG_RANCH_BOUNDS } from '../../src/layers/mpgRanch/records.js';
import { isAllowedCogUrl } from './mpgTitiler/catalog.mjs';
import { mpgTitilerProxy } from './mpgTitiler.js';

function install(options = {}, hook = 'configureServer') {
  let handler;
  const plugin = mpgTitilerProxy(options);
  assert.equal(typeof plugin.configureServer, 'function');
  assert.equal(typeof plugin.configurePreviewServer, 'function');
  plugin[hook]({
    middlewares: {
      use(route, callback) {
        assert.equal(route, '/api/mpg/titiler');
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
      buffer: Buffer.alloc(0),
      body: null,
      setHeader(name, value) {
        this.headers[name.toLowerCase()] = value;
      },
      writeHead(status, hdrs = {}) {
        this.statusCode = status;
        for (const [k, v] of Object.entries(hdrs))
          this.headers[k.toLowerCase()] = v;
      },
      end(chunk) {
        if (chunk === undefined || chunk === null) {
          this.buffer = Buffer.alloc(0);
          this.body = null;
          return;
        }
        this.buffer = Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(String(chunk));
        if ((this.headers['content-type'] || '').includes('application/json')) {
          this.body = JSON.parse(this.buffer.toString('utf8'));
        }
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

function lonLatToTile(lon, lat, z) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  );
  return { z, x, y };
}

function parsePngChunks(buf) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.subarray(0, 8).equals(sig), 'valid PNG signature');
  const chunks = [];
  let offset = 8;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    chunks.push({ type, data });
    offset += 12 + length;
  }
  return chunks;
}

for (const hook of ['configureServer', 'configurePreviewServer']) {
  test(`${hook}: status and STAC catalog expose 3 GCP-verified EPSG:32612 flights inside ranch bounds`, async () => {
    const request = install({ now: () => 1_700_000_000_000, env: {} }, hook);

    const status = await request('/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.mode, 'fixture');
    assert.equal(status.body.crs, 'EPSG:32612');
    assert.equal(status.body.verticalDatum, 'NAVD88');
    assert.equal(status.body.gsdCm, 1.3);
    assert.equal(status.body.itemCount, 3);
    assert.deepEqual(status.body.products, ['rgb', 'ndvi', 'ndre', 'chm']);

    const list = await request('/stac/items');
    assert.equal(list.status, 200);
    assert.equal(list.body.count, 3);
    assert.deepEqual(
      list.body.items.map((item) => item.id),
      ['mpg-2023-06-spring', 'mpg-2024-08-summer', 'mpg-2025-05-snowmelt'],
    );
    for (const item of list.body.items) {
      assert.equal(item.crs, 'EPSG:32612');
      assert.equal(item.verticalDatum, 'NAVD88');
      assert.equal(item.gsdCm, 1.3);
      assert.equal(item.gcpVerified, true);
      assert.deepEqual(item.products, ['rgb', 'ndvi', 'ndre', 'chm']);
      const [west, south, east, north] = item.bbox;
      assert.ok(west >= MPG_RANCH_BOUNDS.west && east <= MPG_RANCH_BOUNDS.east);
      assert.ok(
        south >= MPG_RANCH_BOUNDS.south && north <= MPG_RANCH_BOUNDS.north,
      );
      assert.equal(item.assets, undefined, 'raw COG URLs are not exposed');
    }

    // Filter by datetime and bbox
    const filtered2024 = await request('/stac/items?datetime=2024');
    assert.equal(filtered2024.status, 200);
    assert.deepEqual(
      filtered2024.body.items.map((i) => i.id),
      ['mpg-2024-08-summer'],
    );

    const outsideBbox = await request('/stac/items?bbox=-10,10,-9,11');
    assert.equal(outsideBbox.status, 200);
    assert.equal(outsideBbox.body.count, 0);

    assert.equal((await request('/stac/items?bbox=bad')).status, 400);
    assert.equal((await request('/stac/items?product=thermal')).status, 400);
  });
}

test('offline fixture mode generates valid 256x256 RGBA PNG tiles inside bbox and 204 outside', async () => {
  const request = install({ env: {} });
  const ranchTile = lonLatToTile(-114.025, 46.705, 13);

  // Tile outside MPG Ranch returns 204 No Content
  const outside = await request('/tiles/mpg-2023-06-spring/ndvi/13/0/0.png');
  assert.equal(outside.status, 204);
  assert.equal(outside.buffer.byteLength, 0);

  // All 4 products render valid 256x256 RGBA PNGs with non-empty ranch pixels
  for (const product of ['rgb', 'ndvi', 'ndre', 'chm']) {
    const res = await request(
      `/tiles/mpg-2023-06-spring/${product}/${ranchTile.z}/${ranchTile.x}/${ranchTile.y}.png`,
    );
    assert.equal(res.status, 200, `${product} tile 200`);
    assert.equal(res.headers['content-type'], 'image/png');
    assert.ok(res.buffer.byteLength > 200);

    const chunks = parsePngChunks(res.buffer);
    const ihdr = chunks.find((c) => c.type === 'IHDR');
    const idat = chunks.find((c) => c.type === 'IDAT');
    const iend = chunks.find((c) => c.type === 'IEND');
    assert.ok(ihdr && idat && iend);
    assert.equal(ihdr.data.readUInt32BE(0), 256);
    assert.equal(ihdr.data.readUInt32BE(4), 256);
    assert.equal(ihdr.data[8], 8);
    assert.equal(ihdr.data[9], 6);

    const raw = inflateSync(idat.data);
    assert.equal(raw.byteLength, 256 * (1 + 256 * 4));
    let opaquePixels = 0;
    for (let py = 0; py < 256; py++) {
      const rowOffset = py * (1 + 256 * 4);
      for (let px = 0; px < 256; px++) {
        if (raw[rowOffset + 1 + px * 4 + 3] > 0) opaquePixels++;
      }
    }
    assert.ok(opaquePixels > 1000, `${product} tile has rendered pixels`);
  }

  // Rescale query param accepted, invalid params rejected
  const rescaled = await request(
    `/tiles/mpg-2024-08-summer/ndre/${ranchTile.z}/${ranchTile.x}/${ranchTile.y}.png?rescale=0.1,0.7&colormap=viridis`,
  );
  assert.equal(rescaled.status, 200);
  assert.equal(
    (
      await request(
        `/tiles/mpg-2024-08-summer/ndre/${ranchTile.z}/${ranchTile.x}/${ranchTile.y}.png?rescale=0.8,0.1`,
      )
    ).status,
    400,
  );
  assert.equal(
    (await request(`/tiles/mpg-2024-08-summer/ndre/13/999999/0.png`)).status,
    400,
  );
});

test('info and point sampling return realistic elevation & seasonal values', async () => {
  const request = install({ env: {} });

  const info = await request('/info/mpg-2025-05-snowmelt/chm');
  assert.equal(info.status, 200);
  assert.equal(info.body.crs, 'EPSG:32612');
  assert.equal(info.body.units, 'm');
  assert.equal(info.body.gcpVerified, true);

  // Riparian floodplain vs Mount Baldy summit
  const riparian = await request(
    '/point/mpg-2023-06-spring/ndvi?lon=-114.058&lat=46.705',
  );
  const summit = await request(
    '/point/mpg-2023-06-spring/ndvi?lon=-113.987&lat=46.719',
  );
  assert.equal(riparian.status, 200);
  assert.equal(summit.status, 200);
  assert.equal(riparian.body.insideBounds, true);
  assert.equal(summit.body.insideBounds, true);
  assert.ok(riparian.body.elevationM < 1050);
  assert.ok(summit.body.elevationM > 1700);
  assert.ok(riparian.body.value > summit.body.value);

  // Seasonal contrast: spring > summer NDVI at same bench coordinate
  const springBench = await request(
    '/point/mpg-2023-06-spring/ndvi?lon=-114.032&lat=46.698',
  );
  const summerBench = await request(
    '/point/mpg-2024-08-summer/ndvi?lon=-114.032&lat=46.698',
  );
  assert.ok(springBench.body.value > summerBench.body.value);

  // RGB returns 3-channel tuple; outside bounds returns insideBounds: false
  const rgbPoint = await request(
    '/point/mpg-2025-05-snowmelt/rgb?lon=-114.025&lat=46.705',
  );
  assert.equal(rgbPoint.status, 200);
  assert.equal(rgbPoint.body.value.length, 3);

  const outsidePoint = await request(
    '/point/mpg-2023-06-spring/ndre?lon=-112.0&lat=45.0',
  );
  assert.equal(outsidePoint.status, 200);
  assert.equal(outsidePoint.body.insideBounds, false);
  assert.equal(outsidePoint.body.value, null);

  assert.equal(
    (await request('/point/mpg-2023-06-spring/ndre?lon=abc&lat=46.7')).status,
    400,
  );
  assert.equal((await request('/info/unknown-flight/ndvi')).status, 404);
});

test('SSRF guards reject raw client COG URLs and enforce MPG_COG_ALLOWED_PREFIXES', async () => {
  assert.equal(
    isAllowedCogUrl(
      'https://storage.googleapis.com/mpg-ranch-odm/2023-06-spring/ndvi.cog.tif',
      ['https://storage.googleapis.com/mpg-ranch-odm/'],
    ),
    true,
  );
  assert.equal(
    isAllowedCogUrl(
      'https://storage.googleapis.com/mpg-ranch-odm-evil/ndvi.cog.tif',
      ['https://storage.googleapis.com/mpg-ranch-odm/'],
    ),
    false,
  );
  assert.equal(
    isAllowedCogUrl(
      'https://storage.googleapis.com/mpg-ranch-odm/../other/ndvi.cog.tif',
      ['https://storage.googleapis.com/mpg-ranch-odm/'],
    ),
    false,
  );
  assert.equal(
    isAllowedCogUrl(
      'https://user:pass@storage.googleapis.com/mpg-ranch-odm/ndvi.cog.tif',
      ['https://storage.googleapis.com/mpg-ranch-odm/'],
    ),
    false,
  );
  assert.equal(isAllowedCogUrl('file:///etc/passwd', ['file:///']), false);

  let upstreamCalls = 0;
  const request = install({
    env: {
      MPG_TITILER_URL: 'https://titiler.internal.example',
      MPG_COG_BASE_URL: 'https://evil-bucket.example/odm',
      MPG_COG_ALLOWED_PREFIXES: 'https://storage.googleapis.com/mpg-ranch-odm/',
    },
    fetchImpl: async () => {
      upstreamCalls++;
      return Response.json({});
    },
  });

  // Raw client COG URL query params always rejected with 400
  for (const param of ['url', 'cog', 'src', 'href']) {
    const blocked = await request(
      `/info/mpg-2023-06-spring/ndvi?${param}=https://169.254.169.254/latest/meta-data/`,
    );
    assert.equal(blocked.status, 400);
    assert.equal(blocked.body.error, 'raw_cog_url_not_allowed');
  }

  // Misconfigured COG base outside allowlist fails closed with 403
  const disallowed = await request('/info/mpg-2023-06-spring/ndvi');
  assert.equal(disallowed.status, 403);
  assert.equal(disallowed.body.error, 'cog_url_not_allowed');
  assert.equal(upstreamCalls, 0);
});

test('live TiTiler mode proxies verified catalog COG URLs and enforces same-site and method guards', async () => {
  const seenUrls = [];
  const fakePng = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
  ]);
  const request = install({
    env: {
      MPG_TITILER_URL: 'https://titiler.mpg.example',
      MPG_COG_ALLOWED_PREFIXES: 'https://storage.googleapis.com/mpg-ranch-odm/',
    },
    fetchImpl: async (url, options) => {
      seenUrls.push(url);
      assert.equal(options.redirect, 'error');
      if (url.includes('/cog/info')) {
        return Response.json({
          bounds: [-114.065, 46.674, -113.984, 46.736],
          minzoom: 12,
          maxzoom: 20,
          dtype: 'float32',
          count: 1,
        });
      }
      if (url.includes('/cog/tiles/')) {
        return new Response(fakePng, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.includes('/cog/point/')) {
        return Response.json({ values: [0.642] });
      }
      throw new Error(`Unexpected URL ${url}`);
    },
  });

  const info = await request('/info/mpg-2023-06-spring/ndvi');
  assert.equal(info.status, 200);
  assert.equal(info.body.mode, 'live');
  assert.equal(info.body.minzoom, 12);
  assert.ok(
    seenUrls[0].includes(
      encodeURIComponent(
        'https://storage.googleapis.com/mpg-ranch-odm/2023-06-spring/ndvi.cog.tif',
      ),
    ),
  );

  const ranchTile = lonLatToTile(-114.025, 46.705, 13);
  const tile = await request(
    `/tiles/mpg-2023-06-spring/ndvi/${ranchTile.z}/${ranchTile.x}/${ranchTile.y}.png?colormap=rdylgn`,
  );
  assert.equal(tile.status, 200);
  assert.ok(tile.buffer.equals(fakePng));

  const pt = await request(
    '/point/mpg-2023-06-spring/ndvi?lon=-114.025&lat=46.705',
  );
  assert.equal(pt.status, 200);
  assert.equal(pt.body.mode, 'live');
  assert.equal(pt.body.value, 0.642);

  // Same-site and method guards
  assert.equal(
    (await request('/status', { headers: { 'sec-fetch-site': 'cross-site' } }))
      .status,
    403,
  );
  assert.equal((await request('/status', { method: 'DELETE' })).status, 405);
});
