import { findNearestCity } from './search.js';

// Loads extra information about a place:
//  - Wikipedia: short description + photo + link
//  - Open-Meteo: current weather (cities only)
//
// Results are cached per place, so reopening a place is instant.

const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const WIKI_REST = 'https://en.wikipedia.org/api/rest_v1/page/summary/';
const WEATHER_API = 'https://api.open-meteo.com/v1/forecast';

const WIKI_TTL = 60 * 60 * 1000;   // descriptions barely change: 1 hour
const WEATHER_TTL = 10 * 60 * 1000; // weather: 10 minutes
const COUNTRY_TTL = 24 * 60 * 60 * 1000; // country statistics: 1 day
const GUIDE_TTL = 24 * 60 * 60 * 1000;   // city guides: 1 day

const cache = new Map();

// Same place asked twice (or prefetched on hover) -> one request, instant reuse.
// Entries expire so weather never goes stale during a long session.
function cached(key, load, ttl) {
    const hit = cache.get(key);

    if (hit && Date.now() - hit.time < ttl) return hit.promise;

    const promise = load().catch(error => {
        // Don't keep failures: let the next open try again
        if (cache.get(key)?.promise === promise) cache.delete(key);
        throw error;
    });

    cache.set(key, { promise, time: Date.now() });

    return promise;
}

function normalize(text) {
    return String(text || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function distanceKm(lng1, lat1, lng2, lat2) {
    const toRad = degrees => (degrees * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;

    return 6371 * 2 * Math.asin(Math.sqrt(a));
}

// Keep the description short: roughly 3 sentences
function shorten(text, max = 420) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();

    if (clean.length <= max) return clean;

    const cut = clean.slice(0, max);
    const lastSentence = cut.lastIndexOf('. ');

    return lastSentence > 150
        ? cut.slice(0, lastSentence + 1)
        : cut.replace(/\s+\S*$/, '') + '…';
}

function safeUrl(url) {
    return typeof url === 'string' && url.startsWith('https://') ? url : null;
}

// ---------- Wikipedia ----------

async function wikiSummary(title) {
    try {
        const response = await fetch(WIKI_REST + encodeURIComponent(title.replace(/ /g, '_')));
        if (!response.ok) return null;

        return await response.json();
    } catch {
        return null;
    }
}

function summaryToInfo(summary) {
    return {
        title: summary.title,
        extract: shorten(summary.extract),
        thumbnail: safeUrl(summary.thumbnail?.source || summary.originalimage?.source),
        url: safeUrl(summary.content_urls?.desktop?.page)
    };
}

function isUsable(summary) {
    return Boolean(summary && summary.type !== 'disambiguation' && summary.extract);
}

// Is this article about a place near the one we searched? (stops "Springfield"
// or "George Town" from matching a different town with the same name)
function isNearby(summary, place, maxKm = 50) {
    const coordinates = summary.coordinates;
    if (!coordinates) return false;

    const [lng, lat] = place.coordinates;

    return distanceKm(lng, lat, coordinates.lon, coordinates.lat) < maxKm;
}

// Wikipedia titles for towns usually look like "George Town, Penang".
// "Penang, Malaysia" in the card's subtitle gives us the pieces to build those.
function candidateTitles(place) {
    const parts = (place.description || '')
        .split(',')
        .map(part => part.trim())
        .filter(Boolean);

    const region = parts.length > 1 ? parts[0] : '';
    const country = parts.length > 0 ? parts[parts.length - 1] : '';

    return [...new Set([
        region && `${place.name}, ${region}`,
        country && `${place.name}, ${country}`,
        place.name
    ].filter(Boolean))];
}

// Most specific title that is also near the searched coordinates wins
async function wikiByTitles(place) {
    const titles = candidateTitles(place);
    const summaries = await Promise.all(titles.map(wikiSummary));

    const match = summaries.find(summary =>
        isUsable(summary) && isNearby(summary, place)
    );

    return match ? summaryToInfo(match) : null;
}

// Fallback: list Wikipedia articles around the coordinates (titles only, up to
// 100) and pick the one named after the city.
async function wikiByLocation(place) {
    const [lng, lat] = place.coordinates;

    const params = new URLSearchParams({
        action: 'query',
        format: 'json',
        origin: '*',
        list: 'geosearch',
        gscoord: `${lat}|${lng}`,
        gsradius: '10000',
        gslimit: '100'
    });

    const response = await fetch(`${WIKI_API}?${params}`);
    if (!response.ok) return null;

    const data = await response.json();
    const results = data.query?.geosearch || [];

    const wanted = normalize(place.name);
    const lowerName = place.name.toLowerCase();

    const match =
        results.find(result => normalize(result.title) === wanted) ||
        results.find(result => {
            const title = result.title.toLowerCase();
            return title.startsWith(`${lowerName},`) || title.startsWith(`${lowerName} (`);
        });

    if (!match) return null;

    const summary = await wikiSummary(match.title);

    return isUsable(summary) ? summaryToInfo(summary) : null;
}

async function loadWiki(place) {
    if (place.kind === 'country') {
        let summary = await wikiSummary(place.name);

        // "Georgia" is a disambiguation page; the country article has a suffix
        if (!isUsable(summary)) {
            summary = await wikiSummary(`${place.name} (country)`);
        }

        // Never show a disambiguation page as the description
        return isUsable(summary) ? summaryToInfo(summary) : null;
    }

    return (await wikiByTitles(place)) || (await wikiByLocation(place));
}

export function getWikiInfo(place) {
    const [lng, lat] = place.coordinates;
    const key = `wiki|${place.kind}|${place.name}|${lat.toFixed(2)}|${lng.toFixed(2)}`;

    return cached(key, () => loadWiki(place), WIKI_TTL);
}

// ---------- Weather (Open-Meteo) ----------

// WMO weather codes used by Open-Meteo
function describeWeather(code, isDay) {
    if (code === 0) return isDay ? ['Clear sky', '☀️'] : ['Clear sky', '🌙'];
    if (code === 1) return ['Mostly clear', isDay ? '🌤️' : '🌙'];
    if (code === 2) return ['Partly cloudy', '⛅'];
    if (code === 3) return ['Overcast', '☁️'];
    if (code === 45 || code === 48) return ['Fog', '🌫️'];
    if (code >= 51 && code <= 57) return ['Drizzle', '🌦️'];
    if (code >= 61 && code <= 67) return ['Rain', '🌧️'];
    if (code >= 71 && code <= 77) return ['Snow', '❄️'];
    if (code >= 80 && code <= 82) return ['Rain showers', '🌦️'];
    if (code === 85 || code === 86) return ['Snow showers', '🌨️'];
    if (code >= 95) return ['Thunderstorm', '⛈️'];

    return ['Unknown', '🌡️'];
}

async function loadWeather(place) {
    const [lng, lat] = place.coordinates;

    const params = new URLSearchParams({
        latitude: lat.toFixed(2),
        longitude: lng.toFixed(2),
        current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day',
        timezone: 'auto'
    });

    const response = await fetch(`${WEATHER_API}?${params}`);
    if (!response.ok) throw new Error(`Weather API error: ${response.status}`);

    const data = await response.json();
    const current = data.current;

    if (!current) return null;

    const [label, icon] = describeWeather(current.weather_code, current.is_day === 1);

    return {
        label,
        icon,
        temperature: Math.round(current.temperature_2m),
        feelsLike: Math.round(current.apparent_temperature),
        humidity: Math.round(current.relative_humidity_2m),
        wind: Math.round(current.wind_speed_10m),
        elevation: Number.isFinite(data.elevation) ? Math.round(data.elevation) : null,
        timezone: data.timezone || null
    };
}

export function getWeather(place) {
    const [lng, lat] = place.coordinates;
    const key = `weather|${lat.toFixed(2)}|${lng.toFixed(2)}`;

    return cached(key, () => loadWeather(place), WEATHER_TTL);
}

// ---------- Country statistics (bundled GeoNames data) ----------
// src/data/countries.json is created by scripts/build-cities.mjs

const CONTINENTS = {
    AF: 'Africa',
    AN: 'Antarctica',
    AS: 'Asia',
    EU: 'Europe',
    NA: 'North America',
    OC: 'Oceania',
    SA: 'South America'
};

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });
const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' });

