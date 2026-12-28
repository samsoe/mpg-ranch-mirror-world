import assert from 'node:assert/strict';
import test from 'node:test';
import { createStubRenderer } from '../../render/stub/index.js';
import { createSceneHost } from '../../render/rendererOf.js';
import { createMpgTrailCamerasLayer } from './trailCameras.js';
import { createMpgWeatherSoilLayer } from './weatherSoil.js';
import { createMpgBotanicalPlotsLayer } from './botanicalPlots.js';
import { createMpgOdmOverlayLayer } from '../mpgImagery/odmOverlay.js';
import {
  createApplicationMpgBotanicalPlots,
  createApplicationMpgOdmOverlay,
  createApplicationMpgTrailCameras,
  createApplicationMpgWeatherSoil,
} from '../../app/layers/mpgRanch.js';

const MOCK_TRAIL_CAMERAS = [
  {
    id: 'cam-north-ridge',
    name: 'North Ridge Saddle',
    lat: 46.701,
    lon: -114.018,
    elevationM: 1290,
    habitat: 'bunchgrass ridge',
    cameraYearStart: 2018,
    totalDetections: 1420,
    latestTimestamp: '2026-12-20T06:15:00Z',
    latestSpecies: 'Cervus canadensis',
    speciesGroup: 'elk',
    recentSpecies: ['Cervus canadensis', 'Odocoileus hemionus'],
    detectionsByYear: { 2024: 410, 2025: 530 },
    h3Index: '89268a4d2b3ffff',
    notes: 'High winter elk corridor',
  },
  {
    id: 'cam-floodplain',
    name: 'Bitterroot Floodplain',
    lat: 46.688,
    lon: -114.041,
    elevationM: 965,
    habitat: 'riparian cottonwood',
    cameraYearStart: 2019,
    totalDetections: 890,
    latestTimestamp: '2026-12-22T04:10:00Z',
    latestSpecies: 'Ursus americanus',
    speciesGroup: 'bear',
    recentSpecies: ['Ursus americanus', 'Odocoileus virginianus'],
    detectionsByYear: { 2024: 320, 2025: 290 },
    h3Index: '89268a4d28bffff',
    notes: 'Riparian travel lane',
  },
  {
    id: 'cam-cougar-draw',
    name: 'Cougar Draw',
    lat: 46.695,
    lon: -114.028,
    elevationM: 1140,
    habitat: 'ponderosa draw',
    cameraYearStart: 2020,
    totalDetections: 245,
    latestTimestamp: '2026-12-21T23:40:00Z',
    latestSpecies: 'Puma concolor',
    speciesGroup: 'predator',
    recentSpecies: ['Puma concolor', 'Canis latrans'],
    detectionsByYear: { 2024: 95, 2025: 110 },
    h3Index: '89268a4d2afffff',
    notes: 'Timbered predator ambush draw',
  },
];

const MOCK_WEATHER_STATIONS = [
  {
    id: 'wx-baldy',
    name: 'Baldy Ridge Probe',
    lat: 46.705,
    lon: -114.012,
    elevationM: 1410,
    aspect: 'S',
    slopeDeg: 18,
    hasSoilProbe: true,
    tempC: 4.5,
    rhPct: 58,
    windMps: 6.2,
    precipMm24h: 1.4,
    soilVwcPct: 22.8,
    soilTempC: 3.1,
    moistureConfidence: 'probe',
    observedAt: '2026-12-28T00:00:00Z',
    h3Index: '89268a4d2b7ffff',
    notes: 'Direct 15 cm VWC probe',
  },
  {
    id: 'wx-orchard',
    name: 'Orchard Weather Station',
    lat: 46.686,
    lon: -114.036,
    elevationM: 980,
    aspect: 'W',
    slopeDeg: 4,
    hasSoilProbe: false,
    tempC: 8.2,
    rhPct: 49,
    windMps: 2.1,
    precipMm24h: 0,
    soilVwcPct: null,
    soilTempC: null,
    moistureConfidence: 'estimated',
    observedAt: '2026-12-28T00:00:00Z',
    h3Index: '89268a4d28fffff',
    notes: 'Weather-only station without buried probe',
  },
];

