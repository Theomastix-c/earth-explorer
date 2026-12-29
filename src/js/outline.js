import { feature, merge } from 'topojson-client';
import { getCountryGeometryKey } from './info.js';

// Marks a searched country on the map.
//
//   Large countries : an amber outline (Natural Earth 1:50m via "world-atlas")
//   Small countries : a tiny pin while zoomed out. Once you zoom in far enough for
//                     the shape to be clearly visible, the pin fades away and a more
//                     detailed outline (Natural Earth 1:10m) fades in.
//
// The data files are only downloaded the first time they are needed.

const SOURCE_ID = 'country-outline';
const FILL_ID = 'country-outline-fill';
const LINE_ID = 'country-outline-line';
const COLOR = '#ffb347';
const FILL_OPACITY = 0.14;
const LINE_OPACITY = 0.95;

// Countries smaller than this (km²) use the pin-then-outline behaviour
const SMALL_COUNTRY_KM2 = 2000;

// A small country's outline fades in once the country is about this many pixels wide
const OUTLINE_TARGET_PX = 90;

let topologyPromise;
let smallPromise;

function loadTopology() {
    topologyPromise ??= import('world-atlas/countries-50m.json').then(module => module.default);

    return topologyPromise;
}

function loadSmallCountries() {
    smallPromise ??= import('../data/small-countries.json').then(module => module.default);

    return smallPromise;
}

// The map data draws northern Cyprus as its own shape: join it to the rest
function countryShape(topology, geometry) {
    if (geometry.properties?.name !== 'Cyprus') return feature(topology, geometry);

    const parts = topology.objects.countries.geometries.filter(item =>
        ['Cyprus', 'N. Cyprus'].includes(item.properties?.name));

    return { type: 'Feature', properties: { name: 'Cyprus' }, geometry: merge(topology, parts) };
}

// Countries the lookup service gets wrong or misses: checked against their shapes
const SHAPE_CHECKED = ['Palestine', 'Cyprus'];

function insideRing([x, y], ring) {
    let inside = false;

    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];

        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }

    return inside;
}

// Returns 'Palestine', 'Cyprus' or null
export async function shapeCountryAt(lng, lat) {
    const topology = await loadTopology();

    return SHAPE_CHECKED.find(name => {
        const geometry = topology.objects.countries.geometries.find(item => item.properties?.name === name);
        const shape = countryShape(topology, geometry).geometry;
        const polygons = shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates;

        return polygons.some(([outer]) => insideRing([lng, lat], outer));
    }) || null;
}

