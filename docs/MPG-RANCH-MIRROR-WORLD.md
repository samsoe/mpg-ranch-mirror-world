# MPG Ranch Mirror World & Knowledge Web

This fork of `bilawalsidhu/gods-eye-view` turns the 3D globe workbench into an **MPG Ranch Mirror World** focused on two ordered priorities:

1. **Primary Goal — Unified Ranch Knowledge Web:** Bring together MPG Ranch's existing multi-season datasets (annually GCP-verified Mavic 3M flights from our custom OpenDroneMap fork, multi-year trail camera network, weather stations, sparse soil moisture probes, and botanical/restoration plots) in one 4D (`x, y, z, t`) workspace to accelerate peer-reviewed research and land-management decisions.
2. **Secondary Goal — Field Robots as Roving Instruments:** Once the Mirror World is live, send autonomous robots (Unitree Go2 + Jetson Orin Nano today; future humanoids tomorrow) into targeted draws to harvest ground-level truth (`MCAP` ground imagery & slip telemetry) that continuously enriches the twin.

## What Is Wired in Sprint 1

- **Startup & Home View (`src/cityPois.js`, `src/standalone/controls.js`):**
  - Opens directly over **MPG Ranch (Bitterroot River ~975 m → Mount Baldy ~1,860 m)** with 5 ranch POIs searchable in the Omnibar (`Mount Baldy & MPG Ranch`, `Bitterroot River Floodplain`, `South Draw & Restoration Plots`, `Mount Baldy Upper Ridge`, `North Ranch Wildlife Corridor`).
- **Four Custom MPG Ranch Layers (`MPG Ranch` group at top of Data Layers):**
  1. **`mpg-odm-overlay` (`ODM Drone Imagery (NDVI / CHM)`):** Draped XYZ tiles over terrain via `findGlobe(viewer).imagery.add(...)` with live band switching (`RGB`, `NDVI`, `NDRE` Red Edge, `CHM`), multi-season GCP-verified flight switching (`EPSG:32612` / `NAVD88`), and a real-time opacity slider.
  2. **`mpg-trail-cameras` (`Trail Camera Network`):** Multi-year trail camera deployments color-coded by species group (`elk`, `deer`, `bear`, `predator`) with filter chips and clickable context cards.
  3. **`mpg-weather-soil` (`Weather & Soil Probes`):** Weather stations with metric switching (`Temp`, `Soil VWC`, `Wind`, `Precip`) that explicitly distinguish physical soil moisture probes from weather-only stations where moisture is inferred via slope, aspect, weather, and `NDRE`.
  4. **`mpg-botanical-plots` (`Botanical & Restoration Plots`):** Terrain-draped plot polygons (`restored`, `control`, `invasive-watch`, `exclosure`) with treatment filter chips and species/cover inspection.
- **Private Server-Side Proxies (`server/providers/`):**
  - `/api/mpg/ranch` (`server/providers/mpgBigQuery.js`): Serves realistic offline MPG Ranch fixtures with `h3-js` resolution-9 indices by default; switches cleanly to live BigQuery when `MPG_BIGQUERY_PROJECT` and `MPG_BIGQUERY_DATASET` are configured in `.env`.
  - `/api/mpg/titiler` (`server/providers/mpgTitiler.js`): Serves STAC items and synthetic spatial PNG tiles (`rgb`, `ndvi`, `ndre`, `chm`) offline; proxies live TiTiler COGs with a strict `MPG_COG_ALLOWED_PREFIXES` SSRF allowlist when `MPG_TITILER_URL` is configured.

## Connecting Live MPG Ranch Data (`.env`)

No API keys are required to run locally in fixture mode (`npm run dev`). To connect real ranch backends without exposing credentials to the browser, add to `.env`:

```bash
# Live BigQuery (replaces offline ranch fixtures)
MPG_BIGQUERY_PROJECT=your-gcp-project
MPG_BIGQUERY_DATASET=mpg_ranch
# MPG_BIGQUERY_MODE=bigquery
# MPG_BIGQUERY_ACCESS_TOKEN=... (or use Application Default Credentials)

# Live TiTiler + STAC (replaces synthetic offline ODM tiles)
MPG_TITILER_URL=https://your-titiler-service.run.app
MPG_STAC_URL=https://your-stac-catalog/items
MPG_COG_ALLOWED_PREFIXES=https://storage.googleapis.com/your-mpg-bucket/
# MPG_TITILER_TOKEN=...
```

## Keeping Upstream Sync Clean

- All MPG Ranch code is isolated under `server/providers/mpgBigQuery*`, `server/providers/mpgTitiler*`, `src/layers/mpgRanch/`, `src/layers/mpgImagery/`, and `src/app/layers/mpgRanch.js`.
- All rendering adheres strictly to `src/render/rendererOf.js` (zero direct Cesium imports or viewer property access).
- Fork-only MPG Ranch layers are registered in `src/data/localOnlyLayers.js` so upstream share-link token reservations (`src/data/layerStateTokenReservations.json`) remain untouched and conflict-free.
