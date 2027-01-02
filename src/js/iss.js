// Live position of the International Space Station (from wheretheiss.at)
// The orbit data (TLE) is downloaded once; position and path are then worked out
// in the browser. A button in the top-right corner turns it on and off.
import * as THREE from 'three';
import { twoline2satrec, propagate, gstime, eciToGeodetic, degreesLong, degreesLat } from 'satellite.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import './../css/iss.css';
import { openSpacePanel, closeSpacePanel, coordinates } from './spacepanel.js';

const API = 'https://api.wheretheiss.at/v1/satellites/25544';
const TLE_KEY = 'iss-tle';
const TLE_MAX_AGE_MS = 60 * 60 * 1000; // fetch fresh orbit data hourly

const ICON = `
<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor"
     stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <g transform="rotate(-45 12 12)">
        <rect x="9" y="8.5" width="6" height="7" rx="1.5"></rect>
        <rect x="1" y="9" width="5" height="6" rx="0.5"></rect>
        <rect x="18" y="9" width="5" height="6" rx="0.5"></rect>
        <path d="M6 12h3M15 12h3M12 15.5V18M9 21a3 3 0 0 1 6 0"></path>
    </g>
</svg>`;

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

const EARTH_RADIUS = 6371008.8; // metres, as MapLibre uses
const LAYER_ID = 'iss-3d';
// Width compared with the globe's radius, so it grows and shrinks with the globe
// (to true scale, 109 m, it would be invisible)
const SIZE = 0.08;
const MAX_ZOOM = 5; // closer than this it would fill the screen

// Path: 45 minutes behind (solid) and 48 minutes ahead (dotted)
const PAST_S = 45 * 60;
const FUTURE_S = 48 * 60;
const STEP_S = 20;
const PATH_COLOR = 0x1f7ae0;

// Where the station is at a given moment, or null if it can't be worked out
function positionAt(satrec, ms) {
    const date = new Date(ms);
    const result = propagate(satrec, date);

    if (!result?.position) return null;

    const geo = eciToGeodetic(result.position, gstime(date));
    const { x, y, z } = result.velocity;

    return {
        lng: degreesLong(geo.longitude),
        lat: degreesLat(geo.latitude),
        altitude: geo.height * 1000,
        speed: Math.hypot(x, y, z) * 3600 // km/h
    };
}

// A point above the globe, in MapLibre's globe coordinates (radius 1)
function toGlobe(lng, lat, altitude) {
    const phi = THREE.MathUtils.degToRad(lat);
    const lambda = THREE.MathUtils.degToRad(lng);
    const r = 1 + altitude / EARTH_RADIUS;

    return new THREE.Vector3(
        r * Math.cos(phi) * Math.sin(lambda),
        r * Math.sin(phi),
        r * Math.cos(phi) * Math.cos(lambda)
    );
}

// A round dot for the future path
function dotTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;

    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.arc(16, 16, 15, 0, Math.PI * 2);
    context.fill();

    return new THREE.CanvasTexture(canvas);
}

// The solid line ends exactly at the station; the dots carry on from it
function pathPoints(satrec, now) {
    const point = ms => {
        const at = positionAt(satrec, ms);

        return at && toGlobe(at.lng, at.lat, at.altitude);
    };

    const past = [];
    const future = [];
    const step = STEP_S * 1000;

    for (let ms = now - PAST_S * 1000; ms < now; ms += step) past.push(point(ms));
    past.push(point(now));

    // Fixed moments, so the dots stay put while the station moves along them
    for (let ms = Math.ceil(now / step + 1) * step; ms <= now + FUTURE_S * 1000; ms += step) {
        future.push(point(ms));
    }

    return { past: past.filter(Boolean), future: future.filter(Boolean) };
}