let countriesPromise;

function loadCountries() {
    countriesPromise ??= import('../data/countries.json').then(module => {
        const countries = module.default;
        const byName = new Map();

        // Match by GeoNames' name and by the browser's English name for the code
        for (const [code, country] of Object.entries(countries)) {
            byName.set(normalize(country.name), code);

            try {
                byName.set(normalize(regionNames.of(code)), code);
            } catch {
                // Unknown code: the GeoNames name above still works
            }
        }

        return { countries, byName };
    });

    return countriesPromise;
}

// "ms-MY,en,zh,ta" -> "Malay, English, Chinese, Tamil"
function languageList(codes) {
    const seen = new Set();
    const names = [];

    for (const raw of String(codes || '').split(',')) {
        const base = raw.trim().split('-')[0].toLowerCase();

        if (!base || seen.has(base)) continue;
        seen.add(base);

        try {
            const name = languageNames.of(base);
            if (name && name.toLowerCase() !== base) names.push(name);
        } catch {
            // Unknown language code: skip it
        }
    }

    return names.slice(0, 4).join(', ');
}

function currencyLabel(code, fallbackName) {
    if (!code) return '';

    let name = fallbackName;

    try {
        name = currencyNames.of(code) || fallbackName;
    } catch {
        // keep the GeoNames name
    }

    return name ? `${name} (${code})` : code;
}

async function loadCountryStats(place) {
    const { countries, byName } = await loadCountries();

    const code =
        (place.countryCode && countries[place.countryCode] ? place.countryCode : null) ||
        byName.get(normalize(place.name));

    const country = code ? countries[code] : null;
    if (!country) return null;

    const phone = String(country.phone || '').split(/\s|and/)[0].replace(/^\+/, '');

    return {
        capital: country.capital || '',
        population: country.population || null,
        area: country.area || null,
        region: CONTINENTS[country.continent] || '',
        languages: languageList(country.languages),
        currencies: currencyLabel(country.currencyCode, country.currencyName),
        callingCode: phone ? `+${phone}` : '',
        domain: country.tld || '',
        flag: `https://flagcdn.com/w80/${code.toLowerCase()}.png`
    };
}

export function getCountryStats(place) {
    return cached(`country|${normalize(place.name)}`, () => loadCountryStats(place), COUNTRY_TTL);
}

// ---------- City guide: top attractions (Wikidata) ----------
//
// Wikidata has a record for most notable landmarks, each with coordinates and a
// count of how many Wikipedia languages cover it. We ask for landmarks of the
// right kinds (museums, temples, castles, parks, ...) within a few km of the
// city and keep the most widely documented ones: a popularity ranking.

const WDQS_API = 'https://query.wikidata.org/sparql';

