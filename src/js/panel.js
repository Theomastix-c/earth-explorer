import {
    getWikiInfo,
    getWeather,
    getCountryStats,
    getAttractions,
    getNearbyPlaces,
    getTopDestinations
} from './info.js';
import { webSearchUrl } from './websearch.js';
import { isSaved, toggleSaved, BOOKMARK_ICON } from './saved.js';
import { sharePlace } from './share.js';

// The tab bar under the title: Overview first, then these. Each bubble opens a web
// search for "<name> <place><suffix>". Data loads when a tab is first opened.
// Attractions and destinations: Google results get Google's credit, free results
// keep the tab's own credit (an array means "use the tab's defaults")
function googleOrFree(result, label) {
    if (result.source !== 'google') return result.items;

    return {
        items: result.items,
        note: `Most popular ${label.toLowerCase()}, ranked by Google Maps.`,
        credit: { text: `${label} powered by Google Maps`, license: '', url: 'https://www.google.com/maps' }
    };
}

// Restaurants and hotels come from Google when a key is set, else OpenStreetMap
function nearbyResult(label, result) {
    if (result.source === 'google') {
        return {
            items: result.items,
            note: 'Most popular places nearby, ranked by Google Maps.',
            credit: { text: `${label} powered by Google Maps`, license: '', url: 'https://www.google.com/maps' }
        };
    }

    return {
        items: result.items,
        note: label === 'Restaurants'
            ? 'Well-documented places nearby. Ratings aren’t available.'
            : 'Highest-star and best-documented hotels nearby.',
        credit: { text: `${label} from OpenStreetMap`, license: '© contributors', url: 'https://www.openstreetmap.org/copyright' }
    };
}

const CITY_TABS = [
    {
        id: 'attractions',
        label: 'Attractions',
        suffix: '',
        empty: 'No attractions found for this city.',
        credit: { text: 'Attractions from Wikidata', license: 'CC0', url: 'https://www.wikidata.org/' },
        load: place => getAttractions(place).then(result => googleOrFree(result, 'Attractions'))
    },
    {
        id: 'restaurants',
        label: 'Restaurants',
        suffix: ' restaurant',
        empty: 'No restaurants found nearby.',
        note: 'Well-documented places nearby. Ratings aren’t available.',
        credit: { text: 'Restaurants from OpenStreetMap', license: '© contributors', url: 'https://www.openstreetmap.org/copyright' },
        load: place => getNearbyPlaces(place, 'restaurant').then(result => nearbyResult('Restaurants', result))
    },
    {
        id: 'hotels',
        label: 'Hotels',
        suffix: ' hotel',
        empty: 'No hotels found nearby.',
        note: 'Highest-star and best-documented hotels nearby.',
        credit: { text: 'Hotels from OpenStreetMap', license: '© contributors', url: 'https://www.openstreetmap.org/copyright' },
        load: place => getNearbyPlaces(place, 'hotel').then(result => nearbyResult('Hotels', result))
    }
];

const COUNTRY_TABS = [
    {
        id: 'destinations',
        label: 'Destinations',
        suffix: '',
        empty: 'No destinations found for this country.',
        credit: { text: 'Destinations from Wikidata and Wikivoyage', license: 'CC0 / CC BY-SA', url: 'https://www.wikidata.org/' },
        load: place => getTopDestinations(place).then(result => googleOrFree(result, 'Destinations'))
    }
];

const OVERVIEW_TAB = { id: 'overview', label: 'Overview' };

// "London" alone is ambiguous (UK or Ontario?), so searches also carry the region
// and country that appear under the city's name: "London Ontario Canada".
function searchContext(place) {
    const parts = [
        place.name,
        ...String(place.description || '').split(',').map(part => part.trim())
    ].filter(Boolean);

    // Skip repeats, e.g. a city whose region has the same name
    const seen = new Set();

    return parts
        .filter(part => {
            const key = part.toLowerCase();

            if (seen.has(key)) return false;
            seen.add(key);

            return true;
        })
        .join(' ');
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const grouped = new Intl.NumberFormat('en');

function localTime(timezone) {
    try {
        return new Intl.DateTimeFormat('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
            timeZone: timezone,
            timeZoneName: 'short'
        }).format(new Date());
    } catch {
        return '';
    }
}

