// Local city search powered by a GeoNames-derived list (src/data/cities.json).
// No API calls, no key needed, results ranked by population.

const MAX_RESULTS = 6;

let citiesPromise;

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });

function countryName(code) {
    try {
        return countryNames.of(code) || code;
    } catch {
        return code;
    }
}

// "Zürich" -> "zurich", "Saint-Denis" -> "saint denis"
function normalize(text) {
    return String(text || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[-'’.]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// Loaded on first search only, so it doesn't slow the initial page load
function loadCities() {
    citiesPromise ??= import('../data/cities.json').then(module =>
        module.default.map(([name, asciiName, lat, lon, countryCode, admin, population]) => {
            const country = countryName(countryCode);

            return {
                name,
                coordinates: [lon, lat],
                population,
                countryCode,
                description: [admin, country].filter(Boolean).join(', '),
                nameKey: normalize(name),
                asciiKey: normalize(asciiName),
                regionKey: normalize(`${admin} ${country}`)
            };
        })
    );

    return citiesPromise;
}

async function searchCities(query, signal) {
    const cities = await loadCities();

    // Tell main.js this request is outdated
    if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
    }

    // "paris, texas" -> name "paris", region "texas"
    const [namePart, ...regionParts] = query.split(',');
    const q = normalize(namePart);
    const region = normalize(regionParts.join(' '));

    if (!q) return [];

    const matches = [];

    for (const city of cities) {
        let tier;

        if (city.nameKey.startsWith(q) || city.asciiKey.startsWith(q)) {
            // "kuala" -> Kuala Lumpur
            tier = 0;
        } else if (
            ` ${city.nameKey}`.includes(` ${q}`) ||
            ` ${city.asciiKey}`.includes(` ${q}`)
        ) {
            // "lumpur" -> Kuala Lumpur
            tier = 1;
        } else {
            continue;
        }

        if (region && !city.regionKey.includes(region)) continue;

        matches.push({ city, tier });
    }

    matches.sort(
        (a, b) => a.tier - b.tier || b.city.population - a.city.population
    );

    return matches.slice(0, MAX_RESULTS).map(({ city }) => ({
        name: city.name,
        description: city.description,
        coordinates: city.coordinates,
        population: city.population,
        countryCode: city.countryCode,
        type: 'City',
        kind: 'city'
    }));
}


// ---------- Random city ----------

const RANDOM_MIN_POPULATION = 100000; // only well-known cities, not tiny towns

export async function randomCity(minPopulation = RANDOM_MIN_POPULATION) {
    const cities = await loadCities();

    let pool = cities.filter(city => city.population >= minPopulation);
    if (pool.length === 0) pool = cities;

    const city = pool[Math.floor(Math.random() * pool.length)];

    return {
        name: city.name,
        description: city.description,
        coordinates: city.coordinates,
        population: city.population,
        countryCode: city.countryCode,
        type: 'City',
        kind: 'city'
    };
}

// Biggest cities of a country (the list is already sorted by population)
export async function topCitiesOfCountry(countryCode, count = 8) {
    const cities = await loadCities();

    return cities
        .filter(city => city.countryCode === countryCode)
        .slice(0, count)
        .map(city => ({ name: city.name, note: 'City' }));
}

// ---------- City from a short share link ----------

// Many cities share a name (Paris, Springfield), so the position picks the right one
export async function findSharedCity(name, lng, lat) {
    const cities = await loadCities();
    const wanted = normalize(name);

    let best = null;
    let bestKm = 5;

    for (const city of cities) {
        if (city.nameKey !== wanted) continue;

        const km = distanceKm(lng, lat, ...city.coordinates);

        if (km < bestKm) {
            best = city;
            bestKm = km;
        }
    }

    if (!best) return null;

    const { description, coordinates, population, countryCode } = best;

    return { name: best.name, description, coordinates, population, countryCode, type: 'City', kind: 'city' };
}

// ---------- Snap a point to the nearest city ----------

function distanceKm(lng1, lat1, lng2, lat2) {
    const toRad = degrees => (degrees * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;

    return 6371 * 2 * Math.asin(Math.sqrt(a));
}

// Nearest city in the local list within maxKm (and above minPopulation), or null
export async function findNearestCity(lng, lat, { maxKm = 25, minPopulation = 0 } = {}) {
    const cities = await loadCities();

    let best = null;
    let bestKm = Infinity;

    for (const city of cities) {
        if (city.population < minPopulation) continue;

        // Cheap check first: skip cities too far north/south
        if (Math.abs(city.coordinates[1] - lat) > maxKm / 111) continue;

        const km = distanceKm(lng, lat, city.coordinates[0], city.coordinates[1]);

        if (km < bestKm) {
            best = city;
            bestKm = km;
        }
    }

    return best && bestKm <= maxKm ? { city: best, distanceKm: bestKm } : null;
}

// ---------- Countries (MapTiler geocoding) ----------

const maptilerKey = import.meta.env.VITE_MAPTILER_KEY;

async function searchCountries(query, signal) {
    if (!maptilerKey) return [];

    // Countries are searched by name only ("paris, texas" is a city search)
    const name = query.split(',')[0].trim();
    if (name.length < 2) return [];

    const params = new URLSearchParams({
        key: maptilerKey,
        types: 'country',
        limit: '3',
        autocomplete: 'true',
        fuzzyMatch: 'false',
        language: 'en'
    });

    const response = await fetch(
        `https://api.maptiler.com/geocoding/${encodeURIComponent(name)}.json?${params}`,
        { signal }
    );

    if (!response.ok) {
        throw new Error(`MapTiler API error: ${response.status}`);
    }

    const data = await response.json();

    return (data.features || [])
        .filter(feature => (feature.place_type || []).includes('country'))
        .map(feature => ({
            name: feature.text || feature.place_name,
            description: '',
            coordinates: feature.geometry?.coordinates || feature.center,
            bbox: feature.bbox || null,
            countryCode: String(feature.properties?.country_code || '').toUpperCase() || null,
            type: 'Country',
            kind: 'country'
        }))
        .filter(place =>
            place.name &&
            Array.isArray(place.coordinates) &&
            place.coordinates.length >= 2 &&
            place.coordinates.every(Number.isFinite)
        );
}

// The geocoding service doesn't list these as countries, so they are added here
const EXTRA_COUNTRIES = [{
    name: 'Palestine',
    description: '',
    coordinates: [35.23, 31.95],
    bbox: [34.2, 31.2, 35.6, 32.6],
    countryCode: 'PS',
    type: 'Country',
    kind: 'country'
}];

function extraCountries(query) {
    const q = normalize(query.split(',')[0]);

    return q.length < 3 ? [] : EXTRA_COUNTRIES.filter(place => normalize(place.name).startsWith(q));
}

// ---------- Combined search ----------

const MAX_COUNTRIES = 2;
const MAX_TOTAL = 6;

export async function searchPlaces(query, signal) {
    const [cities, countries] = await Promise.all([
        searchCities(query, signal),
        searchCountries(query, signal).catch(error => {
            if (error.name === 'AbortError') throw error;

            // Country lookup failing shouldn't hide the city results
            console.warn('Country search failed:', error);
            return [];
        })
    ]);

    const extras = extraCountries(query);
    const others = countries.filter(found => !extras.some(extra => extra.countryCode === found.countryCode));
    const shownCountries = [...extras, ...others].slice(0, MAX_COUNTRIES);
    const countryNames = new Set(shownCountries.map(c => normalize(c.name)));

    // "Singapore" the country replaces "Singapore" the city
    const uniqueCities = cities.filter(city => !countryNames.has(normalize(city.name)));

    return [...shownCountries, ...uniqueCities].slice(0, MAX_TOTAL);
}
// ---------- Cities inside the current view (for the balloon) ----------

let capitalsPromise;

// Cities in the box, capitals first, then by population: [{ place, capital }]
export async function citiesInView(west, south, east, north) {
    capitalsPromise ??= import('../data/countries.json').then(module => module.default);

    const [cities, countries] = await Promise.all([loadCities(), capitalsPromise]);
    const found = [];

    for (const city of cities) {
        const [lng, lat] = city.coordinates;

        if (lat < south || lat > north || (((lng - west) % 360) + 360) % 360 > east - west) continue;

        const capitalName = normalize(countries[city.countryCode]?.capital);
        const { name, description, coordinates, population, countryCode } = city;

        found.push({
            capital: Boolean(capitalName) && (capitalName === city.nameKey || capitalName === city.asciiKey),
            place: { name, description, coordinates, population, countryCode, type: 'City', kind: 'city' }
        });
    }

    return found.sort((a, b) => b.capital - a.capital);
}

// The capital of a country as a city from the list, or null
export async function findCapital(countryCode) {
    capitalsPromise ??= import('../data/countries.json').then(module => module.default);

    const [cities, countries] = await Promise.all([loadCities(), capitalsPromise]);
    const wanted = normalize(countries[countryCode]?.capital);

    const city = wanted && cities.find(item =>
        item.countryCode === countryCode && (item.nameKey === wanted || item.asciiKey === wanted));

    if (!city) return null;

    const { name, description, coordinates, population } = city;

    return { name, description, coordinates, population, countryCode, type: 'City', kind: 'city' };
}