// A station built from simple shapes. It flies towards +X, "up" is +Y,
// and it is about 1 unit wide so it can be scaled to any size.
function buildStation() {
    const station = new THREE.Group();
    const material = (color, glow = 0.15) =>
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, roughness: 0.6 });

    const white = material(0xdfe3e8);
    const grey = material(0x8b939e);
    const gold = material(0xc9862b, 0.3);
    const blue = material(0x24489c, 0.35);

    const add = (geometry, mat, x, y, z) => {
        const mesh = new THREE.Mesh(geometry, mat);
        mesh.position.set(x, y, z);
        station.add(mesh);

        return mesh;
    };

    // Pressurised modules along the direction of flight, plus two side modules
    const tube = (radius, length) => new THREE.CylinderGeometry(radius, radius, length, 20);

    for (const [x, length, mat] of [[0.2, 0.13, white], [0.07, 0.11, white], [-0.06, 0.12, grey], [-0.2, 0.14, white]]) {
        add(tube(0.035, length), mat, x, -0.04, 0).rotation.z = Math.PI / 2;
    }

    for (const z of [-0.09, 0.09]) add(tube(0.03, 0.11), white, 0.14, -0.04, z).rotation.x = Math.PI / 2;

    // The long truss across the top
    add(new THREE.BoxGeometry(0.035, 0.03, 1), grey, 0, 0.02, 0);

    // Eight solar wings, two pairs at each end
    for (const z of [-0.47, -0.35, 0.35, 0.47]) {
        add(tube(0.006, 0.6), grey, 0, 0.02, z).rotation.z = Math.PI / 2;

        for (const x of [-0.18, 0.18]) add(new THREE.BoxGeometry(0.27, 0.006, 0.085), blue, x, 0.02, z);
    }

    // White radiators and a few gold-foil boxes
    for (const z of [-0.15, 0.15]) add(new THREE.BoxGeometry(0.17, 0.005, 0.07), white, -0.11, 0.02, z);
    for (const z of [-0.23, 0.23]) add(new THREE.BoxGeometry(0.05, 0.05, 0.06), gold, 0, 0.02, z);

    return station;
}

// If you put a model at public/iss.glb it is used instead of the built one
function loadModelFile(holder) {
    new GLTFLoader().load(
        '/iss.glb',
        gltf => {
            const box = new THREE.Box3().setFromObject(gltf.scene);
            const size = box.getSize(new THREE.Vector3());

            gltf.scene.position.sub(box.getCenter(new THREE.Vector3()));

            const wrapper = new THREE.Group();
            wrapper.add(gltf.scene);
            wrapper.scale.setScalar(1 / Math.max(size.x, size.y, size.z));

            holder.clear();
            holder.add(wrapper);
        },
        undefined,
        () => { } // no file: keep the built model
    );
}

// Draws the station at its real height, with a line down to the ground below it
function createStationLayer(getState, getSatrec, onDraw) {
    const scene = new THREE.Scene();
    const camera = new THREE.Camera();
    const holder = new THREE.Group();
    holder.add(buildStation());

    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(0.5, 1, 0.7);
    scene.add(holder, sun, new THREE.AmbientLight(0xffffff, 1.2));
    loadModelFile(holder);

    const lineScene = new THREE.Scene();
    const lineGeometry = new THREE.BufferGeometry();
    const line = new THREE.Line(lineGeometry, new THREE.LineBasicMaterial({ color: 0x5eb8ff }));
    line.frustumCulled = false;
    lineScene.add(line);

    const pathScene = new THREE.Scene();
    const past = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: PATH_COLOR, transparent: true, opacity: 0.5 })
    );
    const future = new THREE.Points(
        new THREE.BufferGeometry(),
        new THREE.PointsMaterial({
            color: PATH_COLOR,
            size: 3 * window.devicePixelRatio,
            sizeAttenuation: false,
            map: dotTexture(),
            alphaTest: 0.5
        })
    );
    past.frustumCulled = future.frustumCulled = false;
    pathScene.add(past, future);
    let pathTime = 0;

    let renderer;
    let map;

    return {
        id: LAYER_ID,
        type: 'custom',
        renderingMode: '3d',

        onAdd(addedMap, gl) {
            map = addedMap;
            renderer ??= new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
            renderer.autoClear = false;
        },

        render(gl, args) {
            const state = getState();
            const projection = args.defaultProjectionData;

            if (!state || map.getZoom() > MAX_ZOOM || !projection.projectionTransition) {
                onDraw(null);
                return;
            }

            const { lng, lat, altitude, heading } = state;
            const height = altitude / EARTH_RADIUS;

            // Turn to the spot on the globe, then work from its surface
            const surface = new THREE.Matrix4()
                .fromArray(projection.mainMatrix)
                .multiply(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(lng)))
                .multiply(new THREE.Matrix4().makeRotationX(THREE.MathUtils.degToRad(-lat)));

            renderer.resetState();

            const satrec = getSatrec();

            if (satrec) {
                const now = Date.now();

                // Once a second is plenty for the path
                if (now - pathTime > 1000 || satrec !== past.userData.satrec) {
                    const points = pathPoints(satrec, now);

                    past.geometry.dispose();
                    past.geometry = new THREE.BufferGeometry().setFromPoints(points.past);
                    future.geometry.dispose();
                    future.geometry = new THREE.BufferGeometry().setFromPoints(points.future);

                    past.userData.satrec = satrec;
                    pathTime = now;
                }

                camera.projectionMatrix.fromArray(projection.mainMatrix);
                renderer.render(pathScene, camera);
            }

            lineGeometry.setFromPoints([new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1 + height)]);
            camera.projectionMatrix.copy(surface);
            renderer.render(lineScene, camera);

            camera.projectionMatrix
                .copy(surface)
                .multiply(new THREE.Matrix4().makeTranslation(0, 0, 1 + height))
                .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
                .multiply(new THREE.Matrix4().makeRotationY(heading))
                .multiply(new THREE.Matrix4().makeScale(SIZE, SIZE, SIZE));
            renderer.render(scene, camera);

            // Where it landed on screen, for hovering
            const centre = new THREE.Vector3().applyMatrix4(camera.projectionMatrix);
            const canvas = map.getCanvas();
            const globeRadiusPx = (512 * 2 ** map.getZoom()) /
                (2 * Math.PI * Math.cos(THREE.MathUtils.degToRad(Math.min(Math.abs(map.getCenter().lat), 85.051129))));
            const middle = map.getCenter();
            const angle = toGlobe(lng, lat, 0).angleTo(toGlobe(middle.lng, middle.lat, 0));

            // Not hoverable while it is round the back of the globe
            onDraw(angle > 1.75 ? null : {
                x: ((centre.x + 1) / 2) * canvas.clientWidth,
                y: ((1 - centre.y) / 2) * canvas.clientHeight,
                radius: Math.max(18, (globeRadiusPx * SIZE) / 2)
            });

            map.triggerRepaint();
        }
    };
}

