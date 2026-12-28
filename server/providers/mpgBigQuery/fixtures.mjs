/**
 * Realistic offline fixture dataset for MPG Ranch (Florence / Bitterroot Valley,
 * Western Montana: ~46.675–46.735°N, -114.065 to -113.985°W, climbing from the
 * Bitterroot River floodplain at ~975 m to Mount Baldy at ~1,860 m).
 */
import { cellToLatLng, latLngToCell } from 'h3-js';
import {
  normalizeBotanicalPlot,
  normalizeH3Cell,
  normalizeTrailCamera,
  normalizeWeatherSoilStation,
} from '../../../src/layers/mpgRanch/records.js';

const H3_DEFAULT_RES = 9;

function makePatchRing(lon, lat, halfLonDeg, halfLatDeg, skew = 0) {
  const ring = [
    [
      Number((lon - halfLonDeg + skew).toFixed(6)),
      Number((lat - halfLatDeg).toFixed(6)),
    ],
    [
      Number((lon + halfLonDeg + skew * 0.5).toFixed(6)),
      Number((lat - halfLatDeg * 0.92).toFixed(6)),
    ],
    [
      Number((lon + halfLonDeg * 0.94 - skew).toFixed(6)),
      Number((lat + halfLatDeg).toFixed(6)),
    ],
    [
      Number((lon - halfLonDeg * 0.96 - skew * 0.4).toFixed(6)),
      Number((lat + halfLatDeg * 0.95).toFixed(6)),
    ],
  ];
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
}

