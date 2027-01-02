// The Sun and Moon in the sky behind the globe, in their real directions.
// Their distances and sizes are not to scale. The Moon shows its current phase.
import {
    Body, GeoVector, Rotation_EQJ_EQD, RotateVector, EquatorFromVector,
    SiderealTime, MoonPhase, MakeTime, SearchMoonPhase
} from 'astronomy-engine';
import { Marker } from 'maplibre-gl';
import { openSpacePanel, closeSpacePanel, coordinates } from './spacepanel.js';
import './../css/sky.css';

const AU_KM = 149597870.7;
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

// How far away it is from the Earth right now
function distanceKm(body) {
    const { x, y, z } = GeoVector(body, new Date(), true);

    return Math.hypot(x, y, z) * AU_KM;
}

function openSun(onClose) {
    openSpacePanel({
        onClose,
        id: 'sun',
        badge: 'Star',
        title: 'Sun',
        wiki: 'Sun',
        facts: () => {
            const distance = distanceKm(Body.Sun);
            const place = overhead(Body.Sun, new Date());
            const light = Math.round(distance / 299792.458);

            return [
                ['Distance now', `${(distance / 1e6).toFixed(1)} million km`],
                ['Light takes', `${Math.floor(light / 60)} min ${light % 60} s`],
                ['Overhead at', coordinates(place.lng, place.lat)],
                ['Diameter', '1.39 million km'],
                ['Compared with Earth', 'About 109 times wider'],
                ['Surface temperature', 'About 5,500 °C'],
                ['Mass', '1.99 × 10³⁰ kg (333,000 Earths)'],
                ['Surface gravity', '274 m/s² (28 × Earth)']
            ];
        }
    });
}

// A real photo of the full Moon, with the part in shadow darkened
// (as seen from the northern half of the Earth)
function moonPhoto(angle) {
    const photo = 'https://commons.wikimedia.org/wiki/Special:FilePath/FullMoon2010.jpg?width=600';
    const image = `href="${photo}" x="-21" y="-21" width="42" height="42" preserveAspectRatio="xMidYMid slice"`;
    const template = document.createElement('template');

    template.innerHTML = `
        <svg viewBox="-23 -23 46 46" role="img" aria-label="${phaseName(angle)}">
            <defs>
                <clipPath id="moon-disc"><circle r="20.6"></circle></clipPath>
                <clipPath id="moon-lit">
                    <path d="${litPath(angle)}" ${angle > 180 ? 'transform="scale(-1,1)"' : ''}></path>
                </clipPath>
            </defs>
            <g clip-path="url(#moon-disc)">
                <image ${image} class="space-moon-shadow"></image>
                <g clip-path="url(#moon-lit)"><image ${image}></image></g>
            </g>
        </svg>`;

    return template.content.firstElementChild;
}

// Today's phase followed by the next seven, each with the date it happens
function upcomingPhases(now = new Date()) {
    const angle = MoonPhase(now);
    const current = Math.round(angle / 45) % 8;
    const list = [{ angle, date: now, today: true }];

    for (let step = 1; step <= 7; step++) {
        const target = ((current + step) % 8) * 45;
        const found = SearchMoonPhase(target, now, 40);

        if (found) list.push({ angle: target, date: found.date });
    }

    return list;
}

function phaseList() {
    const list = document.createElement('ul');
    list.className = 'moon-phases';

    for (const { angle, date, today } of upcomingPhases()) {
        const item = document.createElement('li');
        if (today) item.className = 'is-today';

        item.innerHTML = `
            <svg viewBox="-23 -23 46 46" width="34" height="34" aria-hidden="true">
                <circle class="sky-moon-dark" r="${MOON_R}"></circle>
                <path class="sky-moon-lit" d="${litPath(angle)}" ${angle > 180 ? 'transform="scale(-1,1)"' : ''}></path>
            </svg>`;

        const name = document.createElement('strong');
        name.textContent = phaseName(angle);

        const when = document.createElement('span');
        const day = date.toLocaleDateString('en-GB', {
            weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
        });
        when.textContent = today ? `Today, ${day}` : day;

        item.append(name, when);
        list.appendChild(item);
    }

    return list;
}

