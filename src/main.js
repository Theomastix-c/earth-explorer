import './css/style.css';
import './css/globe.css';
import './css/components.css';
import './css/pin.css';
import './css/panel.css';

import {
  initGlobe,
  changeMapStyle
} from './js/globe.js';

import { searchPlaces, randomCity, citiesInView } from './js/search.js';
import { reverseLookup } from './js/reverse.js';
import { createPinController } from './js/pin.js';
import { createCountryOutline } from './js/outline.js';
import { createPlacePins } from './js/place-pins.js';
import { createInfoPanel } from './js/panel.js';
import { prefetchPlaceInfo } from './js/info.js';
import { LocateControl } from './js/locate.js';
import { RandomControl } from './js/random.js';
import { createExplorer } from './js/explorer.js';
import { createCapitalPin } from './js/capital.js';
import { SavedControl, savedPlaces } from './js/saved.js';
import { placeFromHash } from './js/share.js';
import { IssControl } from './js/iss.js';
import { createSky } from './js/sky.js';

const app = document.querySelector('#app');

app.innerHTML = `
    <main class="app">
        <header class="header">
            <h1><button type="button" id="home-button" title="Back to the start">Earth Explorer</button></h1>

            <div class="map-style-selector">
                <button class="style-btn active" data-style="base">
                    Base
                </button>

                <button class="style-btn" data-style="landscape">
                    Landscape
                </button>

                <button class="style-btn" data-style="hybrid">
                    Satellite
                </button>
            </div>

            <div class="search-container">
                <form id="search-form">
                    <input
                        type="text"
                        id="location-search"
                        placeholder="Search a city or country..."
                        autocomplete="off"
                    />

                    <button type="submit" id="search-button">
                        Search
                    </button>
                </form>

                <div id="search-results"></div>
            </div>
        </header>

        <section class="globe-container">
            <div id="globe"></div>
        </section>
    </main>
`;

const map = initGlobe();
const pin = createPinController(map);

// A searched country is marked by its outline instead of a pin
// The selected country's edges, so the Overview tab can zoom back out to it
let countryBounds = null;

const outline = createCountryOutline(map, {
  onBounds: bounds => {
    countryBounds = bounds;
    frameCountry(bounds);
  }
});

// Show the whole country beside the panel
function frameCountry(bounds) {
  // Clear earlier padding first, otherwise it is added twice and the view drifts
  map.setPadding(NO_PADDING);

  const { west, south, east, north } = bounds;
  const padding = panelPadding(60);

  // fitBounds tips the globe over the pole for very wide or far north/south
  // countries (Russia, Canada), so their camera is worked out separately
  if (east - west > 60 || north > 70 || south < -70) {
    map.flyTo({ ...uprightCamera(bounds, padding), padding, essential: true });
  } else {
    map.fitBounds(
      [[west, south], [east, north]],
      { padding, maxZoom: 6, bearing: 0, pitch: 0, essential: true }
    );
  }
}

// Centre and zoom that show a big country on the globe with north up
function uprightCamera({ west, south, east, north }, padding) {
  const toRad = degrees => (degrees * Math.PI) / 180;

  const lng = (west + east) / 2;
  // Never look from too close to the pole
  const lat = Math.max(-60, Math.min(60, (south + north) / 2));

  // How far the country reaches from the middle of the globe (1 = globe radius)
  let reachX = 0.05;
  let reachY = 0.05;

  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      const phi = toRad(south + ((north - south) * i) / 8);
      const delta = toRad(west + ((east - west) * j) / 8 - lng);
      const centre = toRad(lat);

      const x = Math.cos(phi) * Math.sin(delta);
      const y = Math.cos(centre) * Math.sin(phi) - Math.sin(centre) * Math.cos(phi) * Math.cos(delta);

      reachX = Math.max(reachX, Math.abs(x));
      reachY = Math.max(reachY, Math.abs(y));
    }
  }

  const { clientWidth, clientHeight } = map.getContainer();
  const halfWidth = Math.max(100, clientWidth - padding.left - padding.right) / 2;
  const halfHeight = Math.max(100, clientHeight - padding.top - padding.bottom) / 2;

  // Globe radius in pixels that fits, then the MapLibre zoom that gives it
  const radius = Math.min(halfWidth / reachX, halfHeight / reachY);
  const zoom = Math.log2((radius * 2 * Math.PI * Math.cos(toRad(lat))) / 512);

  return {
    center: [((lng + 540) % 360) - 180, lat],
    zoom: Math.max(1, Math.min(6, zoom)),
    bearing: 0,
    pitch: 0
  };
}

