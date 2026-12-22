// Share links: the place travels in the part of the address after "#"
import { searchPlaces, findSharedCity } from './search.js';

//   City:    #Paris@48.853,2.349   (position tells same-named cities apart)
//   Country: #country/France
export function shareUrl(place, base = location.origin + location.pathname) {
    // Only encode what would break a link; accents stay readable
    const name = place.name.replace(/[%#?]/g, encodeURIComponent).replace(/\s/g, '_');

    if (place.kind === 'country') return `${base}#country/${name}`;

    const [lng, lat] = place.coordinates;

    return `${base}#${name}@${lat.toFixed(3)},${lng.toFixed(3)}`;
}

// Returns the place in a shared link, or null if there isn't a valid one
export async function placeFromHash(hash) {
    let text;

    try {
        text = decodeURIComponent(hash.replace(/^#/, '')).replace(/_/g, ' ');
    } catch {
        return null;
    }

    if (text.startsWith('country/')) {
        const name = text.slice('country/'.length);
        const results = await searchPlaces(name);

        return results.find(place => place.kind === 'country' &&
            place.name.toLowerCase() === name.toLowerCase()) || null;
    }

    const match = text.match(/^(.+)@(-?[\d.]+),(-?[\d.]+)$/);

    return match ? findSharedCity(match[1], Number(match[3]), Number(match[2])) : null;
}

// Phones get their share menu; computers copy the link. Returns a message to show.
export async function sharePlace(place) {
    const url = shareUrl(place);

    try {
        if (navigator.share && matchMedia('(pointer: coarse)').matches) {
            await navigator.share({ title: `${place.name} on Earth Explorer`, url });

            return '';
        }

        await navigator.clipboard.writeText(url);

        return 'Link copied';
    } catch (error) {
        // Closing the share menu isn't a failure
        return error.name === 'AbortError' ? '' : 'Couldn’t share the link';
    }
}