function openMoon(onClose) {
    // Worked out once, as it doesn't change while the panel is open
    const full = SearchMoonPhase(180, new Date(), 40);
    const nextFull = full
        ? full.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
        : '—';

    openSpacePanel({
        onClose,
        id: 'moon',
        extra: { label: 'Moon phases', build: phaseList },
        badge: 'Moon',
        title: 'Moon',
        wiki: 'Moon',
        picture: moonPhoto(MoonPhase(new Date())),
        credit: 'Moon photo: Gregory H. Revera, CC BY-SA 3.0, shaded to today’s phase. Text from Wikipedia',
        facts: () => {
            const now = new Date();
            const angle = MoonPhase(now);
            const place = overhead(Body.Moon, now);

            return [
                ['Phase', phaseName(angle)],
                ['Lit', `${Math.round(((1 - Math.cos(rad(angle))) / 2) * 100)}%`],
                ['Distance now', `${number.format(distanceKm(Body.Moon))} km`],
                ['Next full moon', nextFull],
                ['Overhead at', coordinates(place.lng, place.lat)],
                ['Diameter', '3,474 km'],
                ['Compared with Earth', 'About 0.27 times as wide'],
                ['One orbit', 'About 27.3 days'],
                ['Mass', '7.35 × 10²² kg (1/81 of Earth)'],
                ['Surface gravity', '1.62 m/s² (about 1/6 of Earth)']
            ];
        }
    });
}

const MOON_R = 21; // radius of the Moon's disc in the drawing

const ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="5.5"></circle>
    <path d="M6.9 10C4 11.8 2.2 13.8 2.8 15c.9 1.700 5.600.800 10.500-1.900S21.800 7.300 20.900 5.600c-.6-1.100-3-1.100-6.200-.100"></path>
