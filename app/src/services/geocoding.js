// All lookups use free, keyless public services (OpenStreetMap Nominatim for
// search/reverse-geocoding, OSRM's public demo server for driving/two-wheeler
// routing) to keep the app fully free-tier. Both have modest fair-use rate
// limits, which is fine for a small personal/family app - see the design
// document for notes on self-hosting either service if usage ever grows.
//
// True walking-specific routing (footpaths, ignoring one-way streets, etc.)
// needs a routing engine with a distinct pedestrian profile, which the free
// OSRM demo server does not expose. If an OpenRouteService key is configured
// (see mapProvidersConfig.js) walking mode uses that; otherwise it falls
// back to the driving route with `approximated: true` so the UI can be
// upfront about the limitation instead of silently mislabeling a car route
// as a walking route.

import { ORS_API_KEY } from "./mapProvidersConfig";

const NOMINATIM_BASE = "https://nominatim.openstreetmap.org";
const OSRM_BASE = "https://router.project-osrm.org";
const ORS_BASE = "https://api.openrouteservice.org";
const APP_USER_AGENT = "PhaniBabuMaps/1.0 (personal family use)";

export const TRAVEL_MODES = {
  WALKING: "walking",
  TWO_WHEELER: "twowheeler",
  CAR: "car",
};

export async function searchPlaces(query, { limit = 6 } = {}) {
  if (!query || query.trim().length < 2) return [];
  const url = `${NOMINATIM_BASE}/search?format=jsonv2&addressdetails=1&limit=${limit}&q=${encodeURIComponent(
    query
  )}`;
  const res = await fetch(url, {
    headers: { "User-Agent": APP_USER_AGENT, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  const data = await res.json();
  return data.map((item) => ({
    label: item.display_name.split(",")[0],
    address: item.display_name,
    lat: parseFloat(item.lat),
    lng: parseFloat(item.lon),
  }));
}

export async function reverseGeocode(lat, lng) {
  const url = `${NOMINATIM_BASE}/reverse?format=jsonv2&lat=${lat}&lon=${lng}`;
  const res = await fetch(url, {
    headers: { "User-Agent": APP_USER_AGENT, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Reverse geocode failed (${res.status})`);
  const data = await res.json();
  return {
    label: data.display_name ? data.display_name.split(",")[0] : "Current location",
    address: data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    lat,
    lng,
  };
}

/**
 * Driving-profile route from the free OSRM demo server. Used directly for
 * Car mode, and as the Two-wheeler mode route too (see module notes) since
 * no free, keyless motorbike-specific profile is available - the road path
 * chosen is realistic, but the duration is a car-speed estimate, not a
 * two-wheeler-speed one.
 */
async function getOsrmDrivingRoute(from, to) {
  const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const url = `${OSRM_BASE}/route/v1/driving/${coords}?overview=full&geometries=geojson`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Routing failed (${res.status})`);
  const data = await res.json();
  const route = data.routes?.[0];
  if (!route) throw new Error("No route found");
  const points = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  return { points, distanceMeters: route.distance, durationSeconds: route.duration };
}

/**
 * True pedestrian route from OpenRouteService (requires a free API key).
 */
async function getOrsWalkingRoute(from, to) {
  const url = `${ORS_BASE}/v2/directions/foot-walking/geojson`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: ORS_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      coordinates: [
        [from.lng, from.lat],
        [to.lng, to.lat],
      ],
    }),
  });
  if (!res.ok) throw new Error(`Walking route failed (${res.status})`);
  const data = await res.json();
  const feature = data.features?.[0];
  if (!feature) throw new Error("No walking route found");
  const points = feature.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  const summary = feature.properties.summary;
  return { points, distanceMeters: summary.distance, durationSeconds: summary.duration };
}

/**
 * Returns a route between two points as { points, distanceMeters,
 * durationSeconds, approximated? } for the requested travel mode.
 *  - mode: 'car' | 'twowheeler' | 'walking' (see TRAVEL_MODES)
 */
export async function getRoute(from, to, mode = TRAVEL_MODES.CAR) {
  if (mode === TRAVEL_MODES.WALKING) {
    if (ORS_API_KEY) {
      return getOrsWalkingRoute(from, to);
    }
    // Graceful, clearly-labelled fallback so the UI never claims a car
    // route is a walking route without saying so.
    const driving = await getOsrmDrivingRoute(from, to);
    return { ...driving, approximated: true };
  }
  // 'car' and 'twowheeler' both use the same free driving route.
  return getOsrmDrivingRoute(from, to);
}
