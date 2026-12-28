/**
 * Portable MPG Ranch data record normalizers shared by server providers and
 * browser/worker data sources. No DOM, Node, Cesium, Vite, or UI dependencies.
 */

export const MPG_RANCH_BOUNDS = Object.freeze({
  west: -114.075,
  south: 46.665,
  east: -113.975,
  north: 46.745,
});

export const SPECIES_GROUPS = Object.freeze([
  'elk',
  'deer',
  'bear',
  'predator',
  'other',
]);

export const BOTANICAL_TREATMENTS = Object.freeze([
  'restored',
  'control',
  'invasive-watch',
  'exclosure',
]);

export const MOISTURE_CONFIDENCES = Object.freeze(['probe', 'estimated']);

const SPECIES_GROUP_SET = new Set(SPECIES_GROUPS);
const TREATMENT_SET = new Set(BOTANICAL_TREATMENTS);

const finiteOrNull = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
};

const nonNegIntOrNull = (value) => {
  const num = finiteOrNull(value);
  return num !== null && num >= 0 ? Math.round(num) : null;
};

const trimmedOrNull = (value) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const validLat = (value) => {
  const num = finiteOrNull(value);
  return num !== null && num >= -90 && num <= 90 ? num : null;
};

const validLon = (value) => {
  const num = finiteOrNull(value);
  return num !== null && num >= -180 && num <= 180 ? num : null;
};

function isoTimestampOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  const text = trimmedOrNull(value);
  if (!text) return null;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function classifySpeciesGroup(rawGroup, speciesName) {
  const normalized = trimmedOrNull(rawGroup)?.toLowerCase();
  if (normalized && SPECIES_GROUP_SET.has(normalized)) return normalized;
  const name = String(speciesName || '').toLowerCase();
  if (/\b(?:elk|wapiti|cervus)\b/.test(name)) return 'elk';
  if (/\b(?:deer|odocoileus)\b/.test(name)) return 'deer';
  if (/\b(?:bear|ursus)\b/.test(name)) return 'bear';
  if (
    /\b(?:lion|cougar|puma|coyote|wolf|bobcat|lynx|fox|wolverine|marten)\b/.test(
      name,
    )
  )
    return 'predator';
  return 'other';
}

function normalizeStringList(raw) {
  if (Array.isArray(raw)) {
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      const value = trimmedOrNull(item);
      if (value && !seen.has(value)) {
        seen.add(value);
        out.push(value);
      }
    }
    return out;
  }
  if (typeof raw === 'string' && raw.trim()) {
    return normalizeStringList(raw.split(','));
  }
  return [];
}

