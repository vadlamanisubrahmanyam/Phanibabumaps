// Optional third-party map providers. The app works with these left blank
// (falls back to the free, keyless OpenStreetMap/OSRM stack for everything),
// but adding either key meaningfully improves routing reliability, accuracy,
// and unlocks a few Google-Maps-style extras:
//
//   TOMTOM_API_KEY   -> live traffic overlay + traffic-AWARE ETAs
//                       + a genuine motorcycle routing profile (real
//                       2-wheeler routing, not the car-route approximation)
//                       + toll avoidance + alternative routes
//                       + turn-by-turn navigation guidance text
//
//   ORS_API_KEY      -> (OpenRouteService) second-choice routing provider,
//                       used automatically if TomTom isn't configured or has
//                       a transient failure - real walking directions, route
//                       alternatives, and toll avoidance for driving, just
//                       without live traffic.
//
// Both are free-tier, no-credit-card signups (similar to the Firebase setup
// in firebaseConfig.js). Configuring BOTH is recommended: routing then tries
// TomTom first, falls back to OpenRouteService, and finally to the always-
// available free OSRM server - so a single provider having a bad day never
// fully breaks route planning or navigation.
//
// Get a free key:
//   TomTom:            https://developer.tomtom.com  (free tier: 2,500 requests/day)
//   OpenRouteService:   https://openrouteservice.org/dev  (free tier: 2,000 requests/day)

export const TOMTOM_API_KEY = "KpO3GtyO3uGLC46FSe0imWOMtXa9J0VI"; // e.g. "AbCdEf123..."
export const ORS_API_KEY = "eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6IjEyZGNmODNiMjU0YjQxNGVhOWVlYTM5ZWFlODQ5MDE1IiwiaCI6Im11cm11cjY0In0="; // e.g. "5b3ce3597851110001cf6248..."