// Search results open the big info panel; closing it also removes the pin
// Pins for the places in the open tab (attractions, restaurants, hotels, destinations).
// The camera keeps them clear of the info panel.
const placePins = createPlacePins(map, {
  getPadding: () => {
    // Clear earlier padding first, otherwise the panel's width is counted twice
    map.setPadding(NO_PADDING);
    // Wider margin on big screens, so the pins and their labels have room
    return panelPadding(window.innerWidth > 720 ? 130 : 40);
  }
});

const panel = createInfoPanel({
  capital: createCapitalPin(map, { onOpen: city => selectPlace(city) }),
  onClose: () => {
    pin.clearPin();
    outline.clear();
    resetPadding();
  },
  onPins: payload => (payload ? placePins.show(payload) : placePins.clear()),
  onPinHighlight: index => placePins.highlight(index)
});

// Handle map style selection
const styleButtons = document.querySelectorAll('.style-btn');

styleButtons.forEach(button => {
  button.addEventListener('click', () => {

    const selectedStyle = button.dataset.style;

    changeMapStyle(map, selectedStyle);

    // Update active button
    styleButtons.forEach(btn => {
      btn.classList.remove('active');
    });

    button.classList.add('active');
  });
});


// Handle search functionality
const searchForm = document.querySelector('#search-form');
const searchInput = document.querySelector('#location-search');
const searchResults = document.querySelector('#search-results');

let debounceTimer;
let activeController;
let reverseController;

// The info panel covers the left side (or the bottom on phones). Padding moves
// the globe's centre into the visible area so the place isn't hidden behind it.
const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 };
let paddingApplied = false;

function panelPadding(margin = 0) {
  paddingApplied = true;

  if (window.innerWidth > 720) {
    // Same sizing as --panel-width in panel.css, plus its left offset
    const panelWidth = Math.min(Math.max(window.innerWidth * 0.3, 380), 480) + 24;

    return { top: margin, bottom: margin, right: margin, left: margin + panelWidth };
  }

  // Phones: the panel is a bottom sheet
  return {
    top: margin + 90,
    bottom: margin + Math.round(window.innerHeight * 0.4),
    left: margin,
    right: margin
  };
}

// Put the globe back in the middle once the panel is closed
function resetPadding() {
  if (!paddingApplied) return;

  paddingApplied = false;
  map.easeTo({ padding: NO_PADDING, duration: 400 });
}

// Countries: fit the whole country on screen when its bounds are sensible,
// otherwise (e.g. France with overseas territories, USA, Russia) zoom to its centre.
function flyToPlace(place, cityZoom = 8) {
  const [longitude, latitude] = place.coordinates;

  if (place.kind === 'country') {
    const [west, south, east, north] = place.bbox || [];
    const hasBounds = [west, south, east, north].every(Number.isFinite);

    if (hasBounds && east - west < 60 && north - south < 40) {
      map.fitBounds(
        [[west, south], [east, north]],
        { padding: panelPadding(60), maxZoom: 6, essential: true }
      );
    } else {
      map.flyTo({
        center: [longitude, latitude],
        zoom: 3,
        padding: panelPadding(),
        speed: 1.2,
        essential: true
      });
    }

    return;
  }

  map.flyTo({
    center: [longitude, latitude],
    zoom: cityZoom,
    padding: panelPadding(),
    speed: 1.2,
    essential: true
  });
}

// Used by search results and the random-city button: fly there, drop the pin,
// open the info panel
function selectPlace(place, { cityZoom } = {}) {
  const [longitude, latitude] = place.coordinates;

  // A new selection cancels any lookup still running from a map click
  reverseController?.abort();
  countryBounds = null;

  // Countries move the camera once their shape has loaded (see onBounds)
  if (place.kind !== 'country') flyToPlace(place, cityZoom);

  if (place.kind === 'country') {
    // A country is marked by its outline, or by a tiny pin if it is very small
    pin.clearPin();

    outline.show(place).then(result => {
      // Small countries look after their own pin (see outline.js). Only a country
      // with no shape at all (rare) gets a very small amber pin here.
      if (result !== 'missing') return;

      flyToPlace(place);

      pin.setPin({
        lngLat: [longitude, latitude],
        title: place.name,
        subtitle: place.description,
        kind: 'country',
        size: 'tiny',
        showCard: false
      });
    });
  } else {
    // Blue pin for cities (the big panel replaces the small card)
    outline.clear();

    pin.setPin({
      lngLat: [longitude, latitude],
      title: place.name,
      subtitle: place.description,
      kind: place.kind,
      showCard: false
    });

    markCapital(place);
  }

  panel.show(place);

  searchInput.value = place.name;
  searchResults.replaceChildren();
}

// A capital city gets a star pin
let selected = null;

async function markCapital(place) {
  selected = place;

  const [lng, lat] = place.coordinates;
  const nearby = await citiesInView(lng - 0.05, lat - 0.05, lng + 0.05, lat + 0.05);

  if (selected !== place || !nearby.some(item => item.capital && item.place.name === place.name)) return;

  pin.setPin({ lngLat: [lng, lat], title: place.name, showCard: false, size: 'capital' });
}