const MOCK_BOTANICAL_PLOTS = [
  {
    id: 'plot-restored-1',
    name: 'South Bench Bunchgrass',
    treatment: 'restored',
    lat: 46.692,
    lon: -114.025,
    elevationM: 1120,
    ring: [
      [-114.026, 46.6915],
      [-114.024, 46.6915],
      [-114.024, 46.6925],
      [-114.026, 46.6925],
    ],
    nativeCoverPct: 74,
    invasiveCoverPct: 8,
    shrubHeightCm: 42,
    dominantSpecies: 'Pseudoroegneria spicata',
    surveyYear: 2025,
    h3Index: '89268a4d2a3ffff',
    notes: 'Native bunchgrass seeding succeeded',
  },
  {
    id: 'plot-invasive-2',
    name: 'Knapweed Bench Watch',
    treatment: 'invasive-watch',
    lat: 46.698,
    lon: -114.031,
    elevationM: 1090,
    ring: [
      [-114.032, 46.6975],
      [-114.03, 46.6975],
      [-114.03, 46.6985],
      [-114.032, 46.6985],
    ],
    nativeCoverPct: 28,
    invasiveCoverPct: 54,
    shrubHeightCm: 19,
    dominantSpecies: 'Centaurea stoebe',
    surveyYear: 2025,
    h3Index: '89268a4d2abffff',
    notes: 'Spotted knapweed monitoring block',
  },
];

const MOCK_ODM_ITEMS = [
  {
    id: 'odm-2025-05-north',
    title: 'North Ridge Spring Flight',
    date: '2025-05-18',
    season: 'spring',
    gsdCm: 3.1,
    gcpVerified: true,
    verticalDatum: 'NAVD88',
    crs: 'EPSG:32612',
    bbox: { west: -114.05, south: 46.67, east: -113.99, north: 46.72 },
    products: ['rgb', 'ndvi', 'ndre', 'chm'],
  },
  {
    id: 'odm-2024-08-north',
    title: 'North Ridge Late-Summer Flight',
    date: '2024-08-22',
    season: 'summer',
    gsdCm: 2.9,
    gcpVerified: true,
    verticalDatum: 'NAVD88',
    crs: 'EPSG:32612',
    bbox: [-114.05, 46.67, -113.99, 46.72],
    products: ['rgb', 'ndvi', 'ndre', 'chm'],
  },
];

function createHarness() {
  const renderer = createStubRenderer();
  const { host, release } = createSceneHost(renderer, { container: {} });
  let invalidations = 0;
  const panel = Object.freeze({
    invalidate() {
      invalidations += 1;
    },
  });

  const clickListeners = new Set();
  const fakeInput = () => ({
    onClick(fn) {
      clickListeners.add(fn);
      return () => clickListeners.delete(fn);
    },
  });

  const owners = new Map();
  const fakePicking = {
    registerPickOwner(id, predicate) {
      owners.set(id, predicate);
    },
    unregisterPickOwner(id) {
      owners.delete(id);
    },
    resolvePickId(hit) {
      return hit && !hit.surface && hit.id != null ? String(hit.id) : null;
    },
    isOwnedByOtherLayer(layerId, pickId) {
      for (const [ownerId, predicate] of owners) {
        if (ownerId !== layerId && predicate(pickId)) return true;
      }
      return false;
    },
    clickCard() {
      return null;
    },
  };

  const openedCards = [];
  const closedCards = [];
  const openCard = (item) => {
    openedCards.push(item);
    return true;
  };
  const closeCard = (match) => {
    closedCards.push(match);
    return true;
  };

  const fireClick = (hit) => {
    const event = { topHit: hit, drawHit: hit };
    for (const fn of [...clickListeners]) fn(event);
  };

  const allSets = () =>
    renderer.testing.sets().map((id) => renderer.testing.setRecord(id));
  const setsOfKind = (kind) => allSets().filter((s) => s && s.kind === kind);

  return {
    renderer,
    host,
    release,
    panel,
    allSets,
    setsOfKind,
    get invalidations() {
      return invalidations;
    },
    resetInvalidations() {
      invalidations = 0;
    },
    fakeInput,
    fakePicking,
    owners,
    openedCards,
    closedCards,
    openCard,
    closeCard,
    fireClick,
    clickListenerCount: () => clickListeners.size,
  };
}