const RAW_TRAIL_CAMERAS = [
  {
    id: 'cam-floodplain-01',
    name: 'Bitterroot Cottonwood Crossing',
    lat: 46.7062,
    lon: -114.0584,
    elevationM: 978,
    habitat: 'Riparian cottonwood floodplain',
    cameraYearStart: 2019,
    latestTimestamp: '2026-10-14T13:22:00Z',
    latestSpecies: 'White-tailed deer',
    speciesGroup: 'deer',
    recentSpecies: ['White-tailed deer', 'Black bear', 'Wild turkey', 'Coyote'],
    detectionsByYear: {
      2019: 412,
      2020: 468,
      2021: 503,
      2022: 489,
      2023: 541,
      2024: 582,
      2025: 615,
      2026: 494,
    },
    notes:
      'Active riparian travel corridor along backwater slough; high summer fawn and bear foraging activity.',
  },
  {
    id: 'cam-oxbow-02',
    name: 'North Oxbow Slough',
    lat: 46.7234,
    lon: -114.0531,
    elevationM: 984,
    habitat: 'Floodplain willow marsh',
    cameraYearStart: 2019,
    latestTimestamp: '2026-10-15T06:48:00Z',
    latestSpecies: 'Black bear',
    speciesGroup: 'bear',
    recentSpecies: ['Black bear', 'White-tailed deer', 'Coyote', 'Wild turkey'],
    detectionsByYear: {
      2019: 287,
      2020: 318,
      2021: 356,
      2022: 342,
      2023: 391,
      2024: 425,
      2025: 448,
      2026: 376,
    },
    notes:
      'Heavy hawthorn and chokecherry fruiting draws black bears in late summer and early autumn.',
  },
  {
    id: 'cam-south-river-03',
    name: 'South Floodplain Meadow',
    lat: 46.6828,
    lon: -114.0548,
    elevationM: 981,
    habitat: 'Restored floodplain meadow',
    cameraYearStart: 2020,
    latestTimestamp: '2026-10-13T18:10:00Z',
    latestSpecies: 'Wild turkey',
    speciesGroup: 'other',
    recentSpecies: ['Wild turkey', 'White-tailed deer', 'Coyote'],
    detectionsByYear: {
      2020: 215,
      2021: 244,
      2022: 263,
      2023: 298,
      2024: 334,
      2025: 362,
      2026: 291,
    },
    notes:
      'Frequent turkey flocks and crepuscular coyote foraging along restored sedge margins.',
  },
  {
    id: 'cam-north-bench-04',
    name: 'North Bench Sagebrush Bench',
    lat: 46.7265,
    lon: -114.0342,
    elevationM: 1128,
    habitat: 'Intermountain sagebrush steppe',
    cameraYearStart: 2019,
    latestTimestamp: '2026-10-16T05:19:00Z',
    latestSpecies: 'Elk',
    speciesGroup: 'elk',
    recentSpecies: ['Elk', 'Mule deer', 'Coyote', 'Wild turkey'],
    detectionsByYear: {
      2019: 634,
      2020: 712,
      2021: 689,
      2022: 745,
      2023: 812,
      2024: 864,
      2025: 901,
      2026: 748,
    },
    notes:
      'Primary winter-range elk herd bedding and grazing bench; strong seasonal pulse Nov–Apr.',
  },
  {
    id: 'cam-woodchuck-05',
    name: 'Woodchuck Draw Lower',
    lat: 46.7124,
    lon: -114.0278,
    elevationM: 1182,
    habitat: 'Shrub-steppe coulee',
    cameraYearStart: 2019,
    latestTimestamp: '2026-10-15T22:41:00Z',
    latestSpecies: 'Mountain lion',
    speciesGroup: 'predator',
    recentSpecies: ['Mountain lion', 'Mule deer', 'Elk', 'Coyote'],
    detectionsByYear: {
      2019: 348,
      2020: 392,
      2021: 405,
      2022: 431,
      2023: 467,
      2024: 488,
      2025: 512,
      2026: 419,
    },
    notes:
      'Key predator travel funnel connecting upper timber draws to lower deer winter range.',
  },
  {
    id: 'cam-tongue-06',
    name: 'Tongue Creek Restoration Fence',
    lat: 46.6975,
    lon: -114.0315,
    elevationM: 1146,
    habitat: 'Restored native bunchgrass bench',
    cameraYearStart: 2020,
    latestTimestamp: '2026-10-16T07:05:00Z',
    latestSpecies: 'Elk',
    speciesGroup: 'elk',
    recentSpecies: ['Elk', 'Mule deer', 'Coyote', 'Wild turkey'],
    detectionsByYear: {
      2020: 518,
      2021: 564,
      2022: 602,
      2023: 649,
      2024: 704,
      2025: 738,
      2026: 622,
    },
    notes:
      'Positioned outside exclosure boundary to measure elk and deer browse pressure on seeded bluebunch wheatgrass.',
  },
  {
    id: 'cam-south-draw-07',
    name: 'South Draw Ponderosa Rim',
    lat: 46.6812,
    lon: -114.0226,
    elevationM: 1274,
    habitat: 'Open ponderosa pine savanna',
    cameraYearStart: 2019,
    latestTimestamp: '2026-10-14T20:14:00Z',
    latestSpecies: 'Mule deer',
    speciesGroup: 'deer',
    recentSpecies: ['Mule deer', 'Elk', 'Mountain lion', 'Wild turkey'],
    detectionsByYear: {
      2019: 395,
      2020: 410,
      2021: 428,
      2022: 451,
      2023: 472,
      2024: 496,
      2025: 518,
      2026: 433,
    },
    notes:
      'South-facing snow-shedding ridge heavily used by mule deer bucks through late autumn.',
  },
  {
    id: 'cam-upper-woodchuck-08',
    name: 'Upper Woodchuck Spring',
    lat: 46.7168,
    lon: -114.0114,
    elevationM: 1412,
    habitat: 'Montane spring & Douglas-fir edge',
    cameraYearStart: 2019,
    latestTimestamp: '2026-10-16T03:54:00Z',
    latestSpecies: 'Black bear',
    speciesGroup: 'bear',
    recentSpecies: ['Black bear', 'Elk', 'Mountain lion', 'Mule deer'],
    detectionsByYear: {
      2019: 462,
      2020: 498,
      2021: 534,
      2022: 521,
      2023: 579,
      2024: 618,
      2025: 644,
      2026: 538,
    },
    notes:
      'Perennial seep provides critical late-summer water; high multi-species overlap including sows with cubs.',
  },
  {
    id: 'cam-baldy-bench-09',
    name: 'Baldy Lower Saddle',
    lat: 46.7024,
    lon: -114.0068,
    elevationM: 1525,
    habitat: 'Mixed Douglas-fir & bunchgrass',
    cameraYearStart: 2020,
    latestTimestamp: '2026-10-15T19:33:00Z',
    latestSpecies: 'Elk',
    speciesGroup: 'elk',
    recentSpecies: ['Elk', 'Mule deer', 'Black bear', 'Coyote'],
    detectionsByYear: {
      2020: 486,
      2021: 512,
      2022: 547,
      2023: 593,
      2024: 628,
      2025: 659,
      2026: 544,
    },
    notes:
      'Elevation transition corridor for elk moving between Sapphire summer range and ranch winter slopes.',
  },
  {
    id: 'cam-north-ridge-10',
    name: 'North Timber Ridge',
    lat: 46.7318,
    lon: -114.0042,
    elevationM: 1588,
    habitat: 'Closed-canopy Douglas-fir forest',
    cameraYearStart: 2021,
    latestTimestamp: '2026-10-15T01:12:00Z',
    latestSpecies: 'Mountain lion',
    speciesGroup: 'predator',
    recentSpecies: ['Mountain lion', 'Black bear', 'Elk', 'Mule deer'],
    detectionsByYear: {
      2021: 231,
      2022: 268,
      2023: 294,
      2024: 319,
      2025: 341,
      2026: 287,
    },
    notes:
      'Cool north-aspect ridgeline with repeated solitary mountain lion scrape visits.',
  },
  {
    id: 'cam-baldy-west-11',
    name: 'Mount Baldy West Flank',
    lat: 46.7106,
    lon: -113.9946,
    elevationM: 1718,
    habitat: 'Subalpine grass bald & timberline',
    cameraYearStart: 2020,
    latestTimestamp: '2026-10-16T08:27:00Z',
    latestSpecies: 'Coyote',
    speciesGroup: 'predator',
    recentSpecies: ['Coyote', 'Elk', 'Mule deer', 'Black bear'],
    detectionsByYear: {
      2020: 274,
      2021: 296,
      2022: 318,
      2023: 339,
      2024: 368,
      2025: 382,
      2026: 312,
    },
    notes:
      'Wind-scoured high bench capturing seasonal elk rutting groups and coyote patrols.',
  },
  {
    id: 'cam-baldy-summit-12',
    name: 'Mount Baldy Summit Trail',
    lat: 46.7192,
    lon: -113.9874,
    elevationM: 1854,
    habitat: 'Exposed subalpine summit ridge',
    cameraYearStart: 2021,
    latestTimestamp: '2026-10-14T16:40:00Z',
    latestSpecies: 'Elk',
    speciesGroup: 'elk',
    recentSpecies: ['Elk', 'Mule deer', 'Coyote', 'Black bear'],
    detectionsByYear: {
      2021: 184,
      2022: 211,
      2023: 238,
      2024: 256,
      2025: 279,
      2026: 229,
    },
    notes:
      'Highest monitoring node on MPG Ranch; captures early snowpack melt-out and high-elevation elk travel.',
  },
];

