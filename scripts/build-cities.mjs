// Builds src/data/cities.json from GeoNames data.
//
// Usage (from your project root):
//   node scripts/build-cities.mjs            -> cities with 15,000+ people
//   node scripts/build-cities.mjs 100000     -> cities with 100,000+ people
//
// Regardless of the cutoff, it ALSO always keeps:
//   - every national capital (Vatican City, Valletta, San Marino, ...)
//   - the largest city of every country (so small countries always have one)
//
// Needs these files in scripts/data/:
//   cities15000.txt          (unzipped from cities15000.zip)
//   admin1CodesASCII.txt     (state / province names, optional but recommended)
//   countryInfo.txt          (country statistics; builds src/data/countries.json)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const MIN_POPULATION = Number(process.argv[2]) || 15000;

const CITIES_FILE = 'scripts/data/cities15000.txt';
const ADMIN_FILE = 'scripts/data/admin1CodesASCII.txt';
const OUTPUT_FILE = 'src/data/cities.json';
const COUNTRY_FILE = 'scripts/data/countryInfo.txt';
const COUNTRY_OUTPUT_FILE = 'src/data/countries.json';

// Safety net in case a tiny capital is missing from the GeoNames file.
// Format: [name, asciiName, lat, lon, countryCode, admin, population]
const MANUAL_EXTRAS = [
    ['Vatican City', 'Vatican City', 41.9029, 12.4534, 'VA', '', 826]
];

if (!existsSync(CITIES_FILE)) {
    console.error(`Missing ${CITIES_FILE}. Download and unzip cities15000.zip first.`);
    process.exit(1);
}

// "US.IL" -> "Illinois"
const adminNames = new Map();

if (existsSync(ADMIN_FILE)) {
    for (const line of readFileSync(ADMIN_FILE, 'utf8').split('\n')) {
        const [code, name] = line.split('\t');
        if (code && name) adminNames.set(code, name);
    }
} else {
    console.warn(`No ${ADMIN_FILE} found. Results will show country only.`);
}

// Pass 1: read every populated place
const candidates = [];

for (const line of readFileSync(CITIES_FILE, 'utf8').split('\n')) {
    if (!line.trim()) continue;

    const cols = line.split('\t');

    const lat = Number(cols[4]);
    const lon = Number(cols[5]);
    const countryCode = cols[8];
    const population = Number(cols[14]);

    // P = populated place
    if (cols[6] !== 'P') continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    candidates.push({
        name: cols[1],
        asciiName: cols[2],
        lat,
        lon,
        featureCode: cols[7],
        countryCode,
        admin: adminNames.get(`${countryCode}.${cols[10]}`) || '',
        population: Number.isFinite(population) ? population : 0
    });
}

// Largest city of each country
const largestByCountry = new Map();

for (const city of candidates) {
    const current = largestByCountry.get(city.countryCode);
    if (!current || city.population > current.population) {
        largestByCountry.set(city.countryCode, city);
    }
}

// Pass 2: keep big cities, capitals, and each country's largest city
const rows = [];
const seen = new Set();
let extrasKept = 0;

function addRow(city) {
    const key = `${city.name}|${city.countryCode}`;
    if (seen.has(key)) return;
    seen.add(key);

    rows.push([
        city.name,
        city.asciiName,
        Number(city.lat.toFixed(4)),
        Number(city.lon.toFixed(4)),
        city.countryCode,
        city.admin,
        city.population
    ]);
}

for (const city of candidates) {
    const isBig = city.population >= MIN_POPULATION;
    const isCapital = city.featureCode === 'PPLC';
    const isCountryLargest = largestByCountry.get(city.countryCode) === city;

    if (isBig || isCapital || isCountryLargest) {
        if (!isBig) extrasKept++;
        addRow(city);
    }
}

for (const [name, asciiName, lat, lon, countryCode, admin, population] of MANUAL_EXTRAS) {
    if (!seen.has(`${name}|${countryCode}`)) {
        extrasKept++;
        addRow({ name, asciiName, lat, lon, countryCode, admin, population });
    }
}

// Biggest cities first
rows.sort((a, b) => b[6] - a[6]);

mkdirSync('src/data', { recursive: true });
writeFileSync(OUTPUT_FILE, JSON.stringify(rows));

console.log(
    `Wrote ${rows.length} cities to ${OUTPUT_FILE} ` +
    `(${extrasKept} capitals / country-largest kept below the ${MIN_POPULATION} cutoff)`
);

// ---------- Countries ----------

if (!existsSync(COUNTRY_FILE)) {
    console.warn(
        `No ${COUNTRY_FILE} found, so country statistics were NOT built. ` +
        'Download countryInfo.txt from the same GeoNames page and run this again.'
    );
} else {
    // Columns: ISO, ISO3, ISO-Numeric, fips, Country, Capital, Area, Population,
    //          Continent, tld, CurrencyCode, CurrencyName, Phone, ..., Languages, ...
    const countries = {};

    for (const line of readFileSync(COUNTRY_FILE, 'utf8').split('\n')) {
        if (!line.trim() || line.startsWith('#')) continue;

        const cols = line.split('\t');
        const code = cols[0];

        if (!code || code.length !== 2) continue;

        countries[code] = {
            name: cols[4],
            numeric: Number(cols[2]) || null,
            capital: cols[5],
            area: Number(cols[6]) || 0,
            population: Number(cols[7]) || 0,
            continent: cols[8],
            tld: cols[9],
            currencyCode: cols[10],
            currencyName: cols[11],
            phone: cols[12],
            languages: cols[15]
        };
    }

    writeFileSync(COUNTRY_OUTPUT_FILE, JSON.stringify(countries));

    console.log(`Wrote ${Object.keys(countries).length} countries to ${COUNTRY_OUTPUT_FILE}`);
}