function createMockMpgSource() {
  return {
    async getSnapshot() {
      return {
        mode: 'demo',
        source: 'MPG Ranch BigQuery',
        fetchedAt: 1735344000000,
        stale: false,
        datasets: {
          trailCameras: MOCK_TRAIL_CAMERAS,
          weatherStations: MOCK_WEATHER_STATIONS,
          botanicalPlots: MOCK_BOTANICAL_PLOTS,
          h3Cells: [],
        },
      };
    },
  };
}

function createMockTitilerSource() {
  const calls = { search: 0, template: 0, sample: 0 };
  return {
    calls,
    async searchItems() {
      calls.search += 1;
      return { mode: 'demo', items: MOCK_ODM_ITEMS };
    },
    getTileTemplate(itemId, product, { colormap, rescale } = {}) {
      calls.template += 1;
      const query = new URLSearchParams();
      if (colormap) query.set('colormap', colormap);
      if (rescale) query.set('rescale', rescale);
      const suffix = query.toString() ? `?${query.toString()}` : '';
      return `/api/mpg/titiler/tiles/${itemId}/${product}/{z}/{x}/{y}.png${suffix}`;
    },
    async samplePoint(itemId, product, { lon, lat }) {
      calls.sample += 1;
      return {
        itemId,
        product,
        lon,
        lat,
        value: 0.61,
        unit: 'index',
        interpretation: 'Vigorous canopy',
      };
    },
  };
}

function assertPureRowControls(layer, harness) {
  assert.equal(
    layer.setRowControlsListener,
    undefined,
    `${layer.id} must not define setRowControlsListener`,
  );
  harness.resetInvalidations();
  const first = JSON.stringify(layer.getRowControls());
  const statsBefore = JSON.stringify(layer.getStats());
  const paramsBefore = JSON.stringify(layer.getParams());
  for (let i = 0; i < 3; i++) {
    assert.equal(JSON.stringify(layer.getRowControls()), first);
  }
  assert.equal(JSON.stringify(layer.getStats()), statsBefore);
  assert.equal(JSON.stringify(layer.getParams()), paramsBefore);
  assert.equal(
    harness.invalidations,
    0,
    `${layer.id}: getRowControls() must not invalidate panel`,
  );
}