export class IssControl {
    onAdd(map) {
        this.map = map;
        this.on = false;
        this.satrec = null; // the orbit
        this.timer = null;
        this.screen = null; // where the station is drawn

        this.tip = document.createElement('div');
        this.tip.className = 'iss-tip';
        this.tip.hidden = true;
        map.getContainer().appendChild(this.tip);

        this.layer = createStationLayer(() => this.current(), () => this.satrec, screen => {
            this.screen = screen;
            this.placeTip();
        });

        // Hover shows the details; a click or tap flies to the station
        this.pointer = null;
        this.onMove = event => {
            const box = map.getCanvas().getBoundingClientRect();
            this.pointer = event.target === map.getCanvas()
                ? { x: event.clientX - box.left, y: event.clientY - box.top }
                : null;
            this.placeTip();
        };
        this.onLeave = () => {
            this.pointer = null;
            this.placeTip();
        };
        let down = [0, 0];
        this.onDown = event => (down = [event.clientX, event.clientY]);
        this.onClick = event => {
            this.onMove(event);
            // A drag that ends on the station is not a click
            if (!this.isOver() || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 5) return;

            event.stopPropagation(); // don't drop a map pin as well
            this.flyToStation();
            this.openPanel();
        };

        map.getContainer().addEventListener('pointermove', this.onMove);
        map.getContainer().addEventListener('pointerleave', this.onLeave);
        map.getContainer().addEventListener('click', this.onClick, true);
        map.getContainer().addEventListener('pointerdown', this.onDown, true);

        // Changing the map style removes added layers, so put it back
        // A style switch can remove our layer, or keep it but stack the new map on top
        map.on('styledata', () => {
            if (!this.on) return;

            try {
                if (!map.getLayer(LAYER_ID)) this.addLayer();
                else if (map.getLayersOrder().at(-1) !== LAYER_ID) map.moveLayer(LAYER_ID);
            } catch {
                // style still loading: the next styledata event tries again
            }
        });

        this.container = document.createElement('div');
        this.container.className = 'maplibregl-ctrl maplibregl-ctrl-group balloon-ctrl iss-ctrl';

        this.button = document.createElement('button');
        this.button.type = 'button';
        this.button.title = 'Space Station (live)';
        this.button.setAttribute('aria-label', 'Show the International Space Station');
        this.button.setAttribute('aria-pressed', 'false');
        this.button.innerHTML = ICON;
        this.button.addEventListener('click', () => (this.on ? this.stop() : this.start()));

        this.container.appendChild(this.button);

        return this.container;
    }

    addLayer() {
        if (!this.map.getLayer(LAYER_ID)) this.map.addLayer(this.layer);
    }