// Kinds of place worth showing (Wikidata class ids). Direct matches only: following
// chains of "type of type of ..." made big cities too slow and they timed out.
const ATTRACTION_CLASSES = [
    'Q570116',  // tourist attraction
    'Q33506',   // museum
    'Q1081138', // historic site
    'Q839954',  // archaeological site
    'Q4989906', // monument
    'Q179700',  // statue
    'Q23413',   // castle
    'Q16560',   // palace
    'Q57821',   // fortification
    'Q12518',   // tower
    'Q11303',   // skyscraper
    'Q12280',   // bridge
    'Q1370598', // place of worship
    'Q44539',   // temple
    'Q160742',  // Buddhist temple
    'Q842402',  // Hindu temple
    'Q32815',   // mosque
    'Q2977',    // cathedral
    'Q16970',   // church building
    'Q22698',   // park
    'Q1107656', // garden
    'Q167346',  // botanical garden
    'Q43501',   // zoo
    'Q34038',   // waterfall
    'Q40080',   // beach
    'Q39715',   // lighthouse
    'Q8502'     // mountain
];

// Dense big cities have thousands of items nearby: look closer and be pickier
function attractionSearchSize(population) {
    if (population >= 1000000) return { radiusKm: 6, minLinks: 15 };
    if (population >= 250000) return { radiusKm: 10, minLinks: 8 };

    return { radiusKm: 15, minLinks: 3 };
}

function attractionQuery(lng, lat, { radiusKm, minLinks }) {
    return `
SELECT ?item ?itemLabel ?itemDescription ?sitelinks ?loc ?countryCodes WHERE {
  {
    SELECT ?item (MAX(?links) AS ?sitelinks) (SAMPLE(?location) AS ?loc)
           (GROUP_CONCAT(DISTINCT ?cc; separator=",") AS ?countryCodes) WHERE {
      SERVICE wikibase:around {
        ?item wdt:P625 ?location .
        bd:serviceParam wikibase:center "Point(${lng.toFixed(5)} ${lat.toFixed(5)})"^^geo:wktLiteral .
        bd:serviceParam wikibase:radius "${radiusKm}" .
      }
      ?item wikibase:sitelinks ?links .
      FILTER(?links >= ${minLinks})
      { ?item wdt:P31 ?class . VALUES ?class { ${ATTRACTION_CLASSES.map(id => `wd:${id}`).join(' ')} } }
      UNION { ?item wdt:P1435 wd:Q9259 }
      OPTIONAL { ?item wdt:P17/wdt:P297 ?cc . }
    }
    GROUP BY ?item
    ORDER BY DESC(?sitelinks)
    LIMIT 40
  }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}
ORDER BY DESC(?sitelinks)`;
}

async function runSparql(query, timeoutMs = 12000) {
    const params = new URLSearchParams({ query, format: 'json' });

    const response = await fetch(`${WDQS_API}?${params}`, {
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
    });

    if (!response.ok) throw new Error(`Wikidata error: ${response.status}`);

    const data = await response.json();

    return data.results?.bindings || [];
}

async function runAttractionQuery(lng, lat, size, timeoutMs) {
    return runSparql(attractionQuery(lng, lat, size), timeoutMs);
}

// Territories whose landmarks Wikidata files under the parent country
const PARENT_COUNTRY = {
    HK: 'CN', MO: 'CN', PR: 'US', GU: 'US', VI: 'US', AS: 'US', MP: 'US',
    GL: 'DK', FO: 'DK', NC: 'FR', PF: 'FR', RE: 'FR', GP: 'FR', MQ: 'FR',
    GF: 'FR', YT: 'FR', BM: 'GB', KY: 'GB', GI: 'GB', AW: 'NL', CW: 'NL', SX: 'NL'
};

function sameCountry(a, b) {
    if (!a || !b || a === b) return true;

    return PARENT_COUNTRY[a] === b || PARENT_COUNTRY[b] === a ||
        (PARENT_COUNTRY[a] && PARENT_COUNTRY[a] === PARENT_COUNTRY[b]);
}

// "Point(103.79 1.40)" -> { lng, lat }
function parsePoint(value) {
    const match = String(value || '').match(/Point\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/i);

    return match ? { lng: Number(match[1]), lat: Number(match[2]) } : null;
}

// Does this landmark really belong to the searched city, or to a neighbour?
// (e.g. Singapore Zoo turning up when searching Johor Bahru)
async function belongsToCity(place, row) {
    // 1. Wikidata says it is in another country
    const codes = String(row.countryCodes?.value || '').split(',').filter(Boolean);

    if (place.countryCode && codes.length > 0 &&
        !codes.some(code => sameCountry(code, place.countryCode))) {
        return false;
    }

    // 2. Another sizeable city's centre is clearly closer to it than ours is
    const point = parsePoint(row.loc?.value);
    if (!point) return true;

    return !(await isInOtherCity(place, point.lng, point.lat));
}

// True when another sizeable city (or a city across the border) is clearly closer
// to this point than the searched city is
async function isInOtherCity(place, lng, lat) {
    const [ownLng, ownLat] = place.coordinates;
    const population = place.population || 0;
    const rivalMinPopulation = Math.min(100000, Math.max(20000, population * 0.15), population || 20000);

    const nearest = await findNearestCity(lng, lat, { maxKm: 60, minPopulation: rivalMinPopulation });
    if (!nearest) return false;

    const [cityLng, cityLat] = nearest.city.coordinates;
    const isOwnCity = Math.abs(cityLng - ownLng) < 0.002 && Math.abs(cityLat - ownLat) < 0.002;

    if (isOwnCity) return false;

    // The nearest city is in another country
    if (place.countryCode && nearest.city.countryCode &&
        !sameCountry(nearest.city.countryCode, place.countryCode)) {
        return true;
    }

    // A neighbour in the same country only counts as a rival if it is a comparable
    // city: Woodlands is a district of Singapore, Petaling Jaya is a city of its own
    if (nearest.city.population < population * 0.3) return false;

    return distanceKm(lng, lat, ownLng, ownLat) > nearest.distanceKm * 1.3;
}