test('trailCameras layer: lifecycle, species filter, click picking, selection and cleanup', async () => {
  const h = createHarness();
  const layer = createMpgTrailCamerasLayer({
    source: createMockMpgSource(),
    picking: h.fakePicking,
    pointer: { isPointerFree: () => true },
    input: h.fakeInput,
    openCard: h.openCard,
    closeCard: h.closeCard,
  });

  assert.equal(layer.id, 'mpg-trail-cameras');
  assert.equal(layer.setRowControlsListener, undefined);
  assert.equal(layer.getMapSwatch().length, 4);

  layer.init(h.host, { panel: h.panel });
  const pointSets = () => h.setsOfKind('points');
  assert.equal(pointSets().length, 1);
  assert.equal(pointSets()[0].show, false);

  layer.enable();
  assert.equal(pointSets()[0].show, true);
  assert.equal(h.clickListenerCount(), 1);
  assert.ok(h.owners.has('mpg-trail-cameras'));

  assert.equal(await layer.update(), true);
  assert.equal(pointSets()[0].items.size, 3);
  assert.equal(layer.getStats().count, 3);
  assert.ok(h.invalidations >= 1);

  assertPureRowControls(layer, h);
  const controls = layer.getRowControls();
  assert.deepEqual(
    controls.chips.map((c) => c.params.species),
    ['all', 'elk', 'deer', 'bear', 'predator'],
  );

  // Filter by species
  h.resetInvalidations();
  assert.equal(layer.setParams({ species: 'elk' }), true);
  assert.equal(h.invalidations, 1);
  assert.equal(pointSets()[0].items.size, 1);
  assert.equal(layer.getStats().count, 1);
  assert.equal(layer.getAnalystRecords().length, 1);
  assert.ok(layer.getAnalystFields().includes('speciesGroup'));

  // No-op setParams does not invalidate
  h.resetInvalidations();
  assert.equal(layer.setParams({ species: 'elk' }), true);
  assert.equal(h.invalidations, 0);
  // Invalid species rejected
  assert.equal(layer.setParams({ species: 'unicorn' }), false);

  // Click picking selects and opens card
  h.fireClick({
    set: pointSets()[0].id,
    id: 'mpg-cam:cam-north-ridge',
    surface: false,
  });
  assert.equal(layer.isSelected('cam-north-ridge'), true);
  assert.equal(h.openedCards.length, 1);
  assert.equal(h.openedCards[0].layerId, 'mpg-trail-cameras');
  assert.equal(h.openedCards[0].id, 'cam-north-ridge');
  const selectedItem = pointSets()[0].items.get('mpg-cam:cam-north-ridge');
  assert.equal(selectedItem.outlineWidth, 3);

  // Clear selection closes card
  assert.equal(layer.clearSelection('other-id'), false);
  assert.equal(layer.clearSelection('cam-north-ridge'), true);
  assert.equal(layer.isSelected('cam-north-ridge'), false);
  assert.equal(h.closedCards.length, 1);

  // pickById works on visible records
  assert.equal(layer.pickById('cam-north-ridge', { center: false }), true);
  assert.equal(layer.isSelected('cam-north-ridge'), true);
  assert.equal(layer.pickById('cam-floodplain', { center: false }), false);

  // Disable hides points, clears selection, removes listener
  layer.disable();
  assert.equal(pointSets()[0].show, false);
  assert.equal(layer.isSelected('cam-north-ridge'), false);
  assert.equal(h.clickListenerCount(), 0);
  assert.equal(layer.getAnalystRecords().length, 0);

  // Destroy disposes draw set
  layer.destroy();
  assert.equal(pointSets().length, 0);
  h.release();
});

test('weatherSoil layer: sparse soil probe emphasis, metric switching and selection', async () => {
  const h = createHarness();
  const layer = createMpgWeatherSoilLayer({
    source: createMockMpgSource(),
    picking: h.fakePicking,
    pointer: { isPointerFree: () => true },
    input: h.fakeInput,
    openCard: h.openCard,
    closeCard: h.closeCard,
  });

  layer.init(h.host, { panel: h.panel });
  layer.enable();
  assert.equal(await layer.update(), true);

  const pointSet = () => h.setsOfKind('points')[0];
  assert.equal(pointSet().items.size, 2);

  // Switch to soil metric: probe station glows cyan, weather-only is muted/hollow
  h.resetInvalidations();
  assert.equal(layer.setParams({ metric: 'soil' }), true);
  assert.equal(h.invalidations, 1);

  const probeItem = pointSet().items.get('mpg-wx:wx-baldy');
  const weatherOnlyItem = pointSet().items.get('mpg-wx:wx-orchard');
  assert.ok(probeItem.pixelSize > weatherOnlyItem.pixelSize);
  assert.ok(
    probeItem.color[3] > 0.9 && weatherOnlyItem.color[3] < 0.4,
    'probe station should be solid bright fill while weather-only station is hollow/muted',
  );

  const swatch = layer.getMapSwatch();
  assert.equal(
    swatch.some((dot) => dot.hollow === true),
    true,
  );

  assertPureRowControls(layer, h);
  const controls = layer.getRowControls();
  assert.match(controls.info, /1\/2/);
  assert.match(controls.info, /proxy/i);
  assert.equal(controls.legend.length, 2);

  // Switch to wind & precip
  assert.equal(layer.setParams({ metric: 'wind' }), true);
  assert.equal(layer.setParams({ metric: 'precip' }), true);
  assert.equal(layer.setParams({ metric: 'invalid' }), false);

  // Selection via pickById and clearSelection
  assert.equal(layer.pickById('wx-baldy', { center: false }), true);
  assert.equal(layer.isSelected('wx-baldy'), true);
  assert.equal(h.openedCards.at(-1).record.hasSoilProbe, true);
  assert.equal(layer.clearSelection('wx-baldy'), true);
  assert.equal(layer.isSelected('wx-baldy'), false);

  layer.destroy();
  assert.equal(h.allSets().length, 0);
  h.release();
});