// Exactly 3 stations have physical soil moisture probes (hasSoilProbe: true)
// and 5 are weather-only (hasSoilProbe: false, soilVwcPct: null, moistureConfidence: 'estimated').
const RAW_WEATHER_STATIONS = [
  {
    id: 'wx-floodplain-01',
    name: 'Floodplain Riverbank Met+Soil',
    lat: 46.7048,
    lon: -114.0592,
    elevationM: 978,
    aspect: 'Flat',
    slopeDeg: 1.5,
    hasSoilProbe: true,
    tempC: 12.8,
    rhPct: 64.2,
    windMps: 2.1,
    precipMm24h: 1.4,
    soilVwcPct: 24.8,
    soilTempC: 10.6,
    moistureConfidence: 'probe',
    observedAt: '2026-10-16T15:00:00Z',
    notes:
      'Primary valley-bottom met tower with 15 cm TDR soil moisture and temperature probe in alluvial silt loam.',
  },
  {
    id: 'wx-slough-02',
    name: 'North Slough Weather Station',
    lat: 46.7272,
    lon: -114.0496,
    elevationM: 992,
    aspect: 'W',
    slopeDeg: 2.2,
    hasSoilProbe: false,
    tempC: 12.4,
    rhPct: 66.8,
    windMps: 1.8,
    precipMm24h: 1.6,
    soilVwcPct: null,
    soilTempC: null,
    moistureConfidence: 'estimated',
    observedAt: '2026-10-16T15:00:00Z',
    notes:
      'Weather-only station tracking cold-air pooling on the northern floodplain; no buried soil probe.',
  },
  {
    id: 'wx-bench-03',
    name: 'Tongue Bench Restoration Met+Soil',
    lat: 46.6988,
    lon: -114.0324,
    elevationM: 1152,
    aspect: 'SW',
    slopeDeg: 7.4,
    hasSoilProbe: true,
    tempC: 11.3,
    rhPct: 54.5,
    windMps: 3.4,
    precipMm24h: 1.8,
    soilVwcPct: 14.6,
    soilTempC: 9.8,
    moistureConfidence: 'probe',
    observedAt: '2026-10-16T15:00:00Z',
    notes:
      'Instrumented mid-elevation restoration bench with buried dielectric soil VWC probe at 15 cm.',
  },
  {
    id: 'wx-north-bench-04',
    name: 'North Bench Ridge Weather',
    lat: 46.7251,
    lon: -114.0308,
    elevationM: 1178,
    aspect: 'S',
    slopeDeg: 11.0,
    hasSoilProbe: false,
    tempC: 11.1,
    rhPct: 52.1,
    windMps: 4.1,
    precipMm24h: 1.9,
    soilVwcPct: null,
    soilTempC: null,
    moistureConfidence: 'estimated',
    observedAt: '2026-10-16T15:00:00Z',
    notes:
      'Weather-only bench station monitoring wind exposure and VPD across sagebrush steppe.',
  },
  {
    id: 'wx-south-draw-05',
    name: 'South Draw Weather',
    lat: 46.6798,
    lon: -114.0204,
    elevationM: 1296,
    aspect: 'SE',
    slopeDeg: 14.5,
    hasSoilProbe: false,
    tempC: 10.2,
    rhPct: 51.4,
    windMps: 3.7,
    precipMm24h: 2.1,
    soilVwcPct: null,
    soilTempC: null,
    moistureConfidence: 'estimated',
    observedAt: '2026-10-16T15:00:00Z',
    notes:
      'Weather-only ponderosa slope station; moisture modeled from aspect, slope, and nearest bench probe.',
  },
  {
    id: 'wx-woodchuck-06',
    name: 'Upper Woodchuck Draw Weather',
    lat: 46.7154,
    lon: -114.0128,
    elevationM: 1428,
    aspect: 'NW',
    slopeDeg: 17.8,
    hasSoilProbe: false,
    tempC: 8.9,
    rhPct: 59.3,
    windMps: 3.2,
    precipMm24h: 2.6,
    soilVwcPct: null,
    soilTempC: null,
    moistureConfidence: 'estimated',
    observedAt: '2026-10-16T15:00:00Z',
    notes:
      'Weather-only montane draw station capturing shaded conifer microclimate; no soil probe installed.',
  },
  {
    id: 'wx-baldy-07',
    name: 'Mount Baldy Ridge Met+Soil',
    lat: 46.7092,
    lon: -113.9964,
    elevationM: 1705,
    aspect: 'W',
    slopeDeg: 19.2,
    hasSoilProbe: true,
    tempC: 6.7,
    rhPct: 62.0,
    windMps: 6.4,
    precipMm24h: 3.5,
    soilVwcPct: 18.9,
    soilTempC: 6.1,
    moistureConfidence: 'probe',
    observedAt: '2026-10-16T15:00:00Z',
    notes:
      'Upper montane reference station with physical soil moisture and temperature probe tracking snowmelt recharge.',
  },
  {
    id: 'wx-baldy-summit-08',
    name: 'Mount Baldy Summit Weather',
    lat: 46.7204,
    lon: -113.9879,
    elevationM: 1858,
    aspect: 'SW',
    slopeDeg: 12.6,
    hasSoilProbe: false,
    tempC: 5.4,
    rhPct: 65.5,
    windMps: 8.9,
    precipMm24h: 4.1,
    soilVwcPct: null,
    soilTempC: null,
    moistureConfidence: 'estimated',
    observedAt: '2026-10-16T15:00:00Z',
    notes:
      'Exposed summit anemometer and temperature station on rocky talus; weather-only without soil probe.',
  },
];