function normalizeName(text) {
    return String(text || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

// The 1:50m shapes are made for spherical maps, where a country simply continues
// across the date line (180°). On a flat GeoJSON map that step from +180 to -180
// becomes a straight line across the whole world: the stripes you saw on Russia,
// Fiji and Antarctica. Renumbering the longitudes so a shape continues past 180
// (181 instead of -179) removes the step, and MapLibre wraps such shapes around
// the edge of the map correctly.
export function unwrapAntimeridian(shape) {
    const fixPolygon = polygon => {
        let reference = null;

        return polygon.map(ring => {
            const points = [];
            let previous = null;

            for (const [lng, lat] of ring) {
                let adjusted = lng;

                if (previous !== null) {
                    while (adjusted - previous > 180) adjusted -= 360;
                    while (adjusted - previous < -180) adjusted += 360;
                }

                points.push([adjusted, lat]);
                previous = adjusted;
            }

            // A ring that goes all the way around a pole (Antarctica) doesn't close
            // on a flat map: run it along the pole to close it
            const first = points[0];
            const last = points[points.length - 1];

            if (Math.abs(last[0] - first[0]) > 180) {
                const meanLat = points.reduce((sum, point) => sum + point[1], 0) / points.length;
                const pole = meanLat < 0 ? -90 : 90;

                points.push([last[0], pole], [first[0], pole], [first[0], first[1]]);
            }

            // Holes must sit on the same side of the date line as their outer ring
            if (reference === null) {
                reference = points[0][0];
            } else {
                let shift = 0;

                while (points[0][0] + shift - reference > 180) shift -= 360;
                while (points[0][0] + shift - reference < -180) shift += 360;

                if (shift) points.forEach(point => { point[0] += shift; });
            }

            return points;
        });
    };

    const { geometry } = shape;

    let fixed = shape;

    if (geometry.type === 'Polygon') {
        fixed = { ...shape, geometry: { type: 'Polygon', coordinates: fixPolygon(geometry.coordinates) } };
    } else if (geometry.type === 'MultiPolygon') {
        fixed = { ...shape, geometry: { type: 'MultiPolygon', coordinates: geometry.coordinates.map(fixPolygon) } };
    }

    // Safety net: a shape wider than the whole world can't be drawn flat, so give up
    // on it (the caller then falls back to a pin)
    const polygons = fixed.geometry.type === 'MultiPolygon' ? fixed.geometry.coordinates : [fixed.geometry.coordinates];

    const tooWide = polygons.some(polygon => polygon.some(ring => {
        const lngs = ring.map(point => point[0]);

        return Math.max(...lngs) - Math.min(...lngs) > 360;
    }));

    return tooWide ? null : fixed;
}

// Bounding box of a shape. Longitudes are unwrapped, so countries that cross the
// date line (Kiribati, Fiji, ...) get a sensible box instead of the whole world.
function boundsOf(geometry) {
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    let reference = null;

    const walk = coordinates => {
        if (typeof coordinates[0] !== 'number') {
            coordinates.forEach(walk);
            return;
        }

        let [lng, lat] = coordinates;

        reference ??= lng;
        while (lng - reference > 180) lng -= 360;
        while (lng - reference < -180) lng += 360;

        west = Math.min(west, lng);
        east = Math.max(east, lng);
        south = Math.min(south, lat);
        north = Math.max(north, lat);
    };

    walk(geometry.coordinates);

    return { west, east, south, north };
}

function centerOf({ west, east, south, north }) {
    let lng = (west + east) / 2;

    if (lng > 180) lng -= 360;
    if (lng < -180) lng += 360;

    return [lng, (south + north) / 2];
}

// The box to point the camera at: the biggest land mass, plus large or nearby parts.
// Far-off territories (Azores, Easter Island, Alaska) are still outlined, but ignored here.
export function mainBounds(geometry) {
    const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates];

    const parts = polygons.map(coordinates => {
        const box = boundsOf({ coordinates });
        const cos = Math.cos((box.south + box.north) / 2 * Math.PI / 180);

        // Land area of the outline (not of its box, which overstates island chains like Alaska's)
        const ring = coordinates[0];
        const size = Math.abs(ring.reduce((sum, [x, y], i) => {
            const [nextX, nextY] = ring[(i + 1) % ring.length];

            return sum + x * nextY - nextX * y;
        }, 0) / 2) * cos;

        return { ...box, size };
    }).sort((a, b) => b.size - a.size);

    const [main, ...rest] = parts;
    const box = { west: main.west, east: main.east, south: main.south, north: main.north };
    let added = true;

    while (added) {
        added = false;

        for (let i = rest.length - 1; i >= 0; i--) {
            const part = rest[i];
            // Same side of the date line as the box
            const shift = 360 * Math.round((box.west + box.east - part.west - part.east) / 720);
            const west = part.west + shift;
            const east = part.east + shift;

            const gap = Math.max(west - box.east, box.west - east, part.south - box.north, box.south - part.north);

            if (gap > 5 && part.size < main.size * 0.25) continue;

            box.west = Math.min(box.west, west);
            box.east = Math.max(box.east, east);
            box.south = Math.min(box.south, part.south);
            box.north = Math.max(box.north, part.north);
            rest.splice(i, 1);
            added = true;
        }
    }

    return box;
}

// The map zoom at which a shape this big is OUTLINE_TARGET_PX pixels wide
function zoomForSize({ west, east, south, north }) {
    const midLat = (south + north) / 2;
    const cos = Math.max(0.2, Math.cos(midLat * Math.PI / 180));

    const widthKm = (east - west) * 111.32 * cos;
    const heightKm = (north - south) * 110.57;
    const meters = Math.max(widthKm, heightKm, 0.05) * 1000;

    // MapLibre: about 78,271 metres per pixel at zoom 0 on the equator
    const zoom = Math.log2((78271.5 * cos * OUTLINE_TARGET_PX) / meters);

    return Math.min(13, Math.max(3, zoom));
}

export function createCountryOutline(map, { createMarker, onBounds } = {}) {
    // What is currently drawn: { feature, fade } (fade = zoom range, or null)
    let current = null;
    let requestId = 0;

    let marker = null;
    let pinElement = null;
    let pinHideZoom = null;

    // Default marker factory: a real MapLibre marker, loaded only when needed
    const makeMarker = createMarker || (async (lngLat, element) => {
        const { Marker } = await import('maplibre-gl');

        return new Marker({ element }).setLngLat(lngLat).addTo(map);
    });

    // ---------- Outline layers ----------

    // Keep the outline under the map's labels so place names stay readable
    function firstSymbolLayerId() {
        const layers = map.getStyle()?.layers || [];

        return layers.find(layer => layer.type === 'symbol')?.id;
    }

    // Opacity that fades in with zoom (small countries) or stays constant (large ones)
    function opacity(max, fade) {
        if (!fade) return max;

        return ['interpolate', ['linear'], ['zoom'], fade.from, 0, fade.to, max];
    }

    // (Re)draws the outline. Switching the map style wipes custom layers, so this
    // also runs after every style change.
    function draw() {
        try {
            if (!map.getStyle()) return;

            for (const id of [LINE_ID, FILL_ID]) {
                if (map.getLayer(id)) map.removeLayer(id);
            }

            if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);

            if (!current) return;

            map.addSource(SOURCE_ID, { type: 'geojson', data: current.feature });

            const before = firstSymbolLayerId();
            // Amber disappears into desert imagery, so satellite views use cyan
            const satellite = /satellite/i.test(JSON.stringify(map.getStyle().sources));
            const color = satellite ? '#00e5ff' : COLOR;

            map.addLayer({
                id: FILL_ID,
                type: 'fill',
                source: SOURCE_ID,
                paint: { 'fill-color': color, 'fill-opacity': opacity(FILL_OPACITY, current.fade) }
            }, before);

            map.addLayer({
                id: LINE_ID,
                type: 'line',
                source: SOURCE_ID,
                layout: { 'line-join': 'round' },
                paint: { 'line-color': color, 'line-width': 2.2, 'line-opacity': opacity(LINE_OPACITY, current.fade) }
            }, before);
        } catch (error) {
            // The style may still be loading: the style.load handler draws again
            console.debug('Country outline will draw once the style has loaded:', error.message);
        }
    }

    map.on('style.load', draw);

    function removeOutline() {
        if (current) {
            current = null;
            draw();
        }
    }

    // ---------- Tiny pin for small countries (visible while zoomed out) ----------

    // Fade the pin out as the outline fades in
    function syncPin() {
        if (!pinElement || pinHideZoom === null) return;

        pinElement.classList.toggle('pin--faded', map.getZoom() >= pinHideZoom);
    }

    map.on('zoom', syncPin);

    function removePin() {
        marker?.remove();

        marker = null;
        pinElement = null;
        pinHideZoom = null;
    }

    async function addPin(lngLat, hideZoom, id) {
        const element = document.createElement('div');
        element.className = 'pin pin--country pin--tiny';

        const created = await makeMarker(lngLat, element);

        // A newer search replaced this one while the marker was loading
        if (id !== requestId) {
            created.remove();
            return;
        }

        marker = created;
        pinElement = element;
        pinHideZoom = hideZoom;

        syncPin();
    }

    // ---------- Public ----------

    // Returns 'drawn', 'missing' (no shape for this country) or 'stale' (a newer
    // selection replaced this one while it was loading)
    async function show(place) {
        const id = ++requestId;

        const key = await getCountryGeometryKey(place);
        if (id !== requestId) return 'stale';

        const wanted = [key?.name, place.name].map(normalizeName).filter(Boolean);
        const isSmall = Boolean(key?.area && key.area < SMALL_COUNTRY_KM2);

        let shape = null;

        // Small countries: look for the detailed 1:10m shape first
        if (isSmall) {
            const collection = await loadSmallCountries();
            if (id !== requestId) return 'stale';

            shape =
                collection.features.find(item => key.numeric && item.properties.id === key.numeric) ||
                collection.features.find(item => wanted.includes(normalizeName(item.properties.name))) ||
                null;
        }

        // Everyone else (and small countries without a detailed shape): the 1:50m shape
        if (!shape) {
            const topology = await loadTopology();
            if (id !== requestId) return 'stale';

            const geometries = topology.objects.countries.geometries;

            const geometry =
                (key?.numeric && geometries.find(item => Number(item.id) === key.numeric)) ||
                geometries.find(item => wanted.includes(normalizeName(item.properties?.name)));

            shape = geometry ? unwrapAntimeridian(countryShape(topology, geometry)) : null;
        }

        if (!shape) {
            removeOutline();
            removePin();

            return 'missing';
        }

        removePin();
        onBounds?.(mainBounds(shape.geometry));

        if (isSmall) {
            // Pin while zoomed out, outline once zoomed in
            const bounds = boundsOf(shape.geometry);
            const showAt = zoomForSize(bounds);

            current = { feature: shape, fade: { from: showAt - 0.6, to: showAt + 0.4 } };
            draw();

            await addPin(centerOf(bounds), showAt - 0.1, id);
        } else {
            current = { feature: shape, fade: null };
            draw();
        }

        return id === requestId ? 'drawn' : 'stale';
    }

    function clear() {
        requestId++;

        removeOutline();
        removePin();
    }

    return { show, clear };
}