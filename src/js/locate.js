const ICON = `
<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
     stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="4"></circle>
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>
</svg>`;

// A MapLibre control: it joins the zoom buttons in the top-right corner.
// `onLocate` should return a promise; the icon spins until it settles.
export class LocateControl {
    constructor(onLocate) {
        this.onLocate = onLocate;
    }

    onAdd() {
        this.container = document.createElement('div');
        this.container.className = 'maplibregl-ctrl maplibregl-ctrl-group locate-ctrl';

        this.button = document.createElement('button');
        this.button.type = 'button';
        this.button.title = 'Show my location';
        this.button.setAttribute('aria-label', 'Show my location');
        this.button.innerHTML = ICON;

        this.button.addEventListener('click', async () => {
            if (this.button.classList.contains('is-loading')) return;

            this.button.classList.add('is-loading');

            try {
                await this.onLocate();
            } finally {
                this.button.classList.remove('is-loading');
            }
        });

        this.container.appendChild(this.button);

        return this.container;
    }

    onRemove() {
        this.container.remove();
    }
}