// A web page can't read which search engine the visitor has set as their default,
// so we guess from the browser they are using:
//   Edge -> Bing, Brave -> Brave Search, DuckDuckGo browser -> DuckDuckGo,
//   everything else (Chrome, Safari, Firefox, ...) -> Google.

const ENGINES = {
    google: query => `https://www.google.com/search?q=${query}`,
    bing: query => `https://www.bing.com/search?q=${query}`,
    brave: query => `https://search.brave.com/search?q=${query}`,
    duckduckgo: query => `https://duckduckgo.com/?q=${query}`
};

export function pickEngine(userAgent) {
    if (/\bEdg(?:e|A|iOS)?\//.test(userAgent)) return 'bing';
    if (/DuckDuckGo\//.test(userAgent)) return 'duckduckgo';

    return 'google';
}

let engine = pickEngine(typeof navigator !== 'undefined' ? navigator.userAgent : '');

// Brave hides itself in the user agent, so it has to be asked
if (typeof navigator !== 'undefined' && navigator.brave?.isBrave) {
    navigator.brave
        .isBrave()
        .then(isBrave => {
            if (isBrave) engine = 'brave';
        })
        .catch(() => { });
}

export function webSearchUrl(query) {
    return ENGINES[engine](encodeURIComponent(query));
}