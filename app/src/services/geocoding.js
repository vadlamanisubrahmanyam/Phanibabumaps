// Address search and reverse-geocoding, via the free OpenStreetMap Nominatim
// service. Routing (including turn-by-turn navigation) lives in
// routingProviders.js - this file is search-only.

const NOMINATIM_BASE = "https://nominatim.openstreetmap.org";
const APP_USER_AGENT = "PhaniBabuMaps/1.0 (personal family use)";

export const TRAVEL_MODES = {
  WALKING: "walking",
  TWO_WHEELER: "twowheeler",
  CAR: "car",
};

/**
 * Address search, biased toward a location (usually the device's current
 * position or the map's current center) so short/partial queries return
 * genuinely nearby matches first instead of the globally most "important"
 * place with that name - this is the main fix for weak-feeling
 * autocomplete on short queries like "star" or "hdfc".
 */
export async function searchPlaces(query, { limit = 8, near } = {}) {
  if (!query || query.trim().length < 2) return [];
  let url = `${NOMINATIM_BASE}/search?format=jsonv2&addressdetails=1&limit=${limit}&q=${encodeURIComponent(
    query
  )}`;
  if (near) {
    // A generous ~40km box around `near`, used to bias (not restrict, since
    // bounded=0) results toward the user's area.
    const d = 0.36;
    const viewbox = `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`;
    url += `&viewbox=${viewbox}&bounded=0`;
  }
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
