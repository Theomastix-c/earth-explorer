// The Sun and Moon in the sky behind the globe, in their real directions.
// Their distances and sizes are not to scale. The Moon shows its current phase.
import {
    Body, GeoVector, Rotation_EQJ_EQD, RotateVector, EquatorFromVector,
    SiderealTime, MoonPhase, MakeTime
} from 'astronomy-engine';
import './../css/sky.css';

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
            opacity: Math.max(0, Math.min(1, (120 - fromBehind) / 25))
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
        moonElement.style.opacity = moonAt.opacity;
        sunElement.style.opacity = sunAt.opacity;

        sunElement.style.transform = `translate(${sunAt.x}px, ${sunAt.y}px) translate(-50%, -50%)`;

        // The bright side of the Moon faces the Sun
        const tilt = Math.atan2(sunAt.y - moonAt.y, sunAt.x - moonAt.x);
        moonElement.style.transform =
            `translate(${moonAt.x}px, ${moonAt.y}px) translate(-50%, -50%) rotate(${tilt}rad)`;

        const percent = Math.round(((1 - Math.cos(rad(phase))) / 2) * 100);

        shown = [
            { ...moonAt, radius: moonSize / 2 + 4, text: `Moon · ${phaseName(phase)} · ${percent}% lit` },
            { ...sunAt, radius: sunSize / 2 + 4, text: 'Sun' }
        ].filter(item => item.opacity > 0.2);
        tip.hidden = true;
    }

    // The map canvas is on top, so hovering is worked out from the pointer position
    function hover(event) {
        const box = container.getBoundingClientRect();
        const x = event.clientX - box.left;
        const y = event.clientY - box.top;

        const body = visible && event.target === map.getCanvas() &&
            Math.hypot(x - globe.x, y - globe.y) > globe.radius &&
            shown.find(item => Math.hypot(x - item.x, y - item.y) <= item.radius);

        tip.hidden = !body;
        if (!body) return;

        tip.textContent = body.text;
        tip.style.left = `${body.x}px`;
        tip.style.top = `${body.y - body.radius}px`;
    }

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