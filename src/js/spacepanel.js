// Info panel for things in space (ISS, Sun, Moon). It reuses the place panel's styles.
let panel;
let timer;
let openId = null;
let onClosed = null; // tidies up whatever the open panel added to the map

// Wikipedia summary (description and photo), fetched once per article
const summaries = new Map();

function wikiSummary(title) {
    if (!summaries.has(title)) {
        const url = 'https://en.wikipedia.org/api/rest_v1/page/summary/';
        const request = fetch(url + encodeURIComponent(title.replace(/ /g, '_')))
            .then(response => {
                if (!response.ok) throw new Error(`Wikipedia error: ${response.status}`);
                return response.json();
            })
            .catch(error => {
                summaries.delete(title); // try again next time
                throw error;
            });

        summaries.set(title, request);
    }

    return summaries.get(title);
}

// The city / country panel, which this one takes turns with
const placePanel = () => document.querySelector('.info-panel:not(.space-panel)');

function build() {
    panel = document.createElement('aside');
    panel.className = 'info-panel space-panel';
    panel.hidden = true;
    panel.innerHTML = `
        <button class="info-close" type="button" aria-label="Close">×</button>
        <div class="info-photo space-photo"></div>
        <div class="info-head">
            <span class="info-badge"></span>
            <div class="info-heading"><h2 class="info-title"></h2></div>
        </div>
        <div class="info-tabs" role="tablist"></div>
        <div class="info-content">
            <div class="info-view space-overview">
            <section class="info-facts">
                <h3 class="info-facts-title">Key facts</h3>
                <dl class="info-facts-grid"></dl>
            </section>
            <p class="info-description space-about"></p>
            <a class="info-link" target="_blank" rel="noopener noreferrer">Read more on Wikipedia</a>
            <p class="space-credit"></p>
            </div>
            <div class="info-view space-extra" hidden></div>
        </div>`;
    document.body.appendChild(panel);

    panel.querySelector('.info-close').addEventListener('click', () => closeSpacePanel());

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeSpacePanel();
    });

    // Opening a city or country replaces this panel
    const other = placePanel();

    if (other) {
        new MutationObserver(() => {
            if (!other.hidden) closeSpacePanel();
        }).observe(other, { attributes: true, attributeFilter: ['hidden'] });
    }
}

// facts: a function returning [[label, value], ...], asked again every second
export function openSpacePanel({ id, badge, title, wiki, picture, credit, facts, onClose, extra }) {
    if (!panel) build();

    const other = placePanel();
    if (other && !other.hidden) other.querySelector('.info-close').click();

    onClosed?.();
    onClosed = onClose || null;
    openId = id;
    panel.querySelector('.info-badge').textContent = badge;
    panel.querySelector('.info-title').textContent = title;

    const photo = panel.querySelector('.space-photo');
    const about = panel.querySelector('.space-about');
    const link = panel.querySelector('.info-link');

    // The Moon brings its own picture; the others use Wikipedia's photo
    photo.replaceChildren(...(picture ? [picture] : []));
    photo.dataset.id = id;
    about.textContent = 'Loading description…';
    link.hidden = true;
    panel.querySelector('.space-credit').textContent = credit || 'Photo and text from Wikipedia';
    panel.querySelector('.info-content').scrollTop = 0;

    wikiSummary(wiki)
        .then(summary => {
            if (openId !== id) return; // something else was opened meanwhile

            about.textContent = summary.extract;
            link.href = summary.content_urls.desktop.page;
            link.hidden = false;

            const source = summary.thumbnail?.source;

            if (!picture && source) {
                const image = document.createElement('img');
                image.src = source;
                image.alt = title;
                photo.replaceChildren(image);
            }
        })
        .catch(error => {
            console.warn('Wikipedia lookup failed:', error);
            if (openId === id) about.textContent = 'Couldn’t load the description.';
        });

    const grid = panel.querySelector('.info-facts-grid');

    const refresh = () => {
        grid.replaceChildren(...facts().map(([label, value]) => {
            const item = document.createElement('div');
            item.className = 'info-fact';

            const term = document.createElement('dt');
            term.textContent = label;
            const detail = document.createElement('dd');
            detail.textContent = value;

            item.append(term, detail);

            return item;
        }));
    };

    setTabs(extra);

    clearInterval(timer);
    refresh();
    timer = setInterval(refresh, 1000);
    panel.hidden = false;
}

// Overview, plus one more tab if the object has one: { label, build: () => element }
function setTabs(extra) {
    const bar = panel.querySelector('.info-tabs');
    const overview = panel.querySelector('.space-overview');
    const more = panel.querySelector('.space-extra');

    bar.hidden = !extra;
    overview.hidden = false;
    more.hidden = true;
    more.replaceChildren();
    bar.replaceChildren();

    if (!extra) return;

    const buttons = ['Overview', extra.label].map((label, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'info-tab';
        button.setAttribute('role', 'tab');
        button.textContent = label;

        button.addEventListener('click', () => {
            buttons.forEach((item, i) => {
                item.classList.toggle('is-active', i === index);
                item.setAttribute('aria-selected', String(i === index));
            });

            overview.hidden = index !== 0;
            more.hidden = index === 0;
            if (index === 1) more.replaceChildren(extra.build());
            panel.querySelector('.info-content').scrollTop = 0;
        });

        bar.appendChild(button);

        return button;
    });

    buttons[0].classList.add('is-active');
    buttons[0].setAttribute('aria-selected', 'true');
}

// With ids, closes only if one of those is showing
export function closeSpacePanel(...ids) {
    if (!panel || (ids.length && !ids.includes(openId))) return;

    clearInterval(timer);
    onClosed?.();
    onClosed = null;
    openId = null;
    panel.hidden = true;
}

// "3.1° N, 101.7° E"
export function coordinates(lng, lat) {
    return `${Math.abs(lat).toFixed(1)}° ${lat >= 0 ? 'N' : 'S'}, ` +
        `${Math.abs(lng).toFixed(1)}° ${lng >= 0 ? 'E' : 'W'}`;
}