    isOver() {
        const { pointer, screen } = this;

        return Boolean(this.on && pointer && screen &&
            Math.hypot(pointer.x - screen.x, pointer.y - screen.y) <= screen.radius);
    }

    placeTip() {
        const over = this.isOver();

        this.tip.hidden = !over;
        this.map.getCanvas().style.cursor = over ? 'pointer' : '';

        if (!over) return;

        const now = this.current();
        if (!now) return;

        this.tip.textContent =
            `ISS · ${number.format(now.altitude / 1000)} km up · ${number.format(now.speed)} km/h`;
        this.tip.style.left = `${this.screen.x}px`;
        this.tip.style.top = `${this.screen.y - this.screen.radius}px`;
    }

    openPanel() {
        openSpacePanel({
            id: 'iss',
            badge: 'Space station',
            title: 'International Space Station',
            wiki: 'International Space Station',
            facts: () => {
                const now = this.current();

                return [
                    ['Height', now ? `${number.format(now.altitude / 1000)} km` : '…'],
                    ['Speed', now ? `${number.format(now.speed)} km/h` : '…'],
                    ['Now over', now ? coordinates(now.lng, now.lat) : '…'],
                    ['One orbit', 'About 93 minutes'],
                    ['Width', 'About 109 m'],
                    ['Mass', 'About 420 tonnes'],
                    ['First launch', 'November 1998'],
                    ['Crewed since', 'November 2000']
                ];
            }
        });
    }

    flyToStation() {
        const at = this.current();
        if (!at) return;

        this.map.flyTo({
            center: [at.lng, at.lat],
            zoom: 3,
            pitch: 0,
            bearing: 0,
            padding: { top: 0, bottom: 0, left: 0, right: 0 },
            essential: true
        });
    }

    // Position and direction of travel right now
    current() {
        if (!this.satrec) return null;

        const time = Date.now();
        const at = positionAt(this.satrec, time);
        const next = positionAt(this.satrec, time + 1000);
        if (!at || !next) return null;

        const east = (((next.lng - at.lng + 540) % 360) - 180) * Math.cos(THREE.MathUtils.degToRad(at.lat));

        return { ...at, heading: Math.atan2(next.lat - at.lat, east) };
    }

    // The saved copy shows the station instantly; it is replaced when over an hour old
    async loadOrbit() {
        let saved = null;

        try {
            saved = JSON.parse(localStorage.getItem(TLE_KEY));
        } catch {
            // storage blocked or empty: just download
        }

        if (saved) this.satrec ??= twoline2satrec(saved.line1, saved.line2);

        if (saved && Date.now() - saved.time < TLE_MAX_AGE_MS) return;

        const response = await fetch(`${API}/tles`);
        if (!response.ok) throw new Error(`ISS orbit data error: ${response.status}`);

        const { line1, line2 } = await response.json();
        this.satrec = twoline2satrec(line1, line2);

        try {
            localStorage.setItem(TLE_KEY, JSON.stringify({ line1, line2, time: Date.now() }));
        } catch {
            // not saved: it will download again next time
        }
    }

    async start() {
        this.on = true;
        this.addLayer();
        this.button.classList.add('is-on', 'is-loading');
        this.button.setAttribute('aria-pressed', 'true');

        // Each start gets its own number, so an old loop can't keep running
        const run = (this.run = (this.run || 0) + 1);
        let first = true;

        const tick = async () => {
            try {
                await this.loadOrbit();
            } catch (error) {
                console.warn('Space Station orbit data failed:', error);
            }

            if (run !== this.run || !this.on) return;

            // Fly to it once, when it is first switched on
            if (first && this.satrec) {
                this.flyToStation();
                this.map.triggerRepaint();
                first = false;
            }

            if (this.satrec) this.button.classList.remove('is-loading');

            this.timer = setTimeout(tick, this.satrec ? 60000 : 5000);
        };

        tick();
    }

    stop() {
        this.on = false;
        closeSpacePanel('iss');
        clearTimeout(this.timer);
        this.screen = null;
        this.tip.hidden = true;
        if (this.map.getLayer(LAYER_ID)) this.map.removeLayer(LAYER_ID);
        this.button.classList.remove('is-on', 'is-loading');
        this.button.setAttribute('aria-pressed', 'false');
    }

    onRemove() {
        this.stop();
        this.map.getContainer().removeEventListener('pointermove', this.onMove);
        this.map.getContainer().removeEventListener('pointerleave', this.onLeave);
        this.map.getContainer().removeEventListener('click', this.onClick, true);
        this.tip.remove();
        this.container.remove();
    }
}