function normalizeDetectionsByYear(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = [];
  for (const [yearKey, rawCount] of Object.entries(raw)) {
    const year = String(yearKey).trim();
    if (!/^\d{4}$/.test(year)) continue;
    const count = nonNegIntOrNull(rawCount);
    if (count !== null) entries.push([year, count]);
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  return Object.fromEntries(entries);
}

function normalizeClosedRing(rawRing) {
  if (!Array.isArray(rawRing) || rawRing.length < 3) return null;
  const points = [];
  for (const coord of rawRing) {
    if (!Array.isArray(coord) || coord.length < 2) return null;
    const lon = validLon(coord[0]);
    const lat = validLat(coord[1]);
    if (lon === null || lat === null) return null;
    points.push([lon, lat]);
  }
  const first = points[0];
  const last = points[points.length - 1];
  const isClosed = first[0] === last[0] && first[1] === last[1];
  if (!isClosed) points.push([first[0], first[1]]);
  if (points.length < 4) return null;
  return points;
}

function ringCentroid(ring) {
  const count = ring.length - 1;
  let lonSum = 0;
  let latSum = 0;
  for (let i = 0; i < count; i++) {
    lonSum += ring[i][0];
    latSum += ring[i][1];
  }
  return { lon: lonSum / count, lat: latSum / count };
}

/**
 * Normalize a trail camera record. Returns null when required identity or
 * coordinate fields are missing or invalid.
 * @param {unknown} raw
 */
export function normalizeTrailCamera(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = trimmedOrNull(raw.id ?? raw.camera_id ?? raw.cameraId);
  const lat = validLat(raw.lat ?? raw.latitude);
  const lon = validLon(raw.lon ?? raw.lng ?? raw.longitude);
  if (!id || lat === null || lon === null) return null;
  const latestSpecies = trimmedOrNull(raw.latestSpecies ?? raw.latest_species);
  const detectionsByYear = normalizeDetectionsByYear(
    raw.detectionsByYear ?? raw.detections_by_year,
  );
  const yearSum = Object.values(detectionsByYear).reduce(
    (sum, count) => sum + count,
    0,
  );
  const totalDetections =
    nonNegIntOrNull(raw.totalDetections ?? raw.total_detections) ?? yearSum;
  return {
    id,
    name: trimmedOrNull(raw.name ?? raw.camera_name) ?? id,
    lat,
    lon,
    elevationM: finiteOrNull(raw.elevationM ?? raw.elevation_m),
    habitat: trimmedOrNull(raw.habitat),
    cameraYearStart: nonNegIntOrNull(
      raw.cameraYearStart ?? raw.camera_year_start,
    ),
    totalDetections,
    latestTimestamp: isoTimestampOrNull(
      raw.latestTimestamp ?? raw.latest_timestamp,
    ),
    latestSpecies,
    speciesGroup: classifySpeciesGroup(
      raw.speciesGroup ?? raw.species_group,
      latestSpecies,
    ),
    recentSpecies: normalizeStringList(raw.recentSpecies ?? raw.recent_species),
    detectionsByYear,
    h3Index: trimmedOrNull(raw.h3Index ?? raw.h3_index),
    notes: trimmedOrNull(raw.notes),
  };
}

/**
 * Normalize a weather / soil-moisture station record. Weather-only stations
 * always keep soilVwcPct and soilTempC null with moistureConfidence 'estimated'.
 * @param {unknown} raw
 */
export function normalizeWeatherSoilStation(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = trimmedOrNull(raw.id ?? raw.station_id ?? raw.stationId);
  const lat = validLat(raw.lat ?? raw.latitude);
  const lon = validLon(raw.lon ?? raw.lng ?? raw.longitude);
  if (!id || lat === null || lon === null) return null;
  const hasSoilProbe = Boolean(raw.hasSoilProbe ?? raw.has_soil_probe);
  const soilVwcPct = hasSoilProbe
    ? finiteOrNull(raw.soilVwcPct ?? raw.soil_vwc_pct)
    : null;
  const soilTempC = hasSoilProbe
    ? finiteOrNull(raw.soilTempC ?? raw.soil_temp_c)
    : null;
  const rawConfidence = trimmedOrNull(
    raw.moistureConfidence ?? raw.moisture_confidence,
  )?.toLowerCase();
  const moistureConfidence =
    hasSoilProbe && rawConfidence !== 'estimated' ? 'probe' : 'estimated';
  return {
    id,
    name: trimmedOrNull(raw.name ?? raw.station_name) ?? id,
    lat,
    lon,
    elevationM: finiteOrNull(raw.elevationM ?? raw.elevation_m),
    aspect: trimmedOrNull(raw.aspect),
    slopeDeg: finiteOrNull(raw.slopeDeg ?? raw.slope_deg),
    hasSoilProbe,
    tempC: finiteOrNull(raw.tempC ?? raw.temp_c),
    rhPct: finiteOrNull(raw.rhPct ?? raw.rh_pct),
    windMps: finiteOrNull(raw.windMps ?? raw.wind_mps),
    precipMm24h: finiteOrNull(raw.precipMm24h ?? raw.precip_mm_24h),
    soilVwcPct,
    soilTempC,
    moistureConfidence,
    observedAt: isoTimestampOrNull(raw.observedAt ?? raw.observed_at),
    h3Index: trimmedOrNull(raw.h3Index ?? raw.h3_index),
    notes: trimmedOrNull(raw.notes),
  };
}

/**
 * Normalize a botanical restoration plot polygon record.
 * @param {unknown} raw
 */
export function normalizeBotanicalPlot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = trimmedOrNull(raw.id ?? raw.plot_id ?? raw.plotId);
  if (!id) return null;
  const rawRing =
    raw.ring ??
    (raw.geometry?.type === 'Polygon' ? raw.geometry.coordinates?.[0] : null);
  const ring = normalizeClosedRing(rawRing);
  if (!ring) return null;
  const centroid = ringCentroid(ring);
  const lat = validLat(raw.lat ?? raw.latitude) ?? centroid.lat;
  const lon = validLon(raw.lon ?? raw.lng ?? raw.longitude) ?? centroid.lon;
  const rawTreatment = trimmedOrNull(raw.treatment)
    ?.toLowerCase()
    .replace(/_/g, '-');
  const treatment =
    rawTreatment && TREATMENT_SET.has(rawTreatment) ? rawTreatment : 'control';
  return {
    id,
    name: trimmedOrNull(raw.name ?? raw.plot_name) ?? id,
    treatment,
    lat,
    lon,
    elevationM: finiteOrNull(raw.elevationM ?? raw.elevation_m),
    ring,
    nativeCoverPct: finiteOrNull(raw.nativeCoverPct ?? raw.native_cover_pct),
    invasiveCoverPct: finiteOrNull(
      raw.invasiveCoverPct ?? raw.invasive_cover_pct,
    ),
    shrubHeightCm: finiteOrNull(raw.shrubHeightCm ?? raw.shrub_height_cm),
    dominantSpecies: normalizeStringList(
      raw.dominantSpecies ?? raw.dominant_species,
    ),
    surveyYear: nonNegIntOrNull(raw.surveyYear ?? raw.survey_year),
    h3Index: trimmedOrNull(raw.h3Index ?? raw.h3_index),
    notes: trimmedOrNull(raw.notes),
  };
}