function displayResults(places) {
  searchResults.replaceChildren();

  if (places.length === 0) {
    searchResults.textContent = 'No cities or countries found.';
    return;
  }

  places.forEach(place => {
    const button = document.createElement('button');

    button.type = 'button';
    button.className = 'search-result';

    const row = document.createElement('div');
    row.className = 'search-result-row';

    const title = document.createElement('strong');
    title.textContent = place.name;

    const badge = document.createElement('span');
    badge.className = `search-badge search-badge--${place.kind}`;
    badge.textContent = place.kind === 'country' ? 'Country' : 'City';

    row.append(title, badge);
    button.append(row);

    // Warm up the info panel's data before the click
    button.addEventListener('pointerenter', () => prefetchPlaceInfo(place));
    button.addEventListener('focus', () => prefetchPlaceInfo(place));

    if (place.description) {
      const description = document.createElement('small');
      description.textContent = place.description;
      button.append(description);
    }

    button.addEventListener('click', () => selectPlace(place));

    searchResults.appendChild(button);
  });
}

async function performSearch() {
  const query = searchInput.value.trim();

  if (query.length < 2) {
    searchResults.replaceChildren();
    return;
  }

  // Cancel the previous request if it is still running
  if (activeController) {
    activeController.abort();
  }

  activeController = new AbortController();

  searchResults.textContent = 'Searching...';

  try {
    const places = await searchPlaces(
      query,
      activeController.signal
    );

    // Don't display results for an outdated query
    if (searchInput.value.trim() !== query) return;

    displayResults(places);

  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Location search error:', error);
    searchResults.textContent = 'Search failed. Please try again.';
  }
}

// Autocomplete while typing
searchInput.addEventListener('input', () => {
  clearTimeout(debounceTimer);

  if (activeController) {
    activeController.abort();
  }

  if (searchInput.value.trim().length < 2) {
    searchResults.replaceChildren();
    return;
  }

  debounceTimer = setTimeout(performSearch, 350);
});

// Search immediately when Enter or Search button is pressed
searchForm.addEventListener('submit', event => {
  event.preventDefault();

  clearTimeout(debounceTimer);
  performSearch();
});


// ---- Pinning a spot: the pin stays exactly where you click ----
// The zoom level decides how detailed the name on the small card is:
//
//  below COUNTRY_ZOOM            -> country
//  COUNTRY_ZOOM to CITY_ZOOM     -> region (state / province)
//  CITY_ZOOM to DISTRICT_ZOOM    -> city / town
//  DISTRICT_ZOOM and above       -> district / neighbourhood (falls back to city)
//
// Set two zooms equal to skip the level between them.

const COUNTRY_ZOOM = 4;
const CITY_ZOOM = 6;
const DISTRICT_ZOOM = 10;

function detailLevel(zoom) {
  if (zoom < COUNTRY_ZOOM) return 'country';
  if (zoom < CITY_ZOOM) return 'region';
  if (zoom < DISTRICT_ZOOM) return 'city';
  return 'district';
}

async function pinLocation(lng, lat, zoom = map.getZoom()) {
  // A pinpoint replaces any open search-result panel
  selected = null;
  panel.hide();
  outline.clear();
  resetPadding();

  reverseController?.abort();
  reverseController = new AbortController();
  const { signal } = reverseController;

  pin.setPin({
    lngLat: [lng, lat],
    title: 'Locating…',
    loading: true
  });

  try {
    const place = await reverseLookup(lng, lat, signal, {
      level: detailLevel(zoom)
    });

    if (signal.aborted) return;

    // Zoomed out to countries: open the full country panel instead of the small card
    if (place?.kind === 'country') {
      // The search result carries the country code and centre the panel uses
      const results = await searchPlaces(place.name, signal).catch(() => []);
      if (signal.aborted) return;

      const match = results.find(item => item.kind === 'country' && item.name === place.name);

      selectPlace(match || { ...place, description: '', coordinates: [lng, lat] });
      return;
    }

    pin.setPin({
      lngLat: [lng, lat],
      title: place ? place.name : 'No named place here',
      subtitle: place ? place.description : 'Open water or a remote area',
      kind: place?.kind || 'city'
    });

  } catch (error) {
    if (error.name === 'AbortError') return;

    console.error('Reverse lookup error:', error);

    pin.setPin({
      lngLat: [lng, lat],
      title: 'Couldn’t look up this spot',
      subtitle: 'Please try again.'
    });
  }
}

// Click anywhere on the globe to pin it and find the city/town there.
// MapLibre doesn't fire "click" after a drag, so rotating the globe is safe.
// Drag the balloon onto the map for the full country or city panel
const explorer = createExplorer(map, {
  onPick: place => selectPlace(place, { cityZoom: Math.max(8, map.getZoom()) })
});