const RAW_BOTANICAL_PLOTS = [
  {
    id: 'plot-floodplain-restore-01',
    name: 'Floodplain Sedge Restoration Unit A',
    treatment: 'restored',
    lat: 46.7022,
    lon: -114.0538,
    elevationM: 982,
    ring: makePatchRing(-114.0538, 46.7022, 0.0017, 0.0011, 0.0002),
    nativeCoverPct: 78.4,
    invasiveCoverPct: 7.2,
    shrubHeightCm: 84,
    dominantSpecies: [
      'Nebraska sedge',
      'Basin wildrye',
      'Woods rose',
      'Black cottonwood',
    ],
    surveyYear: 2026,
    notes:
      'Drill-seeded native riparian graminoids following reed canarygrass suppression; strong native persistence.',
  },
  {
    id: 'plot-tongue-restore-02',
    name: 'Tongue Bench Native Bunchgrass Plot',
    treatment: 'restored',
    lat: 46.6968,
    lon: -114.0348,
    elevationM: 1140,
    ring: makePatchRing(-114.0348, 46.6968, 0.0019, 0.0012, -0.00025),
    nativeCoverPct: 71.6,
    invasiveCoverPct: 11.4,
    shrubHeightCm: 48,
    dominantSpecies: [
      'Bluebunch wheatgrass',
      'Idaho fescue',
      'Arrowleaf balsamroot',
      'Big sagebrush',
    ],
    surveyYear: 2026,
    notes:
      'Former hayfield restored with locally collected Sapphire-foothills bunchgrass seed mix.',
  },
  {
    id: 'plot-north-bench-control-03',
    name: 'North Bench Untreated Control',
    treatment: 'control',
    lat: 46.7244,
    lon: -114.0372,
    elevationM: 1118,
    ring: makePatchRing(-114.0372, 46.7244, 0.0016, 0.001, 0.00018),
    nativeCoverPct: 42.5,
    invasiveCoverPct: 31.8,
    shrubHeightCm: 52,
    dominantSpecies: [
      'Big sagebrush',
      'Cheatgrass',
      'Bluebunch wheatgrass',
      'Spotted knapweed',
    ],
    surveyYear: 2026,
    notes:
      'Long-term untreated reference paired with North Bench restoration units.',
  },
  {
    id: 'plot-south-slope-invasive-04',
    name: 'South Bench Leafy Spurge Watch',
    treatment: 'invasive-watch',
    lat: 46.6844,
    lon: -114.0312,
    elevationM: 1164,
    ring: makePatchRing(-114.0312, 46.6844, 0.0018, 0.0011, -0.00015),
    nativeCoverPct: 29.4,
    invasiveCoverPct: 48.6,
    shrubHeightCm: 34,
    dominantSpecies: [
      'Leafy spurge',
      'Spotted knapweed',
      'Cheatgrass',
      'Sandberg bluegrass',
    ],
    surveyYear: 2026,
    notes:
      'Priority invasive-watch polygon tracked with annual Mavic 3M NDRE/RGB flights and biocontrol flea-beetle releases.',
  },
  {
    id: 'plot-woodchuck-exclosure-05',
    name: 'Woodchuck Elk Exclosure North',
    treatment: 'exclosure',
    lat: 46.7136,
    lon: -114.0246,
    elevationM: 1214,
    ring: makePatchRing(-114.0246, 46.7136, 0.0014, 0.00095, 0.00015),
    nativeCoverPct: 83.2,
    invasiveCoverPct: 5.8,
    shrubHeightCm: 112,
    dominantSpecies: [
      'Serviceberry',
      'Antelope bitterbrush',
      'Idaho fescue',
      'Arrowleaf balsamroot',
    ],
    surveyYear: 2026,
    notes:
      '2.4 m ungulate exclosure demonstrating dramatic shrub height and native forb recovery compared to grazed margins.',
  },
  {
    id: 'plot-baldy-foothill-invasive-06',
    name: 'Lower Baldy Cheatgrass Watch',
    treatment: 'invasive-watch',
    lat: 46.7064,
    lon: -114.0148,
    elevationM: 1342,
    ring: makePatchRing(-114.0148, 46.7064, 0.0019, 0.00115, 0.00022),
    nativeCoverPct: 36.1,
    invasiveCoverPct: 42.3,
    shrubHeightCm: 39,
    dominantSpecies: [
      'Cheatgrass',
      'Sulfur cinquefoil',
      'Bluebunch wheatgrass',
      'Rubber rabbitbrush',
    ],
    surveyYear: 2025,
    notes:
      'Warm southwest draw susceptible to annual grass invasion following dry springs; scheduled for autumn pre-emergent trial.',
  },
  {
    id: 'plot-upper-draw-exclosure-07',
    name: 'Upper Baldy Aspen Exclosure',
    treatment: 'exclosure',
    lat: 46.7186,
    lon: -114.0062,
    elevationM: 1516,
    ring: makePatchRing(-114.0062, 46.7186, 0.0015, 0.001, -0.00018),
    nativeCoverPct: 86.5,
    invasiveCoverPct: 3.4,
    shrubHeightCm: 168,
    dominantSpecies: [
      'Quaking aspen',
      'Common snowberry',
      'Pinegrass',
      'Heartleaf arnica',
    ],
    surveyYear: 2026,
    notes:
      'Protected aspen clone recruiting vigorous multi-age suckers above elk browse height.',
  },
  {
    id: 'plot-baldy-ridge-control-08',
    name: 'Baldy Subalpine Reference Control',
    treatment: 'control',
    lat: 46.7128,
    lon: -113.9922,
    elevationM: 1742,
    ring: makePatchRing(-113.9922, 46.7128, 0.0017, 0.0011, 0.00012),
    nativeCoverPct: 79.8,
    invasiveCoverPct: 4.1,
    shrubHeightCm: 29,
    dominantSpecies: [
      'Idaho fescue',
      'Rough fescue',
      'Silky lupine',
      'Mountain big sagebrush',
    ],
    surveyYear: 2025,
    notes:
      'Intact high-elevation fescue grassland benchmark used to calibrate NDRE phenology curves.',
  },
];

