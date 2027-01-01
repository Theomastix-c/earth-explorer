
import {
    Map,
    NavigationControl,
    setWorkerUrl
} from 'maplibre-gl';

import 'maplibre-gl/dist/maplibre-gl.css';

import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

// Configure MapLibre worker for Vite
setWorkerUrl(workerUrl);

// Get MapTiler API key from .env
const maptilerKey = import.meta.env.VITE_MAPTILER_KEY;

// Available map styles
export const mapStyles = {
    base: `https://api.maptiler.com/maps/base-v4/style.json?key=${maptilerKey}`,

    landscape: `https://api.maptiler.com/maps/landscape-v4/style.json?key=${maptilerKey}`,

    hybrid: `https://api.maptiler.com/maps/hybrid-v4/style.json?key=${maptilerKey}`
};


// Initialise the 3D globe
export function initGlobe() {

    const map = new Map({
        container: 'globe',

        style: mapStyles.base,
        center: [0, 20],
        zoom: 1.5,
        attributionControl: true,

        maxTileCacheZoomLevels: 8,
        fadeDuration: 100,
        refreshExpiredTiles: false,
        pixelRatio: Math.min(window.devicePixelRatio, 1.5)
    });

    // Enable globe projection
    map.on('style.load', () => {

        map.setProjection({
            type: 'globe'
        });

    });

    // Add zoom and navigation controls
    map.addControl(
        new NavigationControl(),
        'top-right'
    );

    return map;
}


// Change map style
export function changeMapStyle(map, styleName) {

    const selectedStyle = mapStyles[styleName];

    // Check whether the selected style exists
    if (!selectedStyle) {

        console.error('Invalid map style:', styleName);

        return;
    }

    // Load the selected map style
    map.setStyle(selectedStyle);

}