async function loadCityGuide(place) {
    const [lng, lat] = place.coordinates;
    const size = attractionSearchSize(place.population || 0);

    let rows;

    try {
        rows = await runAttractionQuery(lng, lat, size, 10000);
    } catch (error) {
        // Too slow or too busy: try once more with a smaller, pickier search
        rows = await runAttractionQuery(lng, lat, {
            radiusKm: Math.max(3, Math.round(size.radiusKm / 2)),
            minLinks: size.minLinks * 2
        }, 8000);
    }

    const cityName = normalize(place.name);
    const seen = new Set();
    const attractions = [];

    for (const row of rows) {
        const name = row.itemLabel?.value || '';
        const key = normalize(name);

        // No English name (the label is just an id like "Q123"), the city itself, or a repeat
        if (!name || /^Q\d+$/.test(name) || key === cityName || seen.has(key)) continue;

        // Skip landmarks that belong to a neighbouring city or country
        if (!(await belongsToCity(place, row))) continue;

        seen.add(key);

        const description = row.itemDescription?.value || '';

        const point = parsePoint(row.loc?.value);

        attractions.push({
            name,
            note: description.charAt(0).toUpperCase() + description.slice(1),
            coordinates: point ? [point.lng, point.lat] : null
        });

        if (attractions.length === 10) break;
    }

    if (attractions.length === 0) return null;

    return {
        title: place.name,
        url: 'https://www.wikidata.org/',
        attractions
    };
}

export function getCityGuide(place) {
    const [lng, lat] = place.coordinates;
    const key = `guide|${normalize(place.name)}|${lat.toFixed(2)}|${lng.toFixed(2)}`;

    return cached(key, () => loadCityGuide(place), GUIDE_TTL);
}

// ---------- Restaurants and hotels (OpenStreetMap, via Overpass) ----------
//
// OpenStreetMap has no ratings, so "top" means best documented: hotels with 4-5
// stars or a Wikidata entry, restaurants with a website and a cuisine (chains
// excluded). The data loads only when its tab is opened.

const OVERPASS_ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
];

const NEARBY_TTL = 6 * 60 * 60 * 1000; // 6 hours

function nearbyRadiusMeters(population) {
    if (population >= 1000000) return 3000;
    if (population >= 250000) return 5000;

    return 8000;
}

// Tries each public Overpass server in turn
async function runOverpass(query) {
    let lastError = new Error('Overpass is unavailable');

    for (const endpoint of OVERPASS_ENDPOINTS) {
        try {
            const response = await fetch(endpoint, {
                method: 'POST',
                body: new URLSearchParams({ data: query }),
                signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(25000) : undefined
            });

            if (!response.ok) {
                lastError = new Error(`Overpass error: ${response.status}`);
                continue;
            }

            const data = await response.json();

            // A busy server can answer 200 with an error note and no results
            if (/runtime error/i.test(data.remark || '') && !(data.elements || []).length) {
                lastError = new Error(data.remark);
                continue;
            }

            return data.elements || [];
        } catch (error) {
            lastError = error;
        }
    }

    throw lastError;
}

// Best-documented candidates first; a second, wider query only for small places
function nearbyQueries(kind, lat, lng, radius, countryCode) {
    // Only places inside the country's area
    const area = countryCode ? `area["ISO3166-1"="${countryCode}"]->.country;` : '';
    const inside = countryCode ? '(area.country)' : '';
    const around = `${inside}(around:${radius},${lat.toFixed(5)},${lng.toFixed(5)})`;

    if (kind === 'hotel') {
        return [
            `[out:json][timeout:20];${area}(` +
            `nwr["tourism"="hotel"]["name"]["stars"~"^[45]"]${around};` +
            `nwr["tourism"="hotel"]["name"]["wikidata"]${around};` +
            `);out tags center 200;`,
            `[out:json][timeout:20];${area}` +
            `nwr["tourism"~"^(hotel|resort|guest_house)$"]["name"]${around};out tags center 150;`
        ];
    }

    return [
        `[out:json][timeout:20];${area}(` +
        `nwr["amenity"="restaurant"]["name"]["wikidata"]${around};` +
        `nwr["amenity"="restaurant"]["name"]["cuisine"]["website"][!"brand"]${around};` +
        `);out tags center 250;`,
        `[out:json][timeout:20];${area}` +
        `nwr["amenity"="restaurant"]["name"][!"brand"]${around};out tags center 150;`
    ];
}

function nearbyScore(tags, kind) {
    let score = 0;

    if (kind === 'hotel') score += (parseFloat(tags.stars) || 0) * 10;
    if (tags.wikidata || tags.wikipedia) score += 12;
    if (tags.website || tags['contact:website']) score += 3;
    if (tags.phone || tags['contact:phone']) score += 1;
    if (tags.opening_hours) score += 1;
    if (kind === 'restaurant' && tags.cuisine) score += 2;

    return score;
}

// "italian;pizza" -> "Italian, Pizza"
function cuisineLabel(cuisine) {
    return String(cuisine || '')
        .split(';')
        .map(part => part.trim().replace(/_/g, ' '))
        .filter(Boolean)
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .slice(0, 3)
        .join(', ');
}

