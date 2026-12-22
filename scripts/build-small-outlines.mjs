// Builds src/data/small-countries.json: detailed (1:10m Natural Earth) borders for
// SMALL countries only, so the app can draw accurate outlines for them without
// shipping the whole 13 MB file.
//
// Usage:  node scripts/build-small-outlines.mjs path/to/ne_10m_admin_0_countries.geojson [maxKm2]
// Get the input from:
//   https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_admin_0_countries.geojson
//
// The generated file is already included with the app: you only need to run this
// to change which countries count as "small".

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const [, , inputPath, maxArg] = process.argv;
const MAX_KM2 = Number(maxArg) || 8000;

if (!inputPath) {
    console.error('Usage: node scripts/build-small-outlines.mjs <ne_10m_admin_0_countries.geojson> [maxKm2]');
    process.exit(1);
}

const data = JSON.parse(readFileSync(inputPath, 'utf8'));

// Approximate polygon area in km² (good enough to pick out the small countries)
function ringAreaKm2(ring) {
    // Longitudes are unwrapped so shapes crossing the date line don't blow up
    const points = [];
    let previousLng = ring[0][0];

    for (const [lng, lat] of ring) {
        let adjusted = lng;
        while (adjusted - previousLng > 180) adjusted -= 360;
        while (adjusted - previousLng < -180) adjusted += 360;

        previousLng = adjusted;
        points.push([adjusted, lat]);
    }

    const meanLat = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    const scale = Math.cos(meanLat * Math.PI / 180);

    let sum = 0;

    for (let i = 0; i < points.length - 1; i++) {
        const [x1, y1] = [points[i][0] * scale, points[i][1]];
        const [x2, y2] = [points[i + 1][0] * scale, points[i + 1][1]];

        sum += x1 * y2 - x2 * y1;
    }

    return Math.abs(sum / 2) * 111.32 * 110.57;
}

function areaKm2(geometry) {
    const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates];
    let total = 0;

    for (const polygon of polygons) {
        polygon.forEach((ring, index) => {
            const km2 = ringAreaKm2(ring);
            total += index === 0 ? km2 : -km2; // holes subtract
        });
    }

    return total;
}

const round = value => Math.round(value * 1e4) / 1e4; // 4 decimals: about 11 m
const roundCoordinates = coords =>
    typeof coords[0] === 'number' ? coords.map(round) : coords.map(roundCoordinates);

const features = [];

for (const feature of data.features) {
    const props = feature.properties;
    const numeric = Number(props.ISO_N3) > 0 ? Number(props.ISO_N3) : Number(props.ISO_N3_EH);

    if (!(numeric > 0) || !feature.geometry) continue;

    const area = areaKm2(feature.geometry);
    if (area > MAX_KM2) continue;

    features.push({
        type: 'Feature',
        properties: { id: numeric, name: props.NAME, area: Math.round(area) },
        geometry: { type: feature.geometry.type, coordinates: roundCoordinates(feature.geometry.coordinates) }
    });
}

features.sort((a, b) => a.properties.area - b.properties.area);

mkdirSync('src/data', { recursive: true });
writeFileSync('src/data/small-countries.json', JSON.stringify({ type: 'FeatureCollection', features }));

console.log(`Wrote ${features.length} countries under ${MAX_KM2} km² to src/data/small-countries.json`);