function deterministicNdre(lat, lon, elevationM, nativeCoverPct) {
  const elevNorm = Math.min(1, Math.max(0, (elevationM - 970) / 900));
  const riparianBoost = lon < -114.045 ? 0.16 : 0;
  const coverBoost = Number.isFinite(nativeCoverPct)
    ? (nativeCoverPct - 50) * 0.0022
    : 0;
  const micro =
    0.04 * Math.sin(lat * 420 + lon * 290) +
    0.025 * Math.cos(lat * 710 - lon * 520);
  const ndre = 0.34 + riparianBoost + elevNorm * 0.09 + coverBoost + micro;
  return Number(Math.min(0.74, Math.max(0.16, ndre)).toFixed(3));
}

/**
 * Aggregate trail cameras, weather stations, and botanical plots into H3 cells
 * at the requested resolution (6..11, default 9).
 */
export function buildH3SummaryCells(datasets, resolution = H3_DEFAULT_RES) {
  const res = Number.isInteger(resolution)
    ? Math.min(11, Math.max(6, resolution))
    : H3_DEFAULT_RES;
  const buckets = new Map();

  const ensure = (lat, lon) => {
    const h3Index = latLngToCell(lat, lon, res);
    let bucket = buckets.get(h3Index);
    if (!bucket) {
      const [cellLat, cellLon] = cellToLatLng(h3Index);
      bucket = {
        h3Index,
        resolution: res,
        lat: Number(cellLat.toFixed(6)),
        lon: Number(cellLon.toFixed(6)),
        trailDetections: 0,
        soilSamples: [],
        plotCount: 0,
        elevations: [],
        nativeCovers: [],
      };
      buckets.set(h3Index, bucket);
    }
    return bucket;
  };

  for (const cam of datasets.trailCameras || []) {
    const bucket = ensure(cam.lat, cam.lon);
    bucket.trailDetections += cam.totalDetections || 0;
    if (Number.isFinite(cam.elevationM)) bucket.elevations.push(cam.elevationM);
  }
  for (const wx of datasets.weatherStations || []) {
    const bucket = ensure(wx.lat, wx.lon);
    if (wx.hasSoilProbe && Number.isFinite(wx.soilVwcPct))
      bucket.soilSamples.push(wx.soilVwcPct);
    if (Number.isFinite(wx.elevationM)) bucket.elevations.push(wx.elevationM);
  }
  for (const plot of datasets.botanicalPlots || []) {
    const bucket = ensure(plot.lat, plot.lon);
    bucket.plotCount += 1;
    if (Number.isFinite(plot.elevationM))
      bucket.elevations.push(plot.elevationM);
    if (Number.isFinite(plot.nativeCoverPct))
      bucket.nativeCovers.push(plot.nativeCoverPct);
  }

  const cells = [];
  for (const bucket of buckets.values()) {
    const meanElev = bucket.elevations.length
      ? bucket.elevations.reduce((a, b) => a + b, 0) / bucket.elevations.length
      : 1250;
    const meanNative = bucket.nativeCovers.length
      ? bucket.nativeCovers.reduce((a, b) => a + b, 0) /
        bucket.nativeCovers.length
      : null;
    const meanSoilVwcPct = bucket.soilSamples.length
      ? Number(
          (
            bucket.soilSamples.reduce((a, b) => a + b, 0) /
            bucket.soilSamples.length
          ).toFixed(1),
        )
      : null;
    const cell = normalizeH3Cell({
      h3Index: bucket.h3Index,
      resolution: bucket.resolution,
      lat: bucket.lat,
      lon: bucket.lon,
      trailDetections: bucket.trailDetections,
      meanNdre: deterministicNdre(bucket.lat, bucket.lon, meanElev, meanNative),
      meanSoilVwcPct,
      plotCount: bucket.plotCount,
    });
    if (cell) cells.push(cell);
  }

  cells.sort((a, b) => a.h3Index.localeCompare(b.h3Index));
  return cells;
}