function nearbyNote(tags, kind) {
    if (kind === 'hotel') {
        const stars = parseFloat(tags.stars);

        return stars ? `${stars}-star hotel` : 'Hotel';
    }

    return cuisineLabel(tags.cuisine);
}

async function loadNearby(place, kind) {
    const [lng, lat] = place.coordinates;
    const radius = nearbyRadiusMeters(place.population || 0);

    const best = new Map();

    for (const query of nearbyQueries(kind, lat, lng, radius, place.countryCode)) {
        const elements = await runOverpass(query);

        for (const element of elements) {
            const tags = element.tags || {};
            const name = (tags.name || '').trim();

            if (!name || /^\d+$/.test(name)) continue;

            const key = name.toLowerCase();
            const score = nearbyScore(tags, kind);
            const existing = best.get(key);

            const point = element.center || element;
            const coordinates = Number.isFinite(point.lon) && Number.isFinite(point.lat)
                ? [point.lon, point.lat]
                : null;

            if (!existing || score > existing.score) {
                best.set(key, { name, note: nearbyNote(tags, kind), score, coordinates });
            }
        }

        // Enough from the first (best-documented) query: skip the wider one
        if (best.size >= 6) break;
    }

    return [...best.values()]
        .sort((a, b) => b.score - a.score)
        .slice(0, 10)
        .map(({ name, note, coordinates }) => ({ name, note, coordinates }));
}

// ---------- Restaurants and hotels: Google Places (when a key is set) ----------
//
// With VITE_GOOGLE_PLACES_KEY in .env, the Restaurants and Hotels tabs use Google
// Places (ranked by popularity, with ratings). Without a key, or if Google fails,
// they fall back to the free OpenStreetMap data above.
//
// Google's rules: results must NOT be cached or prefetched, so this path is
// deliberately not wrapped in cached() and is never called from prefetchPlaceInfo.

const GOOGLE_PLACES_KEY = import.meta.env.VITE_GOOGLE_PLACES_KEY;
const GOOGLE_NEARBY_URL = 'https://places.googleapis.com/v1/places:searchNearby';

// Ratings are in a pricier Google tier. Set false for cheaper requests without ratings.
const GOOGLE_SHOW_RATINGS = true;

// Safety net: stop calling Google after this many requests in one visit
const GOOGLE_MAX_CALLS = 40;
let googleCalls = 0;

async function loadGoogleNearby(place, kind, radius = nearbyRadiusMeters(place.population || 0)) {
    const [lng, lat] = place.coordinates;

    const fields = ['places.id', 'places.displayName', 'places.googleMapsUri', 'places.primaryTypeDisplayName', 'places.location', 'places.addressComponents'];
    if (GOOGLE_SHOW_RATINGS) fields.push('places.rating', 'places.userRatingCount');

    const response = await fetch(GOOGLE_NEARBY_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': GOOGLE_PLACES_KEY,
            'X-Goog-FieldMask': fields.join(',')
        },
        body: JSON.stringify({
            includedTypes: [kind === 'hotel' ? 'hotel' : 'restaurant'],
            maxResultCount: 20,
            rankPreference: 'POPULARITY',
            languageCode: 'en',
            locationRestriction: {
                circle: {
                    center: { latitude: lat, longitude: lng },
                    radius
                }
            }
        }),
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined
    });

    if (!response.ok) throw new Error(`Google Places error: ${response.status}`);

    const data = await response.json();

    return (data.places || [])
        // Stay in the searched city's country
        .filter(item => {
            const country = item.addressComponents?.find(part => part.types?.includes('country'))?.shortText;

            return sameCountry(country, place.countryCode);
        })
        .map(item => {
            const rating = Number.isFinite(item.rating) ? item.rating : null;
            const count = Number.isFinite(item.userRatingCount) ? item.userRatingCount : null;

            return {
                name: item.displayName?.text || '',
                note: [
                    item.primaryTypeDisplayName?.text,
                    rating ? `${rating.toFixed(1)}★${count ? ` (${count.toLocaleString('en')} reviews)` : ''}` : ''
                ].filter(Boolean).join(' · '),
                rating,
                url: safeUrl(item.googleMapsUri),
                coordinates: item.location ? [item.location.longitude, item.location.latitude] : null
            };
        })
        .filter(item => item.name);
}

// kind: 'restaurant' | 'hotel'
// Returns { items, source } where source is 'google' or 'osm'
export async function getNearbyPlaces(place, kind) {
    if (GOOGLE_PLACES_KEY && googleCalls < GOOGLE_MAX_CALLS) {
        googleCalls++;

        try {
            let items = await loadGoogleNearby(place, kind);

            // Near a border most results can be on the other side: also search closer in
            if (items.length < 8 && googleAllowed()) {
                const close = await loadGoogleNearby(place, kind, 2500).catch(() => []);
                const seen = new Set(items.map(item => item.name));

                items = [...items, ...close.filter(item => !seen.has(item.name))];
            }

            items = items.slice(0, 12);

            if (items.length > 0) return { items, source: 'google' };
        } catch (error) {
            console.warn('Google Places failed, using OpenStreetMap instead:', error);
        }
    }

    const [lng, lat] = place.coordinates;
    const key = `nearby|${kind}|${lat.toFixed(2)}|${lng.toFixed(2)}`;
    const items = await cached(key, () => loadNearby(place, kind), NEARBY_TTL);

    return { items, source: 'osm' };
}

