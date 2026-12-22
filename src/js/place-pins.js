// Map pins for the places listed in the open tab: a city's attractions, restaurants
// or hotels, or a country's top destinations.
//
//   - Only one category is on the map at a time: showing a new set (or clearing)
//     removes the previous pins first.
//   - Pins sit at each place's real coordinates. Places without coordinates stay in
//     the list but get no pin, and repeats (same name, same spot) get one pin.
//   - Hovering (or tapping) a pin shows a card with details, a photo and a web search link.
//   - highlight(index) lights up the pin of the bubble the mouse is over.

function isValid(coordinates) {
    return Array.isArray(coordinates) &&
        coordinates.length >= 2 &&
        Number.isFinite(coordinates[0]) &&
        Number.isFinite(coordinates[1]) &&
        Math.abs(coordinates[0]) <= 180 &&
        Math.abs(coordinates[1]) <= 90;
}

// A Wikipedia photo of the place. The article must be close to the pin, so a
// namesake somewhere else doesn't supply the picture.
const photos = new Map();

async function findPhoto(item, maxKm) {
    const params = new URLSearchParams({
        action: 'query', format: 'json', origin: '*',
        generator: 'search', gsrsearch: item.name, gsrlimit: '5',
        prop: 'pageimages|coordinates', piprop: 'thumbnail', pithumbsize: '400', colimit: 'max'
    });

    const response = await fetch(`https://en.wikipedia.org/w/api.php?${params}`);
    if (!response.ok) throw new Error(`Wikipedia error: ${response.status}`);

    const data = await response.json();
    const [lng, lat] = item.coordinates;

    const match = Object.values(data.query?.pages || {})
        .sort((a, b) => a.index - b.index)
        .find(page => {
            const spot = page.coordinates?.[0];
            if (!spot || !page.thumbnail) return false;

            const x = (spot.lon - lng) * 111 * Math.cos(lat * Math.PI / 180);
            const y = (spot.lat - lat) * 111;

            return Math.hypot(x, y) <= maxKm;
        });

    return match?.thumbnail.source || null;
}

// Loaded the first time a pin is hovered, then reused
function addPhoto(entry) {
    const { item, card, category } = entry;

    if (entry.requested || (category !== 'attractions' && category !== 'destinations')) return;
    entry.requested = true;

    const key = `${item.name}|${item.coordinates.join()}`;

    if (!photos.has(key)) photos.set(key, findPhoto(item, category === 'destinations' ? 20 : 2));

    photos.get(key)
        .then(url => {
            if (!url) return;

            const image = document.createElement('img');
            image.src = url;
            image.alt = '';

            const credit = document.createElement('small');
            credit.textContent = 'Photo: Wikipedia';

            card.prepend(image);
            card.append(credit);
        })
        .catch(() => {
            photos.delete(key);
            entry.requested = false;
        });
}

export function createPlacePins(map, { getPadding, loadLibrary } = {}) {
    // MapLibre is loaded when the first pins are needed (it is already part of the app)
    const load = loadLibrary || (() => import('maplibre-gl'));

    let entries = [];   // { marker, element, index }
    let token = 0;

    function removeAll() {
        for (const entry of entries) entry.marker.remove();

        entries = [];
    }

    function clear() {
        token++;
        removeAll();
    }

    // Camera: fit the pins, unless they are spread over most of the world (a big
    // country), where the current view is already the better one
    function fit(coordinates, category) {
        if (coordinates.length === 0) return;

        let west = Infinity;
        let east = -Infinity;
        let south = Infinity;
        let north = -Infinity;

        for (const [lng, lat] of coordinates) {
            west = Math.min(west, lng);
            east = Math.max(east, lng);
            south = Math.min(south, lat);
            north = Math.max(north, lat);
        }

        if (east - west > 120 || north - south > 60) return;

        map.fitBounds([[west, south], [east, north]], {
            padding: getPadding ? getPadding() : 60,
            maxZoom: category === 'destinations' ? 6 : 13,
            essential: true
        });
    }

    // payload: { category: 'attractions' | 'restaurants' | 'hotels' | 'destinations',
    //            items: [{ name, note, rating, coordinates: [lng, lat], href }] }
    async function show({ category, items }) {
        const id = ++token;

        // Take the previous pins down straight away, before anything is loaded
        removeAll();

        const library = await load();

        // The tab changed (or was closed) while MapLibre was loading
        if (id !== token) return 0;

        const seen = new Set();
        const used = [];

        items.forEach((item, index) => {
            if (!isValid(item.coordinates)) return;

            const key = `${String(item.name).toLowerCase()}|${item.coordinates[0].toFixed(4)}|${item.coordinates[1].toFixed(4)}`;

            if (seen.has(key)) return;
            seen.add(key);

            used.push({ item, index });
        });

        for (const { item, index } of used) {
            const element = document.createElement('div');
            element.tabIndex = 0;
            element.className = `place-pin place-pin--${category}`;

            const label = document.createElement('span');
            label.className = 'place-pin-label';
            label.textContent = item.name;

            const card = document.createElement('span');
            card.className = 'place-pin-card';
            const fullName = document.createElement('strong');
            fullName.textContent = item.name;
            card.append(fullName);

            const details = [item.note, item.rating ? `★ ${item.rating.toFixed(1)}` : ''].filter(Boolean).join(' · ');

            if (details) {
                const note = document.createElement('span');
                note.textContent = details;
                card.append(note);
            }

            const links = document.createElement('div');
            links.className = 'place-pin-links';
            card.append(links);

            if (item.href) {
                const link = document.createElement('a');
                link.href = item.href;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = 'Search the web';
                links.append(link);
            }

            // Opens Google Maps with this spot as the destination (no API key needed)
            const [lng, lat] = item.coordinates;
            const route = document.createElement('a');
            route.href = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
            route.target = '_blank';
            route.rel = 'noopener noreferrer';
            route.textContent = 'Directions';
            links.append(route);

            element.append(label, card);

            const entry = { element, card, item, category, index };
            element.setAttribute('aria-label', item.name);

            // A click on the pin or its card must not count as a map click
            element.addEventListener('click', event => event.stopPropagation());

            // Near the top of the screen the card opens downwards
            const placeCard = () => element.classList.toggle('place-pin--below', element.getBoundingClientRect().top < 320);
            element.addEventListener('pointerenter', placeCard);
            element.addEventListener('focus', placeCard);

            element.addEventListener('pointerenter', () => addPhoto(entry));
            element.addEventListener('focus', () => addPhoto(entry));

            const marker = new library.Marker({ element, anchor: 'bottom' })
                .setLngLat(item.coordinates)
                .addTo(map);

            entries.push(Object.assign(entry, { marker }));
        }

        fit(used.map(({ item }) => item.coordinates), category);

        return entries.length;
    }

    function highlight(index) {
        for (const entry of entries) {
            const active = index !== null && entry.index === index;

            entry.element.classList.toggle('place-pin--active', active);
            if (active) addPhoto(entry);
        }
    }

    return { show, clear, highlight };
}