const FIXTURE_TRAIL_CAMERAS = Object.freeze(
  RAW_TRAIL_CAMERAS.map((raw) =>
    Object.freeze(
      normalizeTrailCamera({
        ...raw,
        h3Index: latLngToCell(raw.lat, raw.lon, H3_DEFAULT_RES),
      }),
    ),
  ),
);

const FIXTURE_WEATHER_STATIONS = Object.freeze(
  RAW_WEATHER_STATIONS.map((raw) =>
    Object.freeze(
      normalizeWeatherSoilStation({
        ...raw,
        h3Index: latLngToCell(raw.lat, raw.lon, H3_DEFAULT_RES),
      }),
    ),
  ),
);

const FIXTURE_BOTANICAL_PLOTS = Object.freeze(
  RAW_BOTANICAL_PLOTS.map((raw) =>
    Object.freeze(
      normalizeBotanicalPlot({
        ...raw,
        h3Index: latLngToCell(raw.lat, raw.lon, H3_DEFAULT_RES),
      }),
    ),
  ),
);

const FIXTURE_H3_CELLS = Object.freeze(
  buildH3SummaryCells(
    {
      trailCameras: FIXTURE_TRAIL_CAMERAS,
      weatherStations: FIXTURE_WEATHER_STATIONS,
      botanicalPlots: FIXTURE_BOTANICAL_PLOTS,
    },
    H3_DEFAULT_RES,
  ).map((cell) => Object.freeze(cell)),
);

