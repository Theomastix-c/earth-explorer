# Earth Explorer

A 3D globe for exploring cities and countries, built with Vite and MapLibre GL.

## Features

- 3D globe with Base, Landscape and Satellite Hybrid styles
- City and country search, with a random city button and "my location"
- Click anywhere on the globe to see the name of that spot
- Country outlines, framed on the main land mass
- City panel: overview, weather, attractions, restaurants and hotels
- Country panel: flag, key facts and top destinations
- Map pins for the places in the open tab, with details on hover

## Getting started

You need [Node.js](https://nodejs.org/) and a [MapTiler](https://www.maptiler.com/) API key.

```bash
npm install
```

Create a `.env` file in the project folder:

```
VITE_MAPTILER_KEY=your_maptiler_key
# Optional: Google Places results with star ratings
VITE_GOOGLE_PLACES_KEY=your_google_key
```

Then start the app and open http://localhost:5173:

```bash
npm run dev
```

Without a Google key, places come from OpenStreetMap, Wikidata and Wikivoyage.

## API keys

Vite includes `VITE_` variables in the built site, so visitors can see them. Before deploying, restrict each key to your website's address and set a usage limit.

## Data and credits

- Maps and geocoding: MapTiler, © OpenStreetMap contributors
- City and country data: [GeoNames](https://www.geonames.org/) (CC BY 4.0)
- Country shapes: Natural Earth
- Places: Google Maps, OpenStreetMap, Wikidata, Wikivoyage
- Descriptions and photos: Wikipedia
- Weather: [Open-Meteo](https://open-meteo.com/)
- Flags: [Flagpedia](https://flagpedia.net/)