test('botanicalPlots layer: draped shapes + closed ECEF outlines, treatment filter and picking', async () => {
  const h = createHarness();
  const layer = createMpgBotanicalPlotsLayer({
    source: createMockMpgSource(),
    picking: h.fakePicking,
    pointer: { isPointerFree: () => true },
    input: h.fakeInput,
    openCard: h.openCard,
    closeCard: h.closeCard,
  });

  layer.init(h.host, { panel: h.panel });
  layer.enable();
  assert.equal(await layer.update(), true);

  const shapeSet = () => h.setsOfKind('shapes')[0];
  const lineSet = () => h.setsOfKind('lines')[0];

  assert.equal(shapeSet().items.size, 2);
  assert.equal(lineSet().items.size, 2);

  const shape = shapeSet().items.get('mpg-plot:plot-restored-1');
  assert.equal(shape.geometry.kind, 'polygon');
  assert.equal(shape.height, 'clampGround');
  assert.equal(shape.clampTo, 'both');

  const outline = lineSet().items.get('mpg-plot:plot-restored-1:outline');
  assert.equal(outline.mode, 'draped');
  assert.equal(outline.positions.length, 5, 'ring should be closed in ECEF');
  assert.ok(Number.isFinite(outline.positions[0].x));

  // Clicking outline selects the plot too
  h.fireClick({
    set: lineSet().id,
    id: 'mpg-plot:plot-restored-1:outline',
    surface: false,
  });
  assert.equal(layer.isSelected('plot-restored-1'), true);
  assert.equal(h.openedCards.length, 1);
  assert.equal(h.openedCards[0].id, 'plot-restored-1');

  // Filtering out the selected treatment clears selection
  h.resetInvalidations();
  assert.equal(layer.setParams({ treatment: 'invasive-watch' }), true);
  assert.equal(h.invalidations, 1);
  assert.equal(layer.isSelected('plot-restored-1'), false);
  assert.equal(shapeSet().items.size, 1);
  assert.equal(lineSet().items.size, 1);
  assert.equal(layer.getAnalystRecords().length, 1);

  assertPureRowControls(layer, h);
  assert.equal(layer.getMapSwatch().length, 4);

  layer.destroy();
  assert.equal(h.allSets().length, 0);
  h.release();
});