// The larger information panel shown after picking a search result.
// onPins({ category, items }) shows the open tab's places on the map (null clears them);
// onPinHighlight(index) lights up one place's pin while its bubble is hovered.
export function createInfoPanel({ onClose, onPins, onPinHighlight, capital } = {}) {
    const panel = document.createElement('aside');
    panel.className = 'info-panel';
    panel.hidden = true;

    // Static markup only: every piece of data is added later with textContent
    panel.innerHTML = `
        <button class="info-close" type="button" aria-label="Close">×</button>

        <div class="info-photo"></div>

        <div class="info-head">
            <span class="info-badge"></span>

            <div class="info-heading">
                <h2 class="info-title"></h2>
                <img class="info-flag" alt="" hidden>
            </div>

            <p class="info-subtitle"></p>
        </div>

        <div class="info-tabs" role="tablist"></div>

        <div class="info-content">
            <div class="info-view" data-view="overview">
                <section class="info-weather" hidden>
                    <span class="info-weather-icon"></span>
                    <span class="info-weather-temp"></span>
                    <div class="info-weather-text">
                        <span class="info-weather-label"></span>
                        <span class="info-weather-stats"></span>
                    </div>
                </section>

                <section class="info-facts" hidden>
                    <h3 class="info-facts-title"></h3>
                    <dl class="info-facts-grid"></dl>
                </section>

                <div class="info-skeleton" hidden>
                    <span></span><span></span><span></span>
                </div>

                <p class="info-description" hidden></p>

                <div class="info-description-actions">
                    <button class="info-more" type="button" hidden>Show more</button>

                    <a class="info-link" target="_blank" rel="noopener noreferrer" hidden>
                        Read more on Wikipedia
                    </a>
                </div>

                <p class="info-credits" hidden>
                    <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">
                        Weather data by Open-Meteo.com
                    </a>
                </p>
            </div>

            <div class="info-view" data-view="explore" hidden>
                <div class="info-explore-body">
                    <p class="info-explore-status" hidden></p>
                    <div class="info-chips"></div>
                    <p class="info-explore-note" hidden></p>
                </div>

                <p class="info-explore-credit" hidden>
                    <a target="_blank" rel="noopener noreferrer"></a>
                    <span></span>
                </p>
            </div>
        </div>
    `;

    document.body.appendChild(panel);

    const $ = selector => panel.querySelector(selector);

    const photo = $('.info-photo');
    const badge = $('.info-badge');
    const title = $('.info-title');
    const flag = $('.info-flag');
    const subtitle = $('.info-subtitle');
    const weather = $('.info-weather');
    const facts = $('.info-facts');
    const factsTitle = $('.info-facts-title');
    const factsGrid = $('.info-facts-grid');
    const skeleton = $('.info-skeleton');
    const description = $('.info-description');
    const link = $('.info-link');
    const credits = $('.info-credits');
    const moreButton = $('.info-more');

    const content = $('.info-content');
    const overviewView = $('[data-view="overview"]');
    const exploreView = $('[data-view="explore"]');
    const tabBar = $('.info-tabs');
    const exploreStatus = $('.info-explore-status');
    const exploreChips = $('[data-view="explore"] .info-chips');
    const exploreNote = $('.info-explore-note');
    const exploreCredit = $('.info-explore-credit');

    let tabs = [];
    let activeTab = null;
    let tabState = new Map();
    let currentPlace = null;

    let requestId = 0;

    // Star button beside the close button
    const star = document.createElement('button');
    star.type = 'button';
    star.className = 'info-save';
    star.innerHTML = BOOKMARK_ICON;
    panel.appendChild(star);

    function markStar(on) {
        const label = on ? 'Remove from saved places' : 'Save this place';

        star.title = label;
        star.setAttribute('aria-label', label);
        star.classList.toggle('is-saved', on);
    }

    star.addEventListener('click', () => {
        markStar(toggleSaved(currentPlace));

        // Restart the pop animation on every click
        star.classList.remove('is-popping');
        void star.offsetWidth;
        star.classList.add('is-popping');
    });

    // Share button, with a short confirmation message
    const share = document.createElement('button');
    share.type = 'button';
    share.className = 'info-save info-share';
    share.title = 'Share this place';
    share.setAttribute('aria-label', 'Share this place');
    share.innerHTML = `
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"></path>
        </svg>`;

    const toast = document.createElement('p');
    toast.className = 'info-toast';
    toast.setAttribute('role', 'status');
    panel.append(share, toast);

    let toastTimer;

    share.addEventListener('click', async () => {
        const message = await sharePlace(currentPlace);

        clearTimeout(toastTimer);
        toast.textContent = message;
        toastTimer = setTimeout(() => { toast.textContent = ''; }, 2000);
    });

    function hide() {
        requestId++;
        capital?.clear();
        panel.hidden = true;
        onPins?.(null);
    }

    // Flag image is a bonus: hide it if it can't load
    flag.addEventListener('error', () => {
        flag.hidden = true;
    });

    $('.info-close').addEventListener('click', () => {
        hide();
        onClose?.();
    });

    function setPhoto(url, alt) {
        photo.replaceChildren();
        photo.classList.toggle('has-image', Boolean(url));

        if (!url) return;

        const image = document.createElement('img');
        image.src = url;
        image.alt = alt;
        image.loading = 'lazy';

        // If the image fails to load, fall back to the plain gradient
        image.addEventListener('error', () => {
            photo.replaceChildren();
            photo.classList.remove('has-image');
        });

        photo.appendChild(image);
    }

    // Long descriptions show 4 lines, with a toggle for the rest
    function setDescription(text) {
        description.textContent = text;
        description.hidden = false;

        const isLong = text.length > 240;

        description.classList.toggle('is-clamped', isLong);
        moreButton.hidden = !isLong;
        moreButton.textContent = 'Show more';
    }

    moreButton.addEventListener('click', () => {
        const clamped = description.classList.toggle('is-clamped');

        moreButton.textContent = clamped ? 'Show more' : 'Show less';
    });

    // rows: [[label, value], ...]; empty values are skipped
    function setFacts(heading, rows) {
        const visible = rows.filter(([, value]) => value);

        factsGrid.replaceChildren();
        factsTitle.textContent = heading;
        facts.hidden = visible.length === 0;

        for (const [label, value] of visible) {
            const item = document.createElement('div');
            item.className = 'info-fact';

            // Long values (languages, currencies) get the full row
            if (String(value).length > 22) item.classList.add('is-wide');

            const term = document.createElement('dt');
            term.textContent = label;

            const detail = document.createElement('dd');
            detail.textContent = value;

            item.append(term, detail);
            factsGrid.appendChild(item);
        }
    }

    // Highlights the active tab button
    function markActiveTab() {
        for (const button of tabBar.children) {
            const isActive = button.dataset.tab === activeTab;

            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-selected', String(isActive));
        }
    }

    // Draws an explore tab: loading text, a message, or the bubbles
    function renderExplore() {
        const tab = tabs.find(item => item.id === activeTab);
        if (!tab || tab.id === OVERVIEW_TAB.id) return;

        const state = tabState.get(tab.id);

        exploreChips.replaceChildren();
        exploreNote.hidden = true;
        exploreStatus.hidden = false;
        exploreStatus.classList.remove('is-loading');

        // The places to pin on the map (stays null while loading, empty or failed)
        let pinItems = null;

        if (!state || state.status === 'loading') {
            exploreStatus.textContent = 'Loading…';
            exploreStatus.classList.add('is-loading');
        } else if (state.status === 'error') {
            exploreStatus.textContent = 'Couldn’t load this right now. Click the tab again to retry.';
        } else if (state.items.length === 0) {
            exploreStatus.textContent = tab.empty;
        } else {
            exploreStatus.hidden = true;

            // Each item is a bubble that opens a web search for it, using the
            // search engine that matches the visitor's browser (see websearch.js)
            pinItems = [];

            for (const [index, item] of state.items.entries()) {
                const chip = document.createElement('a');
                chip.className = 'info-chip';
                chip.textContent = item.name;

                const href = webSearchUrl(`${item.name} ${searchContext(currentPlace)}${tab.suffix}`);
                chip.href = href;

                pinItems.push({ ...item, href });

                // Hovering a bubble lights up its pin on the map
                chip.addEventListener('pointerenter', () => onPinHighlight?.(index));
                chip.addEventListener('pointerleave', () => onPinHighlight?.(null));
                chip.addEventListener('focus', () => onPinHighlight?.(index));
                chip.addEventListener('blur', () => onPinHighlight?.(null));

                if (item.rating) {
                    const rating = document.createElement('span');
                    rating.className = 'info-chip-rating';
                    rating.textContent = `★ ${item.rating.toFixed(1)}`;
                    chip.appendChild(rating);
                }

                chip.target = '_blank';
                chip.rel = 'noopener noreferrer';

                if (item.note) chip.title = item.note;

                exploreChips.appendChild(chip);
            }

            const note = state.note || tab.note;

            if (note) {
                exploreNote.textContent = note;
                exploreNote.hidden = false;
            }
        }

        const credit = (state && state.credit) || tab.credit;

        exploreCredit.querySelector('a').textContent = credit.text;
        exploreCredit.querySelector('a').href = credit.url;
        exploreCredit.querySelector('span').textContent = credit.license ? `(${credit.license})` : '';
        exploreCredit.hidden = false;

        onPins?.(pinItems ? { category: tab.id, items: pinItems } : null);
    }

    function selectTab(tab) {
        activeTab = tab.id;
        markActiveTab();

        const isOverview = tab.id === OVERVIEW_TAB.id;

        overviewView.hidden = !isOverview;
        exploreView.hidden = isOverview;
        content.scrollTop = 0;

        // Overview has no places: take down the previous tab's pins
        if (isOverview) onPins?.(null);

        if (!isOverview) {
            loadTab(tab);
            renderExplore();
        }
    }

    // A country with nothing to list: drop that tab instead of showing an empty one
    function removeTab(tab) {
        const button = [...tabBar.children].find(item => item.dataset.tab === tab.id);
        if (button) button.hidden = true;

        // Only Overview left: no need for a tab bar
        tabBar.hidden = [...tabBar.children].filter(item => !item.hidden).length <= 1;

        if (activeTab === tab.id) selectTab(OVERVIEW_TAB);
    }

    // Loads a tab's data the first time it is opened (or again after an error)
    function loadTab(tab) {
        const existing = tabState.get(tab.id);
        if (existing && existing.status !== 'error') return;

        const id = requestId;
        const place = currentPlace;

        tabState.set(tab.id, { status: 'loading', items: [] });

        tab.load(place)
            .then(result => {
                if (id !== requestId) return;

                const items = Array.isArray(result) ? result : result.items;

                tabState.set(tab.id, {
                    status: 'done',
                    items,
                    note: Array.isArray(result) ? '' : result.note,
                    credit: Array.isArray(result) ? null : result.credit
                });

                if (place.kind === 'country' && items.length === 0) {
                    removeTab(tab);
                    return;
                }

                if (activeTab === tab.id) renderExplore();
            })
            .catch(error => {
                if (id !== requestId) return;

                console.error(`Loading "${tab.label}" failed:`, error);

                tabState.set(tab.id, { status: 'error', items: [] });

                if (place.kind === 'country') {
                    removeTab(tab);
                    return;
                }

                if (activeTab === tab.id) renderExplore();
            });
    }

    // Cities: Overview / Attractions / Restaurants / Hotels. Countries: Overview / Destinations.
    function startExplore(place) {
        currentPlace = place;
        tabs = [OVERVIEW_TAB, ...(place.kind === 'country' ? COUNTRY_TABS : CITY_TABS)];
        tabState = new Map();

        tabBar.hidden = false;
        tabBar.replaceChildren();

        for (const tab of tabs) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'info-tab';
            button.dataset.tab = tab.id;
            button.setAttribute('role', 'tab');
            button.textContent = tab.label;
            button.addEventListener('click', () => selectTab(tab));

            tabBar.appendChild(button);
        }

        selectTab(OVERVIEW_TAB);
    }

    function show(place) {
        const id = ++requestId;
        const isCountry = place.kind === 'country';

        panel.dataset.kind = place.kind;

        badge.textContent = isCountry ? 'Country' : 'City';
        title.textContent = place.name;
        subtitle.textContent = place.description || '';
        subtitle.hidden = !place.description;

        flag.hidden = true;
        setPhoto(null, '');
        photo.classList.remove('is-tall-flag');

        description.hidden = true;
        description.classList.remove('is-clamped');
        moreButton.hidden = true;
        link.hidden = true;
        credits.hidden = true;
        skeleton.hidden = false;

        startExplore(place);

        capital?.clear();
        if (isCountry) capital?.show(place).catch(() => { });
        markStar(isSaved(place));

        weather.hidden = isCountry;
        weather.classList.add('is-loading');
        weather.querySelector('.info-weather-icon').textContent = '';
        weather.querySelector('.info-weather-temp').textContent = '';
        weather.querySelector('.info-weather-label').textContent = 'Loading weather…';
        weather.querySelector('.info-weather-stats').textContent = '';

        // Cities already know their population; countries wait for the lookup
        const cityRows = place.population
            ? [['Population', compact.format(place.population)]]
            : [];

        if (isCountry) {
            facts.hidden = true;
        } else {
            setFacts('Quick facts', cityRows);
        }

        panel.hidden = false;
        content.scrollTop = 0;

        // Description + photo
        getWikiInfo(place)
            .then(info => {
                if (id !== requestId) return;

                skeleton.hidden = true;

                if (!info) {
                    description.textContent = 'No description available for this place yet.';
                    description.hidden = false;
                    return;
                }

                setDescription(info.extract);

                // Countries show their flag instead (set with the statistics below)
                if (!isCountry) setPhoto(info.thumbnail, place.name);

                if (info.url) {
                    link.href = info.url;
                    link.hidden = false;
                }
            })
            .catch(error => {
                if (id !== requestId) return;

                console.error('Wikipedia lookup failed:', error);

                skeleton.hidden = true;
                description.textContent = 'Couldn’t load the description.';
                description.hidden = false;
            });

        // Countries: basic statistics
        if (isCountry) {
            getCountryStats(place)
                .then(stats => {
                    if (id !== requestId) return;

                    if (!stats) {
                        setFacts('Key facts', [['Statistics', 'Not available for this country']]);
                        return;
                    }

                    if (stats.flag) {
                        flag.src = stats.flag;
                        flag.alt = `Flag of ${place.name}`;
                        flag.hidden = false;

                        setPhoto(stats.flag.replace('/w80/', '/w640/'), `Flag of ${place.name}`);
                        // Nepal's flag is taller than wide, so show it whole
                        photo.classList.toggle('is-tall-flag', stats.flag.endsWith('/np.png'));
                    }

                    setFacts('Key facts', [
                        ['Capital', stats.capital],
                        ['Population', stats.population ? compact.format(stats.population) : ''],
                        ['Area', stats.area ? `${stats.area < 10 ? stats.area.toFixed(2) : grouped.format(Math.round(stats.area))} km²` : ''],
                        ['Continent', stats.region],
                        ['Languages', stats.languages],
                        ['Currency', stats.currencies],
                        ['Calling code', stats.callingCode],
                        ['Internet domain', stats.domain]
                    ]);
                })
                .catch(error => {
                    if (id !== requestId) return;

                    console.error('Country statistics failed:', error);
                    setFacts('Key facts', [['Statistics', 'Couldn’t load the country data']]);
                });

            return;
        }

        // Cities: weather, plus elevation and local time that come with it
        getWeather(place)
            .then(data => {
                if (id !== requestId) return;

                if (!data) {
                    weather.hidden = true;
                    return;
                }

                weather.classList.remove('is-loading');
                weather.querySelector('.info-weather-icon').textContent = data.icon;
                weather.querySelector('.info-weather-temp').textContent = `${data.temperature}°C`;
                weather.querySelector('.info-weather-label').textContent = data.label;
                weather.querySelector('.info-weather-stats').textContent =
                    `Feels like ${data.feelsLike}° · ${data.humidity}% humidity · ${data.wind} km/h wind`;

                credits.hidden = false;

                setFacts('Quick facts', [
                    ...cityRows,
                    ['Elevation', data.elevation !== null ? `${grouped.format(data.elevation)} m` : ''],
                    ['Local time', data.timezone ? localTime(data.timezone) : '']
                ]);
            })
            .catch(error => {
                if (id !== requestId) return;

                console.error('Weather lookup failed:', error);
                weather.hidden = true;
            });

    }

    return { show, hide };
}