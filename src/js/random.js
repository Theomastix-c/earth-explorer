const ICON = `
<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
     stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="3"></rect>
    <circle cx="8.5" cy="8.5" r="1" fill="currentColor"></circle>
    <circle cx="15.5" cy="8.5" r="1" fill="currentColor"></circle>
    <circle cx="12" cy="12" r="1" fill="currentColor"></circle>
    <circle cx="8.5" cy="15.5" r="1" fill="currentColor"></circle>
    <circle cx="15.5" cy="15.5" r="1" fill="currentColor"></circle>
</svg>`;

// A MapLibre control (top-right, under the locate button): "take me somewhere random".
// `onPick` should return a promise; the icon spins until it settles.
export class RandomControl {
    constructor(onPick) {
        this.onPick = onPick;
    }

    onAdd() {
        this.container = document.createElement('div');
        // Shares the locate button's look
        this.container.className = 'maplibregl-ctrl maplibregl-ctrl-group locate-ctrl random-ctrl';

        this.button = document.createElement('button');
        this.button.type = 'button';
        this.button.title = 'Random city';
        this.button.setAttribute('aria-label', 'Go to a random city');
        this.button.innerHTML = ICON;

        this.button.addEventListener('click', async () => {
            if (this.button.classList.contains('is-loading')) return;

            this.button.classList.add('is-loading');

            try {
                await this.onPick();
            } catch (error) {
                console.error('Random city failed:', error);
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