/** Return a fresh copy of the full MPG Ranch fixture snapshot. */
export function buildFixtureSnapshot({
  datasets,
  since,
  until,
  now = () => Date.now(),
} = {}) {
  const selected =
    Array.isArray(datasets) && datasets.length ? new Set(datasets) : null;
  const sinceMs = since ? Date.parse(since) : NaN;
  const untilMs = until ? Date.parse(until) : NaN;
  const sinceYear = Number.isFinite(sinceMs)
    ? new Date(sinceMs).getUTCFullYear()
    : null;
  const untilYear = Number.isFinite(untilMs)
    ? new Date(untilMs).getUTCFullYear()
    : null;

  const filterCamera = (cam) => {
    if (sinceYear === null && untilYear === null) return { ...cam };
    const filteredYears = {};
    let total = 0;
    for (const [yrStr, count] of Object.entries(cam.detectionsByYear)) {
      const yr = Number(yrStr);
      if (sinceYear !== null && yr < sinceYear) continue;
      if (untilYear !== null && yr > untilYear) continue;
      filteredYears[yrStr] = count;
      total += count;
    }
    return {
      ...cam,
      detectionsByYear: filteredYears,
      totalDetections: total,
    };
  };

  const trailCameras =
    !selected || selected.has('trailCameras')
      ? FIXTURE_TRAIL_CAMERAS.map(filterCamera)
      : [];
  const weatherStations =
    !selected || selected.has('weatherStations')
      ? FIXTURE_WEATHER_STATIONS.map((wx) => ({ ...wx }))
      : [];
  const botanicalPlots =
    !selected || selected.has('botanicalPlots')
      ? FIXTURE_BOTANICAL_PLOTS.map((plot) => ({
          ...plot,
          ring: plot.ring.map((pt) => [...pt]),
          dominantSpecies: [...plot.dominantSpecies],
        }))
      : [];
  const h3Cells =
    !selected || selected.has('h3Cells')
      ? sinceYear !== null || untilYear !== null || selected
        ? buildH3SummaryCells(
            { trailCameras, weatherStations, botanicalPlots },
            H3_DEFAULT_RES,
          )
        : FIXTURE_H3_CELLS.map((cell) => ({ ...cell }))
      : [];

  return {
    mode: 'fixture',
    source: 'mpg-bigquery-fixture',
    fetchedAt: now(),
    stale: false,
    datasets: {
      trailCameras,
      weatherStations,
      botanicalPlots,
      h3Cells,
    },
  };
}

