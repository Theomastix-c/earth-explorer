// The capital's pin, shown while a country panel is open
import { Marker } from 'maplibre-gl';
import { findCapital } from './search.js';
import { getCountryGeometryKey } from './info.js';

export function createCapitalPin(map, { onOpen }) {
    let marker = null;
    let token = 0;

    function clear() {
        token++;
        marker?.remove();
        marker = null;
    }

    // Resolves to the capital city, or null
    async function show(country) {
        clear();

        const id = token;
        const { code } = await getCountryGeometryKey(country);
        const city = code ? await findCapital(code) : null;

        if (!city || id !== token) return null;

        const element = document.createElement('button');
        element.type = 'button';
        element.className = 'capital-pin';
        element.title = `${city.name} (capital)`;
        element.setAttribute('aria-label', `Open ${city.name}, the capital`);

        element.addEventListener('click', event => {
            event.stopPropagation();
            onOpen(city);
        });

        marker = new Marker({ element }).setLngLat(city.coordinates).addTo(map);

        return city;
    }

    return { show, clear };
}