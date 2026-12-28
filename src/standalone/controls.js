import { createApplicationControls } from '../app/controls.js';
import { applicationServices } from '../services/application.js';
import { getStandaloneCatalog } from './catalog.js';

export const MPG_RANCH_START_VIEW = Object.freeze({
  lon: -114.022,
  lat: 46.705,
  height: 9500,
  heading: 62,
  pitch: -32,
});

export const MPG_RANCH_START_LAYERS = Object.freeze([
  'mpg-odm-overlay',
  'mpg-trail-cameras',
  'mpg-weather-soil',
  'mpg-botanical-plots',
]);

export function createStandaloneControls(options) {
  return createApplicationControls({
    catalog: options?.catalog ?? getStandaloneCatalog(),
    // Open directly over MPG Ranch (Bitterroot Valley -> Mount Baldy); the brand logo returns here.
    startView: MPG_RANCH_START_VIEW,
    startLayers: MPG_RANCH_START_LAYERS,
    spotWeatherService: applicationServices.weather,
    ...options,
  });
}