/** Build a deterministic time-series response for a fixture camera, station, or plot. */
export function buildFixtureSeries(
  dataset,
  stationId,
  { hours = 72, now = () => Date.now() } = {},
) {
  const clampedHours = Math.min(
    720,
    Math.max(1, Math.round(Number(hours) || 72)),
  );
  const endMs = now();

  if (dataset === 'weatherStations') {
    const station = FIXTURE_WEATHER_STATIONS.find((s) => s.id === stationId);
    if (!station) return null;
    const points = [];
    const phaseSeed = station.elevationM * 0.013;
    for (let i = clampedHours - 1; i >= 0; i--) {
      const tsMs = endMs - i * 3_600_000;
      const hourUtc = new Date(tsMs).getUTCHours();
      const diurnal = Math.sin(((hourUtc - 14) / 24) * Math.PI * 2);
      const drift = Math.sin(i * 0.17 + phaseSeed) * 1.1;
      const tempC = Number((station.tempC + diurnal * 5.2 + drift).toFixed(1));
      const rhPct = Number(
        Math.min(
          98,
          Math.max(18, station.rhPct - diurnal * 15 + drift * 2),
        ).toFixed(1),
      );
      const windMps = Number(
        Math.max(
          0.3,
          station.windMps + Math.cos(i * 0.23 + phaseSeed) * 1.4,
        ).toFixed(1),
      );
      const soilVwcPct = station.hasSoilProbe
        ? Number(
            Math.max(
              4,
              station.soilVwcPct + Math.sin(i * 0.05 + phaseSeed) * 0.6,
            ).toFixed(1),
          )
        : null;
      const soilTempC = station.hasSoilProbe
        ? Number((station.soilTempC + diurnal * 0.9 + drift * 0.2).toFixed(1))
        : null;
      points.push({
        timestamp: new Date(tsMs).toISOString(),
        tempC,
        rhPct,
        windMps,
        precipMm:
          i % 19 === 0 ? Number((station.precipMm24h * 0.25).toFixed(2)) : 0,
        soilVwcPct,
        soilTempC,
      });
    }
    return {
      mode: 'fixture',
      dataset,
      stationId: station.id,
      name: station.name,
      hasSoilProbe: station.hasSoilProbe,
      moistureConfidence: station.moistureConfidence,
      hours: clampedHours,
      fetchedAt: endMs,
      points,
    };
  }

  if (dataset === 'trailCameras') {
    const cam = FIXTURE_TRAIL_CAMERAS.find((c) => c.id === stationId);
    if (!cam) return null;
    const points = Object.entries(cam.detectionsByYear).map(
      ([year, count]) => ({
        year: Number(year),
        timestamp: `${year}-07-01T00:00:00.000Z`,
        detections: count,
      }),
    );
    return {
      mode: 'fixture',
      dataset,
      stationId: cam.id,
      name: cam.name,
      speciesGroup: cam.speciesGroup,
      hours: clampedHours,
      fetchedAt: endMs,
      points,
    };
  }

  if (dataset === 'botanicalPlots') {
    const plot = FIXTURE_BOTANICAL_PLOTS.find((p) => p.id === stationId);
    if (!plot) return null;
    const years = [2020, 2021, 2022, 2023, 2024, 2025, 2026];
    const slope =
      plot.treatment === 'restored' || plot.treatment === 'exclosure'
        ? 3.8
        : plot.treatment === 'invasive-watch'
          ? -1.6
          : 0.3;
    const points = years.map((year, idx) => {
      const offset = idx - (years.length - 1);
      const nativeCoverPct = Number(
        Math.min(96, Math.max(8, plot.nativeCoverPct + offset * slope)).toFixed(
          1,
        ),
      );
      const invasiveCoverPct = Number(
        Math.min(
          85,
          Math.max(1, plot.invasiveCoverPct - offset * slope * 0.7),
        ).toFixed(1),
      );
      return {
        year,
        timestamp: `${year}-06-15T00:00:00.000Z`,
        nativeCoverPct,
        invasiveCoverPct,
        shrubHeightCm: Math.max(
          10,
          Math.round(plot.shrubHeightCm + offset * (slope > 0 ? 4 : -1)),
        ),
      };
    });
    return {
      mode: 'fixture',
      dataset,
      stationId: plot.id,
      name: plot.name,
      treatment: plot.treatment,
      hours: clampedHours,
      fetchedAt: endMs,
      points,
    };
  }

  return null;
}

export {
  FIXTURE_BOTANICAL_PLOTS,
  FIXTURE_H3_CELLS,
  FIXTURE_TRAIL_CAMERAS,
  FIXTURE_WEATHER_STATIONS,
};