// ---------- Country: top destinations ----------
//
// Famous places to visit (landmarks, temples, castles, waterfalls, ...), NOT
// cities, states or towns.
//   With a Google key : Google's "top tourist attractions in <country>"
//   Without           : Wikidata landmarks ranked by Wikipedia coverage, then the
//                       "Other destinations" list from Wikivoyage's country article

const DESTINATIONS_TTL = 24 * 60 * 60 * 1000;
const VOYAGE_API = 'https://en.wikivoyage.org/w/api.php';

// Wiki markup -> plain text
function stripTemplates(text) {
    let out = String(text);
    let previous;

    // Innermost templates first, so nested ones disappear too
    do {
        previous = out;
        out = out.replace(/\{\{[^{}]*\}\}/g, '');
    } while (out !== previous);

    return out;
}

function cleanWikitext(text = '') {
    let out = String(text);

    out = out.replace(/<!--[\s\S]*?-->/g, '');
    out = out.replace(/<ref[^>]*\/>/gi, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
    out = stripTemplates(out);
    out = out.replace(/\[\[(?:File|Image|Category):[^\]]*\]\]/gi, '');
    out = out.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2');
    out = out.replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1').replace(/\[https?:\/\/\S+\]/g, '');
    out = out.replace(/'{2,}/g, '').replace(/<[^>]+>/g, '');
    out = out.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

    return out.replace(/\s+/g, ' ').trim();
}

// First sentence, capped in length
function brief(text, max = 140) {
    const clean = String(text || '').trim();
    if (!clean) return '';

    const end = clean.search(/[.!?](\s|$)/);
    const sentence = end !== -1 ? clean.slice(0, end + 1) : clean;

    return sentence.length <= max
        ? sentence
        : sentence.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

// The text of a level-2 section ("== Cities ==") of the article
function getSection(wikitext, ...names) {
    const headings = [...wikitext.matchAll(/^==\s*([^=\n][^\n]*?)\s*==[ \t]*$/gm)];
    const wanted = names.map(name => name.toLowerCase());

    for (let i = 0; i < headings.length; i++) {
        if (!wanted.includes(headings[i][1].trim().toLowerCase())) continue;

        const start = headings[i].index + headings[i][0].length;
        const end = i + 1 < headings.length ? headings[i + 1].index : wikitext.length;

        return wikitext.slice(start, end);
    }

    return '';
}

// "* {{marker|type=city|name=Langkawi|...}} — island with beaches" -> { name, note }
//
// On Wikivoyage the destination's name usually sits INSIDE the {{marker}} map-pin
// template, so it has to be read before templates are stripped away.
function parseDestinationList(sectionText) {
    const items = [];
    const seen = new Set();

    for (const line of sectionText.split('\n')) {
        // Top-level bullets only ("**" lines are sub-items)
        if (!/^\s*\*(?!\*)/.test(line)) continue;

        const raw = line
            .replace(/^\s*\*\s*/, '')
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/<ref[^>]*\/>/gi, '')
            .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');

        // 1. name=... inside {{marker|...}} (which also carries the position)
        const markerText = raw.match(/\{\{\s*marker\b[^{}]*\}\}/i)?.[0] || '';
        const markerLat = markerText.match(/\|\s*lat\s*=\s*(-?[\d.]+)/i);
        const markerLng = markerText.match(/\|\s*(?:long|lon|lng)\s*=\s*(-?[\d.]+)/i);
        const marker = raw.match(/\{\{\s*marker\b[^{}]*?\|\s*name\s*=\s*((?:\[\[[^\]]*\]\]|[^|{}])+)/i);

        const body = stripTemplates(raw);

        // 2. the first link (its display text), 3. bold text, 4. text before a dash
        const link = body.match(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/);
        const bold = body.match(/'''([^']+)'''/);

        const rawName = marker
            ? marker[1]
            : link
                ? (link[2] || link[1])
                : bold
                    ? bold[1]
                    : body.split(/\s[—–-]\s|:/)[0];

        const name = cleanWikitext(rawName);

        // Skip empty names, descriptions mistaken for names, and non-destinations
        if (!name || name.length > 60 || /^[—–-]/.test(name) || /^(see|list|map)\b/i.test(name)) continue;

        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        let note = cleanWikitext(body);
        if (note.toLowerCase().startsWith(key)) note = note.slice(name.length);
        // Drop a leading alternative name like "(Pulau Sipadan)", then the dash
        note = note.replace(/^\s*\([^)]*\)/, '').replace(/^[\s—–:-]+/, '');

        items.push({
            name,
            note: brief(note),
            coordinates: markerLat && markerLng ? [Number(markerLng[1]), Number(markerLat[1])] : null
        });
    }

    return items;
}

// Returns null when the page doesn't exist; throws only on network trouble
async function fetchVoyage(title) {
    const params = new URLSearchParams({
        action: 'parse',
        page: title,
        prop: 'wikitext',
        redirects: '1',
        format: 'json',
        formatversion: '2',
        origin: '*'
    });

    const response = await fetch(`${VOYAGE_API}?${params}`);

    if (!response.ok) {
        if (response.status >= 500) throw new Error(`Wikivoyage error: ${response.status}`);
        return null;
    }

    const data = await response.json();
    if (data.error) return null;

    const wikitext = data.parse?.wikitext;
    const text = typeof wikitext === 'string' ? wikitext : wikitext?.['*'];

    return text ? { title: data.parse.title, text } : null;
}

// Exact Wikivoyage article title for a country, via its Wikidata entry
async function voyageTitleFor(countryCode) {
    const rows = await runSparql(`
SELECT ?title WHERE {
  ?country wdt:P297 "${countryCode}" .
  ?page schema:about ?country ;
        schema:isPartOf <https://en.wikivoyage.org/> ;
        schema:name ?title .
} LIMIT 1`);

    return rows[0]?.title?.value || null;
}

function readDestinationLists(page) {
    const cities = parseDestinationList(
        getSection(page.text, 'Cities', 'Cities and towns', 'Main cities', 'Towns')
    );

    const others = parseDestinationList(
        getSection(page.text, 'Other destinations', 'Other places', 'Other attractions', 'Destinations')
    );

    console.info(`Wikivoyage "${page.title}": ${cities.length} cities, ${others.length} other destinations`);

    return { cities, others };
}

async function wikivoyageOtherDestinations(place, countryCode) {
    // "Georgia" is a disambiguation page; the country is "Georgia (country)"
    const candidates = [...new Set([place.name, `${place.name} (country)`])];
    const results = await Promise.allSettled(candidates.map(fetchVoyage));

    let lists = null;

    for (const result of results) {
        const page = result.status === 'fulfilled' ? result.value : null;

        if (!page || /\{\{\s*disambig/i.test(page.text)) continue;

        const found = readDestinationLists(page);

        if (found.cities.length + found.others.length > 0) {
            lists = found;
            break;
        }
    }

    // The name didn't match an article: ask Wikidata for the exact title
    if (!lists) {
        const title = await voyageTitleFor(countryCode);
        const page = title ? await fetchVoyage(title) : null;

        if (page) lists = readDestinationLists(page);
    }

    if (!lists) return [];

    return lists.others.slice(0, 10);
}

// Famous landmarks of the country (UNESCO sites, towers, temples, castles,
// waterfalls, ...), most widely covered on Wikipedia first. Only direct class
// matches: that keeps the query fast, and keeps cities, states and parks out.
const LANDMARK_CLASSES = [
    'Q570116',  // tourist attraction
    'Q12518',   // tower
    'Q11303',   // skyscraper
    'Q44539',   // temple
    'Q160742',  // Buddhist temple
    'Q842402',  // Hindu temple
    'Q32815',   // mosque
    'Q2977',    // cathedral
    'Q16970',   // church building
    'Q23413',   // castle
    'Q16560',   // palace
    'Q57821',   // fortification
    'Q33506',   // museum
    'Q12280',   // bridge
    'Q4989906', // monument
    'Q179700',  // statue
    'Q839954',  // archaeological site
    'Q34038',   // waterfall
    'Q40080',   // beach
    'Q35509',   // cave
    'Q8502',    // mountain
    'Q8072',    // volcano
    'Q167346',  // botanical garden
    'Q43501',   // zoo
    'Q39715'    // lighthouse
];

async function famousLandmarks(countryCode) {
    const rows = await runSparql(`
SELECT ?item ?itemLabel ?sitelinks ?loc WHERE {
  {
    SELECT ?item (MAX(?links) AS ?sitelinks) (SAMPLE(?location) AS ?loc) WHERE {
      ?country wdt:P297 "${countryCode}" .
      { ?item wdt:P1435 wd:Q9259 }
      UNION { ?item wdt:P31 ?class . VALUES ?class { ${LANDMARK_CLASSES.map(id => `wd:${id}`).join(' ')} } }
      ?item wdt:P17 ?country .
      OPTIONAL { ?item wdt:P625 ?location . }
      ?item wikibase:sitelinks ?links .
      FILTER(?links >= 20)
    }
    GROUP BY ?item
    ORDER BY DESC(?sitelinks)
    LIMIT 25
  }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}
ORDER BY DESC(?sitelinks)`, 12000);

    return rows
        .map(row => {
            const point = parsePoint(row.loc?.value);

            return {
                name: row.itemLabel?.value || '',
                note: '',
                coordinates: point ? [point.lng, point.lat] : null
            };
        })
        .filter(item => item.name && !/^Q\d+$/.test(item.name));
}

async function countryCodeFor(place) {
    const { countries, byName } = await loadCountries();

    if (place.countryCode && countries[place.countryCode]) return place.countryCode;

    return byName.get(normalize(place.name)) || null;
}

// Free route: Wikidata landmarks, then Wikivoyage's "Other destinations" (never cities)
async function loadFreeDestinations(place) {
    const code = await countryCodeFor(place);
    if (!code) return [];

    const items = [];
    // A country is never its own destination
    const seen = new Set([place.name.toLowerCase()]);

    const add = list => {
        for (const item of list) {
            const key = item.name.toLowerCase();

            if (!item.name || seen.has(key)) continue;
            seen.add(key);

            items.push(item);

            if (items.length >= 12) break;
        }
    };

    try {
        add(await famousLandmarks(code));
    } catch (error) {
        console.warn('Wikidata landmarks failed:', error);
    }

    if (items.length < 4) {
        try {
            add(await wikivoyageOtherDestinations(place, code));
        } catch (error) {
            console.warn('Wikivoyage destinations failed:', error);
        }
    }

    return items;
}

// Google: "top tourist attractions in <country>". Not cached (Google's rules).
const GOOGLE_TEXT_URL = 'https://places.googleapis.com/v1/places:searchText';

// Things Google tags places with that are towns, states or regions, not sights
const NOT_A_SIGHT = new Set([
    'locality', 'sublocality', 'political', 'country', 'postal_code',
    'administrative_area_level_1', 'administrative_area_level_2', 'colloquial_area'
]);

// Is this point in the given country? (nearest listed city decides)
async function isInCountry(countryCode, lng, lat) {
    if (!countryCode) return true;

    const nearest = await findNearestCity(lng, lat, { maxKm: 80, minPopulation: 20000 });

    return !nearest || sameCountry(nearest.city.countryCode, countryCode);
}

async function loadGoogleDestinations(place) {
    const code = await countryCodeFor(place);

    const data = await postGoogle(
        GOOGLE_TEXT_URL,
        'places.id,places.displayName,places.primaryTypeDisplayName,places.types,places.location',
        {
            textQuery: `top tourist attractions in ${place.name}`,
            includedType: 'tourist_attraction',
            pageSize: 20,
            languageCode: 'en',
            ...(code ? { regionCode: code } : {})
        }
    );

    const items = [];
    const seen = new Set([place.name.toLowerCase()]);

    for (const result of data.places || []) {
        const name = result.displayName?.text || '';
        const key = name.toLowerCase();

        if (!name || seen.has(key)) continue;
        if ((result.types || []).some(type => NOT_A_SIGHT.has(type))) continue;

        // Skip anything that turns out to be across the border
        if (result.location && !(await isInCountry(code, result.location.longitude, result.location.latitude))) continue;

        seen.add(key);
        items.push({
            name,
            note: result.primaryTypeDisplayName?.text || '',
            coordinates: result.location ? [result.location.longitude, result.location.latitude] : null
        });

        if (items.length === 12) break;
    }

    return items;
}

// Returns { items, source: 'google' | 'free' }
export async function getTopDestinations(place) {
    if (googleAllowed()) {
        try {
            const items = await loadGoogleDestinations(place);

            if (items.length >= 3) return { items, source: 'google' };
        } catch (error) {
            console.warn('Google destinations failed, using free sources instead:', error);
        }
    }

    const items = await cached(
        `destinations|${normalize(place.name)}`,
        () => loadFreeDestinations(place),
        DESTINATIONS_TTL
    );

    return { items, source: 'free' };
}

// What the outline needs to find a country's shape: its ISO number (with its name as a fallback)
export async function getCountryGeometryKey(place) {
    const code = await countryCodeFor(place);
    if (!code) return { code: null, numeric: null, area: null, name: place.name };

    const { countries } = await loadCountries();
    const country = countries[code];

    return {
        code,
        numeric: country.numeric ? Number(country.numeric) : null,
        area: country.area || null, // km²
        name: country.name
    };
}

// ---------- Google helpers + city attractions ----------

// One place to count and guard every Google request
function googleAllowed() {
    if (!GOOGLE_PLACES_KEY || googleCalls >= GOOGLE_MAX_CALLS) return false;

    googleCalls++;

    return true;
}

async function postGoogle(url, fieldMask, body) {
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': GOOGLE_PLACES_KEY,
            'X-Goog-FieldMask': fieldMask
        },
        body: JSON.stringify(body),
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined
    });

    if (!response.ok) throw new Error(`Google Places error: ${response.status}`);

    return response.json();
}

