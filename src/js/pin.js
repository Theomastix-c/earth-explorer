import { Marker } from 'maplibre-gl';

function formatCoordinates(lng, lat) {
    const ns = lat >= 0 ? 'N' : 'S';
    const ew = lng >= 0 ? 'E' : 'W';

    return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lng).toFixed(4)}° ${ew}`;
}

// Creates one reusable pin + info card for the map
export function createPinController(map) {
    let marker = null;

    const card = document.createElement('aside');
    card.className = 'pin-card';
    card.hidden = true;

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'pin-card-close';
    closeButton.setAttribute('aria-label', 'Clear pin');
    closeButton.textContent = '×';

    const label = document.createElement('p');
    label.className = 'pin-card-label';
    label.textContent = 'Selected location';

    const title = document.createElement('h2');
    title.className = 'pin-card-title';

    const subtitle = document.createElement('p');
    subtitle.className = 'pin-card-subtitle';

    const coords = document.createElement('p');
    coords.className = 'pin-card-coords';

    card.append(closeButton, label, title, subtitle, coords);
    document.body.appendChild(card);

    function clearPin() {
        marker?.remove();
        marker = null;
        card.hidden = true;
    }

    closeButton.addEventListener('click', clearPin);

    // Shows (or moves) the pin and updates the card
    function setPin({ lngLat, title: titleText, subtitle: subtitleText = '', loading = false, kind = 'city', note = '', showCard = true, size = 'normal' }) {
        const [lng, lat] = lngLat;
        const pinClass = (kind === 'country' ? 'pin pin--country' : 'pin') + (size === 'tiny' ? ' pin--tiny' : '') + (size === 'capital' ? ' pin--capital' : '');

        if (!marker) {
            const element = document.createElement('div');
            element.className = pinClass;

            marker = new Marker({ element })
                .setLngLat([lng, lat])
                .addTo(map);
        } else {
            const element = marker.getElement();
            element.classList.remove('pin', 'pin--country', 'pin--tiny', 'pin--capital');
            element.classList.add(...pinClass.split(' '));
            marker.setLngLat([lng, lat]);
        }

        label.textContent = kind === 'country' ? 'Country' : 'Selected location';
        card.dataset.kind = kind;

        title.textContent = titleText;
        subtitle.textContent = subtitleText;
        subtitle.hidden = !subtitleText;
        coords.textContent = formatCoordinates(lng, lat) + (note ? ` · ${note}` : '');
        coords.hidden = false;

        card.classList.toggle('is-loading', loading);
        // Search picks show the big info panel instead of this small card
        card.hidden = !showCard;
    }

    // Shows a message on the card without moving or adding a pin
    function showMessage({ title: titleText, subtitle: subtitleText = '' }) {
        title.textContent = titleText;
        subtitle.textContent = subtitleText;
        subtitle.hidden = !subtitleText;
        coords.hidden = true;

        card.classList.remove('is-loading');
        card.hidden = false;
    }

    return { setPin, clearPin, showMessage };
}