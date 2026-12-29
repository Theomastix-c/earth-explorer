import { shapeCountryAt } from './outline.js';

const maptilerKey = import.meta.env.VITE_MAPTILER_KEY;

// Best answer first. Districts and neighbourhoods are NOT in this list: they
// are only used by the 'district' level (very high zoom) below.
const TYPE_PRIORITY = [
    'municipality',
    'joint_municipality',
    'locality',
    'county',
    'subregion',
    'region',
    'country'
];

// Which place types to ask for at each detail level
const LEVEL_TYPES = {
    country: ['country'],
    region: ['region', 'country'],
    city: TYPE_PRIORITY,
    // Most detailed: a district/neighbourhood first, then the usual city fallbacks
    district: ['municipal_district', 'neighbourhood', ...TYPE_PRIORITY]
};

async function request(lng, lat, types, signal) {
    const params = new URLSearchParams({
        key: maptilerKey,
        // Several types, no `limit`: the API returns one feature per type
        types: types.join(','),
        language: 'en'
    });

    return fetch(
        `https://api.maptiler.com/geocoding/${lng},${lat}.json?${params}`,
        { signal }
    );
}

// Returns { name, description, kind, type } or null when nothing is found (e.g. open ocean).
// level: 'country' | 'region' | 'city' (default) - how detailed the answer should be.
export async function reverseLookup(lng, lat, signal, { level = 'city' } = {}) {
    if (!maptilerKey) {
        throw new Error('MapTiler API key is missing. Check your .env file.');
    }

    if (level === 'country') {
        const name = await shapeCountryAt(lng, lat);

        if (name) return { name, description: '', kind: 'country', type: 'country' };
    }

    const types = LEVEL_TYPES[level] || TYPE_PRIORITY;

    let response = await request(lng, lat, types, signal);

    // If any type name is rejected, retry with a minimal safe set
    if (response.status === 400 && (level === 'city' || level === 'district')) {
        response = await request(
            lng,
            lat,
            ['municipality', 'locality', 'region', 'country'],
            signal
        );
    }

    if (!response.ok) {
        throw new Error(`MapTiler reverse geocoding error: ${response.status}`);
    }

    const data = await response.json();

    let best = null;
    let bestRank = Infinity;
    let bestType = null;

    for (const feature of data.features || []) {
        for (const type of feature.place_type || []) {
            const rank = types.indexOf(type);

            if (rank !== -1 && rank < bestRank) {
                best = feature;
                bestRank = rank;
                bestType = type;
            }
        }
    }

    if (!best) return null;

    const fullName = best.place_name || best.text;

    return {
        name: best.text || fullName.split(',')[0],
        // "Ipoh, Perak, Malaysia" -> "Perak, Malaysia"
        description: fullName.split(',').slice(1).join(',').trim(),
        kind: bestType === 'country' ? 'country' : 'city',
        // The level that matched, e.g. 'municipality', 'region', 'country'
        type: bestType
    };
}