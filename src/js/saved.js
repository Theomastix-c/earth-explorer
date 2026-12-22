// Saved places, kept in this browser only (no account or server)
const KEY = 'earth-explorer:saved';
const same = (a, b) => a.name === b.name &&
    a.coordinates.join() === b.coordinates.join();

export function savedPlaces() {
    try {
        const list = JSON.parse(localStorage.getItem(KEY));

        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

export const isSaved = place => savedPlaces().some(item => same(item, place));

// Returns true if the place is saved afterwards
export function toggleSaved(place) {
    const list = savedPlaces();
    const rest = list.filter(item => !same(item, place));
    const adding = rest.length === list.length;

    try {
        localStorage.setItem(KEY, JSON.stringify(adding ? [place, ...rest] : rest));
    } catch {
        return !adding; // storage blocked or full: nothing changed
    }

    return adding;
}

export const BOOKMARK_ICON = `
<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
     stroke-width="2" stroke-linejoin="round" aria-hidden="true">
    <path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4.5L6 21z"></path>
</svg>`;

// Map button (under the random button) that opens the saved list
export class SavedControl {
    constructor(onOpen) {
        this.onOpen = onOpen;
    }

    onAdd() {
        this.container = document.createElement('div');
        this.container.className = 'maplibregl-ctrl maplibregl-ctrl-group locate-ctrl';

        const button = document.createElement('button');
        button.type = 'button';
        button.title = 'Saved places';
        button.setAttribute('aria-label', 'Saved places');
        button.innerHTML = BOOKMARK_ICON;
        button.addEventListener('click', () => this.onOpen());

        this.container.appendChild(button);

        return this.container;
    }

    onRemove() {
        this.container.remove();
    }
}