// Sights are spread out more than restaurants
function attractionRadiusMeters(population) {
    if (population >= 1000000) return 10000;
    if (population >= 250000) return 12000;

    return 15000;
}

async function loadGoogleAttractions(place) {
    const [lng, lat] = place.coordinates;

    const data = await postGoogle(
        GOOGLE_NEARBY_URL,
        'places.id,places.displayName,places.primaryTypeDisplayName,places.location,places.addressComponents',
        {
            includedTypes: ['tourist_attraction'],
            maxResultCount: 20,
            rankPreference: 'POPULARITY',
            languageCode: 'en',
            locationRestriction: {
                circle: {
                    center: { latitude: lat, longitude: lng },
                    radius: attractionRadiusMeters(place.population || 0)
                }
            }
        }
    );

    const items = [];
    const seen = new Set([normalize(place.name)]);

    for (const result of data.places || []) {
        const name = result.displayName?.text || '';
        const key = name.toLowerCase();

        if (!name || seen.has(key)) continue;

        // Skip places in another country (Singapore is within reach of Johor Bahru)
        const country = result.addressComponents?.find(part => part.types?.includes('country'))?.shortText;
        if (!sameCountry(country, place.countryCode)) continue;

        // Skip sights that belong to a neighbouring city
        if (result.location && await isInOtherCity(place, result.location.longitude, result.location.latitude)) continue;

        seen.add(key);
        items.push({
            name,
            note: result.primaryTypeDisplayName?.text || '',
            coordinates: result.location ? [result.location.longitude, result.location.latitude] : null
        });

        if (items.length === 10) break;
    }

    return items;
}

// Returns { items, source: 'google' | 'wikidata' }
export async function getAttractions(place) {
    if (googleAllowed()) {
        try {
            const items = await loadGoogleAttractions(place);

            if (items.length > 0) return { items, source: 'google' };
        } catch (error) {
            console.warn('Google attractions failed, using Wikidata instead:', error);
        }
    }

    const guide = await getCityGuide(place);

    return { items: guide ? guide.attractions : [], source: 'wikidata' };
}

// Start loading a place's info early (e.g. when the mouse is over a search
// result) so it is already cached by the time the person clicks.
export function prefetchPlaceInfo(place) {
    getWikiInfo(place).catch(() => { });

    if (place.kind === 'country') {
        getCountryStats(place).catch(() => { });
    } else {
        getWeather(place).catch(() => { });
    }

    // Google's rules forbid prefetching its data. The free sources may be warmed up.
    if (!GOOGLE_PLACES_KEY) {
        const free = place.kind === 'country' ? getTopDestinations(place) : getAttractions(place);
        free.catch(() => { });
    }
}