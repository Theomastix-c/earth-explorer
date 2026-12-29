// The explorer balloon: drag it onto the map (or tap it, then tap the map).
// Zoomed out it lands on a country; zoomed in it lands on a city.
import { Marker } from 'maplibre-gl';
import { citiesInView, searchPlaces } from './search.js';
import { reverseLookup } from './reverse.js';

const CITY_ZOOM = 6.5;   // from here a drop always means a city
const DOT_ZOOM = 4.5;      // city and capital markers appear from here

const BALLOON = `
<svg viewBox="0 0 40 52" width="40" height="52" aria-hidden="true">
    <path d="M20 2C10 2 3 9 3 18c0 10 12 18 14 22h6c2-4 14-12 14-22C37 9 30 2 20 2z" fill="#ff6b57" stroke="#fff" stroke-width="2"/>
    <path d="M20 3c-6 4-8 10-8 16 0 9 5 17 7 21h2c2-4 7-12 7-21 0-6-2-12-8-16z" fill="#ffd24a"/>
    <path d="M17 40l1 5M23 40l-1 5" stroke="#fff" stroke-width="1.5"/>
    <rect x="15" y="44" width="10" height="7" rx="2" fill="#8a5a36" stroke="#fff" stroke-width="1.5"/>
</svg>`;

export function createExplorer(map, { onPick }) {
    let button;
    let ghost = null;
    let dots = [];      // markers shown as landing spots
    let targets = [];   // every city in view
    let armed = false;
    let timer;
    let request = 0;

    const cityMode = () => map.getZoom() >= CITY_ZOOM;

    function clearDots() {
        dots.forEach(dot => dot.marker.remove());
        dots = [];
        targets = [];
    }

    // Small markers only, no text: the map already has the names
    async function showDots() {
        clearDots();
        if (map.getZoom() < DOT_ZOOM) return;

        const bounds = map.getBounds();
        const found = await citiesInView(bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth());

        // Cancelled while loading
        if (!ghost && !armed) return;

        clearDots();
        targets = found;

        for (const target of found) {
            const at = map.project(target.place.coordinates);
            const seen = map.unproject(at);

            // Skip cities on the far side of the globe
            if (Math.abs(seen.lat - target.place.coordinates[1]) > 1) continue;

            // Keep dots apart so the map stays readable
            if (dots.some(dot => Math.hypot(dot.at.x - at.x, dot.at.y - at.y) < 55)) continue;

            const element = document.createElement('div');
            element.className = target.capital ? 'spot spot--capital' : 'spot';

            const marker = new Marker({ element }).setLngLat(target.place.coordinates).addTo(map);
            dots.push({ marker, at, target });

            if (dots.length === 20) break;
        }
    }

    // The closest city to a screen point: a visible dot first, then any city
    function cityAt(point) {
        const closest = (list, limit) => {
            let best = null;

            for (const target of list) {
                const at = map.project(target.place.coordinates);
                const distance = Math.hypot(at.x - point.x, at.y - point.y);

                if (distance < limit) {
                    best = target;
                    limit = distance;
                }
            }

            return best;
        };

        return closest(dots.map(dot => dot.target), 34) || (cityMode() ? closest(targets, 30) : null);
    }

    async function countryAt(point) {
        const { lng, lat } = map.unproject(point).wrap();
        const found = await reverseLookup(lng, lat, undefined, { level: 'country' });
        if (!found) return null;

        const results = await searchPlaces(found.name).catch(() => []);

        return results.find(item => item.kind === 'country' && item.name === found.name) ||
            { name: found.name, kind: 'country', description: '', coordinates: [lng, lat] };
    }

    function setTag(text) {
        if (ghost) ghost.firstChild.textContent = text;
    }

    function move(x, y) {
        ghost.style.left = `${x}px`;
        ghost.style.top = `${y}px`;
    }

    // Show what is under the basket
    function preview(point) {
        const id = ++request;
        clearTimeout(timer);

        const target = cityAt(point);

        // Light up the marker the balloon will land on
        dots.forEach(dot => dot.marker.getElement().classList.toggle('spot--hot', dot.target === target));

        if (target || cityMode()) {
            setTag(target ? `${target.capital ? '★ ' : ''}${target.place.name}` : 'Find a city');
            return;
        }

        timer = setTimeout(async () => {
            const country = await countryAt(point).catch(() => null);
            if (id === request) setTag(country?.name || 'Open sea');
        }, 200);
    }

    function cancel() {
        request++;
        clearTimeout(timer);
        ghost?.remove();
        ghost = null;
        armed = false;
        button?.classList.remove('is-armed');
        clearDots();
    }

    async function land(point) {
        const inCity = cityMode();
        const city = cityAt(point);

        cancel();

        // On a marker: that city. Otherwise zoomed out means the country.
        const place = city?.place || (inCity ? null : await countryAt(point).catch(() => null));

        if (place) onPick(place);
    }

    // Screen position -> map pixel, or null when not over the map itself
    function mapPoint(x, y) {
        const canvas = map.getCanvas();

        if (document.elementFromPoint(x, y) !== canvas) return null;

        const box = canvas.getBoundingClientRect();

        return { x: x - box.left, y: y - box.top };
    }

    function onDown(event) {
        event.preventDefault();

        const start = { x: event.clientX, y: event.clientY };

        const onMove = move_ => {
            const { clientX: x, clientY: y } = move_;

            if (!ghost) {
                if (Math.hypot(x - start.x, y - start.y) < 6) return;

                cancel();
                ghost = document.createElement('div');
                ghost.className = 'balloon-ghost';
                ghost.innerHTML = `<span></span>${BALLOON}`;
                document.body.appendChild(ghost);
                showDots();
            }

            move(x, y);

            const point = mapPoint(x, y);
            if (point) preview(point);
            else setTag('Drop on the map');
        };

        const finish = end => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', finish);

            const point = mapPoint(end.clientX, end.clientY);

            if (ghost) {
                if (end.type === 'pointerup' && point) land(point);
                else cancel();
            } else if (end.type === 'pointerup') {
                toggle();
            }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', finish);
    }

    // Tap instead of drag: the next tap on the map is the landing spot
    function toggle() {
        const next = !armed;
        cancel();
        armed = next;
        button.classList.toggle('is-armed', armed);
        if (armed) showDots();
    }

    map.on('moveend', () => {
        if (armed) showDots();
    });

    return {
        onAdd() {
            const container = document.createElement('div');
            container.className = 'maplibregl-ctrl maplibregl-ctrl-group balloon-ctrl';

            button = document.createElement('button');
            button.type = 'button';
            button.title = 'Drag me onto the map';
            button.setAttribute('aria-label', 'Explorer balloon');
            button.innerHTML = BALLOON;
            button.addEventListener('pointerdown', onDown);
            button.addEventListener('click', event => {
                if (event.detail === 0) toggle(); // keyboard
            });

            container.appendChild(button);

            return container;
        },
        onRemove: cancel,
        cancel,
        // True if this map click was used to land the balloon
        handleClick(point) {
            if (!armed) return false;

            land(point);

            return true;
        }
    };
}