/**
 * Normalize a single H3 spatial summary cell.
 * @param {unknown} raw
 */
export function normalizeH3Cell(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const h3Index = trimmedOrNull(raw.h3Index ?? raw.h3_index);
  const lat = validLat(raw.lat ?? raw.latitude);
  const lon = validLon(raw.lon ?? raw.lng ?? raw.longitude);
  if (!h3Index || lat === null || lon === null) return null;
  const rawRes = nonNegIntOrNull(raw.resolution);
  const resolution = rawRes !== null && rawRes <= 15 ? rawRes : 9;
  return {
    h3Index,
    resolution,
    lat,
    lon,
    trailDetections:
      nonNegIntOrNull(raw.trailDetections ?? raw.trail_detections) ?? 0,
    meanNdre: finiteOrNull(raw.meanNdre ?? raw.mean_ndre),
    meanSoilVwcPct: finiteOrNull(raw.meanSoilVwcPct ?? raw.mean_soil_vwc_pct),
    plotCount: nonNegIntOrNull(raw.plotCount ?? raw.plot_count) ?? 0,
  };
}

function dedupeNormalized(rows, normalize, keyField = 'id') {
  if (!Array.isArray(rows)) return [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const normalized = normalize(row);
    if (!normalized) continue;
    const key = normalized[keyField];
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

/**
 * Normalize a full MPG Ranch snapshot payload.
 * @param {unknown} raw
 */
export function normalizeRanchSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sourceDatasets =
    raw.datasets &&
    typeof raw.datasets === 'object' &&
    !Array.isArray(raw.datasets)
      ? raw.datasets
      : raw;
  const fetchedRaw = raw.fetchedAt ?? raw.fetched_at;
  const fetchedAt =
    typeof fetchedRaw === 'number' && Number.isFinite(fetchedRaw)
      ? fetchedRaw
      : typeof fetchedRaw === 'string' &&
          Number.isFinite(Date.parse(fetchedRaw))
        ? Date.parse(fetchedRaw)
        : null;
  return {
    mode: raw.mode === 'live' ? 'live' : 'fixture',
    source: trimmedOrNull(raw.source) ?? 'mpg-bigquery',
    fetchedAt,
    stale: raw.stale === true,
    datasets: {
      trailCameras: dedupeNormalized(
        sourceDatasets.trailCameras ?? sourceDatasets.trail_cameras,
        normalizeTrailCamera,
        'id',
      ),
      weatherStations: dedupeNormalized(
        sourceDatasets.weatherStations ?? sourceDatasets.weather_stations,
        normalizeWeatherSoilStation,
        'id',
      ),
      botanicalPlots: dedupeNormalized(
        sourceDatasets.botanicalPlots ?? sourceDatasets.botanical_plots,
        normalizeBotanicalPlot,
        'id',
      ),
      h3Cells: dedupeNormalized(
        sourceDatasets.h3Cells ?? sourceDatasets.h3_cells,
        normalizeH3Cell,
        'h3Index',
      ),
    },
  };
}