map.on('click', event => {
  if (explorer.handleClick(event.point)) return;

  const { lng, lat } = event.lngLat.wrap();

  searchResults.replaceChildren();
  pinLocation(lng, lat);
});


// "My location" button
function locateMe() {
  return new Promise(resolve => {
    if (!navigator.geolocation) {
      pin.showMessage({
        title: 'Location not supported',
        subtitle: 'This browser can’t share your location.'
      });
      resolve();
      return;
    }

    navigator.geolocation.getCurrentPosition(
      position => {
        const { longitude, latitude } = position.coords;

        map.flyTo({
          center: [longitude, latitude],
          zoom: 10,
          padding: NO_PADDING,
          speed: 1.2,
          essential: true
        });

        searchResults.replaceChildren();
        pinLocation(longitude, latitude, 10);
        resolve();
      },
      error => {
        const messages = {
          1: ['Location access denied', 'Allow location access for this site in your browser settings.'],
          2: ['Location unavailable', 'Your device couldn’t work out where you are.'],
          3: ['Location timed out', 'Please try again.']
        };

        const [title, subtitle] = messages[error.code] || messages[2];

        pin.showMessage({ title, subtitle });
        resolve();
      },
      { timeout: 10000, maximumAge: 60000 }
    );
  });
}

map.addControl(new LocateControl(locateMe), 'top-right');

// Random city button (under the locate button)
map.addControl(
  new RandomControl(async () => selectPlace(await randomCity())),
  'top-right'
);

// Saved places open in the same list as search results
map.addControl(
  new SavedControl(() => {
    const places = savedPlaces();

    clearTimeout(debounceTimer);
    activeController?.abort();

    if (places.length) displayResults(places);
    else searchResults.textContent = 'No saved places yet. Open a place and tap ☆.';
  }),
  'top-right'
);

// Open the place in a shared link, on first load or when the link changes
async function openSharedPlace() {
  const place = await placeFromHash(window.location.hash);

  if (place) selectPlace(place);
}

map.once('load', openSharedPlace);
window.addEventListener('hashchange', openSharedPlace);

map.addControl(explorer, 'top-right');

// Live Space Station button
map.addControl(new IssControl(), 'top-left');

// Sun and Moon behind the globe
createSky(map);

// Smallest zoom: the globe's radius stays at least about a quarter of the screen
function limitZoomOut() {
  const { clientWidth, clientHeight } = map.getContainer();
  const seen = 0.242 * Math.min(clientWidth, clientHeight); // radius on screen
  const camera = 1.5 * clientHeight;
  const radius = (seen * seen + seen * Math.hypot(seen, camera)) / camera;

  // MapLibre keeps this limit the same size at every latitude
  map.setMinZoom(Math.log2((radius * 2 * Math.PI) / 512));
}

limitZoomOut();
map.on('resize', limitZoomOut);

// The title takes everything back to how the site first opens
document.querySelector('#home-button').addEventListener('click', () => {
  clearTimeout(debounceTimer);
  activeController?.abort();
  reverseController?.abort();

  explorer.cancel();
  selected = null;
  panel.hide();
  pin.clearPin();
  outline.clear();
  searchInput.value = '';
  searchResults.replaceChildren();

  // Back to the Base style
  const baseButton = document.querySelector('[data-style="base"]');
  if (!baseButton.classList.contains('active')) baseButton.click();

  // Drop a shared link from the address, so a refresh doesn't reopen it
  history.replaceState(null, '', window.location.pathname + window.location.search);

  paddingApplied = false;
  map.flyTo({
    center: [0, 20],
    zoom: 1.5,
    bearing: 0,
    pitch: 0,
    padding: NO_PADDING,
    essential: true
  });
});

// Esc clears the pin
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    explorer.cancel();
    selected = null;
    reverseController?.abort();
    panel.hide();
    pin.clearPin();
    outline.clear();
    resetPadding();
  }
});

// Close the search / saved list on any click, drag or scroll outside the search bar
function closeOnOutside(event) {
  if (event.target.closest?.('.search-container')) return;

  clearTimeout(debounceTimer);
  activeController?.abort(); // stops late results from reopening the list
  searchResults.replaceChildren();
  searchInput.blur();
}

// `true` = runs before the map can swallow the event
document.addEventListener('pointerdown', closeOnOutside, true);
document.addEventListener('wheel', closeOnOutside, { capture: true, passive: true });

// Going back to Overview zooms out to the whole country again
document.addEventListener('click', event => {
  if (!event.target.closest?.('.info-panel[data-kind="country"] .info-tab[data-tab="overview"]')) return;

  if (countryBounds) frameCountry(countryBounds);
});