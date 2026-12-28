import { createMpgTrailCamerasLayer } from '../../layers/mpgRanch/trailCameras.js';
import { createMpgWeatherSoilLayer } from '../../layers/mpgRanch/weatherSoil.js';
import { createMpgBotanicalPlotsLayer } from '../../layers/mpgRanch/botanicalPlots.js';
import { createMpgOdmOverlayLayer } from '../../layers/mpgImagery/odmOverlay.js';
import * as picking from '../../data/pickRegistry.js';
import {
  cockpitHoldsCamera,
  isPointerFree,
} from '../../data/inputOwnership.js';
import { closeContextCard, openContextCard } from '../../ui/contextCard.js';

const appPointer = {
  isPointerFree: () => isPointerFree() && !cockpitHoldsCamera(),
};

/** Bind the MPG Ranch trail cameras layer to application picking and Context cards. */
export function createApplicationMpgTrailCameras(options = {}) {
  return createMpgTrailCamerasLayer({
    picking,
    pointer: appPointer,
    openCard: openContextCard,
    closeCard: closeContextCard,
    ...options,
  });
}

/** Bind the MPG Ranch weather & soil probes layer to application picking and Context cards. */
export function createApplicationMpgWeatherSoil(options = {}) {
  return createMpgWeatherSoilLayer({
    picking,
    pointer: appPointer,
    openCard: openContextCard,
    closeCard: closeContextCard,
    ...options,
  });
}

/** Bind the MPG Ranch botanical & restoration plots layer to application picking and Context cards. */
export function createApplicationMpgBotanicalPlots(options = {}) {
  return createMpgBotanicalPlotsLayer({
    picking,
    pointer: appPointer,
    openCard: openContextCard,
    closeCard: closeContextCard,
    ...options,
  });
}

/** Bind the MPG Ranch ODM drone imagery overlay layer into the application catalog. */
export function createApplicationMpgOdmOverlay(options = {}) {
  return createMpgOdmOverlayLayer({
    ...options,
  });
}