test('odmOverlay layer: imagery tiling, live alpha slider without re-adding, band & flight switches', async () => {
  const h = createHarness();
  const titiler = createMockTitilerSource();
  const layer = createMpgOdmOverlayLayer({
    source: titiler,
  });

  layer.init(h.host, { panel: h.panel });
  layer.enable();
  assert.equal(await layer.update(), true);

  const imageryList = () => h.renderer.globe.imagery.list();
  assert.equal(imageryList().length, 1);
  const firstLayer = imageryList()[0];
  assert.equal(firstLayer.spec.kind, 'xyz');
  assert.equal(firstLayer.spec.tiling, 'webMercator');
  assert.equal(firstLayer.spec.minLevel, 11);
  assert.equal(firstLayer.spec.maxLevel, 20);
  assert.deepEqual(firstLayer.spec.rectangle, MOCK_ODM_ITEMS[0].bbox);
  assert.equal(firstLayer.alpha, 0.82);

  // Changing opacity updates alpha live WITHOUT re-adding the imagery layer
  h.resetInvalidations();
  assert.equal(layer.setParams({ opacity: 45 }), true);
  assert.equal(h.invalidations, 1);
  assert.equal(imageryList().length, 1);
  assert.equal(
    imageryList()[0],
    firstLayer,
    'opacity change must mutate owned.alpha in place without re-adding',
  );
  assert.equal(firstLayer.alpha, 0.45);

  // Switching band replaces the tile layer with new template
  h.resetInvalidations();
  assert.equal(layer.setParams({ product: 'ndre' }), true);
  assert.equal(h.invalidations, 1);
  assert.equal(imageryList().length, 1);
  assert.notEqual(imageryList()[0], firstLayer);
  assert.match(imageryList()[0].spec.url, /\/ndre\/\{z\}\/\{x\}\/\{y\}\.png/);
  assert.equal(imageryList()[0].alpha, 0.45);

  // Switching flight replaces the tile layer
  const ndreLayer = imageryList()[0];
  assert.equal(layer.setParams({ flightId: 'odm-2024-08-north' }), true);
  assert.equal(imageryList().length, 1);
  assert.notEqual(imageryList()[0], ndreLayer);
  assert.match(imageryList()[0].spec.url, /odm-2024-08-north\/ndre/);

  // Row controls include Band chips, dynamic Flight chips, Opacity slider, GCP/CRS/band info
  assertPureRowControls(layer, h);
  const controls = layer.getRowControls();
  assert.ok(controls.chips.some((c) => c.id === 'product-chm'));
  assert.ok(controls.chips.some((c) => c.id === 'flight-odm-2025-05-north'));
  assert.ok(controls.chips.some((c) => c.id === 'flight-odm-2024-08-north'));
  assert.equal(controls.slider.id, 'opacity');
  assert.equal(controls.slider.value, 45);
  assert.match(controls.info, /GCP-verified/);
  assert.match(controls.info, /EPSG:32612/);
  assert.match(controls.info, /NAVD88/);
  assert.match(controls.info, /NDRE Red Edge/);

  // Map stack drape surface monitoring
  let currentSurface = 'none';
  let notifyMapStack = null;
  layer.attachMapStackController({
    getDrapeSurface: () => currentSurface,
    subscribe(cb) {
      notifyMapStack = cb;
      return () => {
        notifyMapStack = null;
      };
    },
  });
  notifyMapStack?.();
  assert.ok(layer.getStats().error);
  currentSurface = 'globe';
  notifyMapStack?.();
  assert.equal(layer.getStats().error, null);

  // Point sampling forwards to TiTiler source
  const sample = await layer.samplePoint({ lon: -114.02, lat: 46.69 });
  assert.equal(sample.product, 'ndre');
  assert.equal(sample.itemId, 'odm-2024-08-north');

  // Disable and destroy remove imagery cleanly
  layer.disable();
  assert.equal(imageryList().length, 0);
  layer.destroy();
  assert.equal(notifyMapStack, null);
  h.release();
});

test('application adapters wire all 4 MPG Ranch layers cleanly', () => {
  const source = createMockMpgSource();
  const titiler = createMockTitilerSource();
  const layers = [
    createApplicationMpgTrailCameras({ source }),
    createApplicationMpgWeatherSoil({ source }),
    createApplicationMpgBotanicalPlots({ source }),
    createApplicationMpgOdmOverlay({ source: titiler }),
  ];
  assert.deepEqual(
    layers.map((l) => l.id),
    [
      'mpg-trail-cameras',
      'mpg-weather-soil',
      'mpg-botanical-plots',
      'mpg-odm-overlay',
    ],
  );
  for (const l of layers) {
    assert.equal(l.setRowControlsListener, undefined);
  }
});
