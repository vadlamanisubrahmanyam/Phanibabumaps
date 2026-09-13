// Optional third-party map providers. Everything in the app works with
// these left blank - they only unlock two Google-Maps-style extras that
// genuinely have no keyless free option anywhere:
//
//   1. Live traffic coloring on the map  -> needs a TomTom API key
//   2. Real walking-specific directions  -> needs an OpenRouteService API key
//
// Both are free-tier, no-credit-card signups (similar to the Firebase setup
// in firebaseConfig.js) - not paid services, but they do require creating a
// free account, which is a step up from the fully keyless OSM/Nominatim/OSRM
// services used elsewhere in the app. If you'd rather not sign up for
// either, leave the values blank: the app falls back to no traffic layer
// and to driving-profile directions for the Walking mode (clearly labelled
// in the UI so it's never silently wrong).
//
// Get a free key:
//   TomTom:            https://developer.tomtom.com  (free tier: 2,500 tile requests/day)
//   OpenRouteService:   https://openrouteservice.org/dev  (free tier: 2,000 requests/day)

export const TOMTOM_API_KEY = ""; // e.g. "AbCdEf123..."
export const ORS_API_KEY = ""; // e.g. "5b3ce3597851110001cf6248..."