</svg>`;

const rad = degrees => (degrees * Math.PI) / 180;

// The place on Earth that has the Sun or Moon straight overhead
export function overhead(body, date) {
    const time = MakeTime(date);
    const vector = RotateVector(Rotation_EQJ_EQD(time), GeoVector(body, time, true));
    const { ra, dec } = EquatorFromVector(vector);
    const lng = (((ra - SiderealTime(time)) * 15 + 540) % 360) - 180;

    return { lng, lat: dec };
}

function phaseName(angle) {
    const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous',
        'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];

    return names[Math.round(angle / 45) % 8];
}

// The lit part of the Moon, drawn with the light coming from the right
function litPath(angle) {
    const cos = Math.cos(rad(angle));
    const width = Math.abs(cos) * MOON_R;

    return `M0,${-MOON_R} A${MOON_R},${MOON_R} 0 0 1 0,${MOON_R} ` +
        `A${width},${MOON_R} 0 0 ${cos > 0 ? 0 : 1} 0,${-MOON_R}Z`;
}

// Turns a direction in space into left/right, up/down and towards-you
function toView(place, map) {
    const { lng, lat } = map.getCenter();
    const a = rad(place.lat);
    const b = rad(lat);
    const d = rad(place.lng - lng);

    const east = Math.cos(a) * Math.sin(d);
    const north = Math.cos(b) * Math.sin(a) - Math.sin(b) * Math.cos(a) * Math.cos(d);
    const up = Math.sin(b) * Math.sin(a) + Math.cos(b) * Math.cos(a) * Math.cos(d);

    // Allow for the map being turned or tilted
    const bearing = rad(map.getBearing());
    const pitch = rad(map.getPitch());
    const right = east * Math.cos(bearing) - north * Math.sin(bearing);
    const ahead = east * Math.sin(bearing) + north * Math.cos(bearing);

    return {
        x: right,
        y: ahead * Math.cos(pitch) + up * Math.sin(pitch),
        z: up * Math.cos(pitch) - ahead * Math.sin(pitch)
    };
}

export function createSky(map) {
    const container = map.getContainer();

    // Goes before the map canvas, so the globe passes in front of it
    const sky = document.createElement('div');
    sky.className = 'sky';
    sky.innerHTML = `
        <div class="sky-sun"></div>
        <svg class="sky-moon" viewBox="-23 -23 46 46" width="46" height="46" aria-hidden="true">
            <circle class="sky-moon-dark" r="${MOON_R}"></circle>
            <path class="sky-moon-lit"></path>
        </svg>`;
    container.prepend(sky);

    const tip = document.createElement('div');
    tip.className = 'sky-tip';
    tip.hidden = true;
    container.appendChild(tip);

    const sunElement = sky.querySelector('.sky-sun');
    const moonElement = sky.querySelector('.sky-moon');
    const lit = sky.querySelector('.sky-moon-lit');

    let sun;
    let moon;
    let phase;
    let shown = [];
    let globe = { x: 0, y: 0, radius: 0 };

    // Shown while a panel is open: a pin where the body is overhead, and a line to it
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    line.setAttribute('class', 'sky-line');
    line.innerHTML = '<line></line>';
    line.style.display = 'none';
    container.appendChild(line);

    let selected = null; // 'sun' or 'moon'
    let pin = null;
    let padded = false;

    function select(id) {
        const place = id === 'sun' ? sun : moon;
        const open = id === 'sun' ? openSun : openMoon;

        // The panel first, as it tidies up the previous selection
        open(() => deselect());
        selected = id;

        const element = document.createElement('div');
        element.className = `sky-pin sky-pin--${id}`;
        element.innerHTML = `<span>${id === 'sun' ? 'Sun' : 'Moon'} overhead</span>`;
        pin = new Marker({ element }).setLngLat([place.lng, place.lat]).addTo(map);

        // Look from 70° west of the spot, so the pin and the body are both in view
        const a = rad(place.lat);
        const away = rad(70);
        const lat = Math.asin(Math.sin(a) * Math.cos(away));
        const turn = Math.atan2(-Math.sin(away) * Math.cos(a), Math.cos(away) - Math.sin(a) * Math.sin(lat));
        const latitude = (lat * 180) / Math.PI;

        // On phones the panel covers the bottom of the screen
        padded = window.innerWidth <= 720;

        map.flyTo({
            center: [place.lng + (turn * 180) / Math.PI, latitude],
            zoom: Math.max(map.getMinZoom(), 1.4) + Math.log2(Math.cos(lat)),
            bearing: 0,
            pitch: 0,
            padding: { top: 0, left: 0, right: 0, bottom: padded ? window.innerHeight * 0.4 : 0 },
            essential: true
        });

        draw();
    }

    function deselect() {
        selected = null;
        pin?.remove();
        pin = null;
        line.style.display = 'none';

        if (padded) map.easeTo({ padding: { top: 0, left: 0, right: 0, bottom: 0 }, duration: 300 });
        padded = false;

        draw();
    }

    function drawLine(bodyAt) {
        const place = selected === 'sun' ? sun : moon;

        pin.setLngLat([place.lng, place.lat]);

        // No line when the spot is round the back of the globe
        if (toView(place, map).z <= 0.05) {
            line.style.display = 'none';
            return;
        }

        const ground = map.project([place.lng, place.lat]);
        const segment = line.firstElementChild;

        segment.setAttribute('x1', ground.x);
        segment.setAttribute('y1', ground.y);
        segment.setAttribute('x2', bodyAt.x);
        segment.setAttribute('y2', bodyAt.y);
        line.style.display = '';
        line.style.opacity = bodyAt.opacity; // fades together with the Sun or Moon
    }

    function calculate() {
        const now = new Date();

        sun = overhead(Body.Sun, now);
        moon = overhead(Body.Moon, now);
        phase = MoonPhase(now); // 0 = new, 180 = full
        lit.setAttribute('d', litPath(phase));
        draw();
    }

    // Behind the Earth = hidden by the globe. It moves at a steady speed as you
    // rotate, and fades away once it comes round in front of the Earth (your side).
    function locate(place) {
        const { x, y, z } = toView(place, map);
        const fromBehind = (Math.acos(Math.max(-1, Math.min(1, -z))) * 180) / Math.PI;
        const length = Math.hypot(x, y) || 1;

        // The sky does not shrink with the globe
        const sky = Math.max(globe.radius * 1.3,
            0.42 * Math.min(container.clientWidth, container.clientHeight));
        const reach = sky * (fromBehind / 90);

        return {
            x: globe.x + (x / length) * reach,
            y: globe.y - (y / length) * reach,
            opacity: Math.max(0, Math.min(1, (140 - fromBehind) / 25))
        };
    }

    function draw() {
        if (!sun) return;

        // How big the globe looks on screen
        // MapLibre's own formula. It stops counting latitude at 85°, which matters near the poles.
        const centre = map.project(map.getCenter());
        const latitude = Math.min(Math.abs(map.getCenter().lat), 85.051129);
        const radius = (512 * 2 ** map.getZoom()) / (2 * Math.PI * Math.cos(rad(latitude)));
        const camera = 1.5 * container.clientHeight;

        globe = {
            x: centre.x,
            y: centre.y + radius * Math.sin(rad(map.getPitch())),
            radius: (radius * camera) / Math.sqrt(camera * camera + 2 * camera * radius)
        };

        const sunAt = locate(sun);
        const moonAt = locate(moon);

        // They grow as you zoom in, between these limits
        const moonSize = Math.max(34, Math.min(60, globe.radius * 0.2));
        const sunSize = moonSize * 1.4;

        moonElement.setAttribute('width', moonSize);
        moonElement.setAttribute('height', moonSize);
        sunElement.style.width = sunElement.style.height = `${sunSize}px`;
        if (selected) drawLine(selected === 'sun' ? sunAt : moonAt);

        moonElement.style.opacity = moonAt.opacity;
        sunElement.style.opacity = sunAt.opacity;

        sunElement.style.transform = `translate(${sunAt.x}px, ${sunAt.y}px) translate(-50%, -50%)`;

        // The bright side of the Moon faces the Sun
        const tilt = Math.atan2(sunAt.y - moonAt.y, sunAt.x - moonAt.x);
        moonElement.style.transform =
            `translate(${moonAt.x}px, ${moonAt.y}px) translate(-50%, -50%) rotate(${tilt}rad)`;

        const percent = Math.round(((1 - Math.cos(rad(phase))) / 2) * 100);

        shown = [
            { ...moonAt, radius: moonSize / 2 + 4, open: () => select('moon'), text: `Moon · ${phaseName(phase)} · ${percent}% lit` },
            { ...sunAt, radius: sunSize / 2 + 4, open: () => select('sun'), text: 'Sun' }
        ].filter(item => item.opacity > 0.2);
        tip.hidden = true;
    }

    // The map canvas is on top, so hovering and clicking are worked out from the pointer
    function bodyAt(event) {
        const box = container.getBoundingClientRect();
        const x = event.clientX - box.left;
        const y = event.clientY - box.top;

        if (!visible || event.target !== map.getCanvas()) return null;
        if (Math.hypot(x - globe.x, y - globe.y) <= globe.radius) return null;

        return shown.find(item => Math.hypot(x - item.x, y - item.y) <= item.radius);
    }

    function hover(event) {
        const body = bodyAt(event);

        tip.hidden = !body;
        if (!body) return;

        map.getCanvas().style.cursor = 'pointer';
        tip.textContent = body.text;
        tip.style.left = `${body.x}px`;
        tip.style.top = `${body.y - body.radius}px`;
    }

    let down = [0, 0];
    container.addEventListener('pointerdown', event => (down = [event.clientX, event.clientY]), true);

    container.addEventListener('click', event => {
        const body = bodyAt(event);

        // A drag that ends on it is not a click
        if (!body || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 5) return;

        event.stopPropagation(); // don't drop a map pin as well
        body.open();
    }, true);

    // On/off button, beside the Space Station button. The choice is remembered.
    let visible = true;

    try {
        visible = localStorage.getItem('sky-visible') !== 'off';
    } catch {
        // storage blocked: start switched on
    }

    const control = document.createElement('div');
    control.className = 'maplibregl-ctrl maplibregl-ctrl-group balloon-ctrl sky-ctrl';

    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = ICON;
    control.appendChild(button);

    function apply() {
        sky.hidden = !visible;
        if (!visible) closeSpacePanel('sun', 'moon');
        tip.hidden = true;
        button.classList.toggle('is-on', visible);
        button.title = 'Space view';
        button.setAttribute('aria-label', 'Space view');
        button.setAttribute('aria-pressed', String(visible));
    }

    button.addEventListener('click', () => {
        visible = !visible;
        apply();

        try {
            localStorage.setItem('sky-visible', visible ? 'on' : 'off');
        } catch {
            // not remembered, but still works
        }
    });

    map.addControl({ onAdd: () => control, onRemove: () => control.remove() }, 'top-left');
    apply();

    container.addEventListener('pointermove', hover);
    map.on('move', draw);
    map.on('resize', draw);
    setInterval(calculate, 60000);
    calculate();
}