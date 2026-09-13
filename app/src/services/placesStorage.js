import AsyncStorage from "@react-native-async-storage/async-storage";

const FAVORITES_KEY = "pbm:favoritePlaces";
const FREQUENT_KEY = "pbm:frequentPlaces";
const MAX_FREQUENT = 12;

/**
 * Place shape: { id, label, address, lat, lng, useCount, lastUsedAt }
 */

async function readList(key) {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.warn(`placesStorage: failed to read ${key}`, e);
    return [];
  }
}

async function writeList(key, list) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(list));
  } catch (e) {
    console.warn(`placesStorage: failed to write ${key}`, e);
  }
}

function makeId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// ---------- Favorites (explicitly saved by the user) ----------

export async function getFavorites() {
  return readList(FAVORITES_KEY);
}

export async function addFavorite({ label, address, lat, lng }) {
  const favorites = await getFavorites();
  const place = {
    id: makeId(),
    label: label?.trim() || address,
    address,
    lat,
    lng,
    createdAt: Date.now(),
  };
  favorites.unshift(place);
  await writeList(FAVORITES_KEY, favorites);
  return place;
}

export async function removeFavorite(id) {
  const favorites = await getFavorites();
  const next = favorites.filter((p) => p.id !== id);
  await writeList(FAVORITES_KEY, next);
  return next;
}

export async function renameFavorite(id, label) {
  const favorites = await getFavorites();
  const next = favorites.map((p) => (p.id === id ? { ...p, label } : p));
  await writeList(FAVORITES_KEY, next);
  return next;
}

// ---------- Frequent (auto-tracked from usage) ----------

export async function getFrequentPlaces() {
  const list = await readList(FREQUENT_KEY);
  // Most-used first, then most-recent
  return [...list].sort(
    (a, b) => b.useCount - a.useCount || b.lastUsedAt - a.lastUsedAt
  );
}

/**
 * Call this every time a place is used as a "from" or "to" location so the
 * app can learn frequently visited places without the user saving them.
 */
export async function recordPlaceUsage({ label, address, lat, lng }) {
  const list = await readList(FREQUENT_KEY);
  // Match by rounded coordinates so tiny GPS drift doesn't create duplicates
  const key = (p) => `${p.lat?.toFixed(4)},${p.lng?.toFixed(4)}`;
  const targetKey = `${lat?.toFixed(4)},${lng?.toFixed(4)}`;
  const existingIdx = list.findIndex((p) => key(p) === targetKey);

  if (existingIdx >= 0) {
    list[existingIdx].useCount += 1;
    list[existingIdx].lastUsedAt = Date.now();
    list[existingIdx].label = label || list[existingIdx].label;
  } else {
    list.push({
      id: makeId(),
      label: label?.trim() || address,
      address,
      lat,
      lng,
      useCount: 1,
      lastUsedAt: Date.now(),
    });
  }

  // Keep only the top MAX_FREQUENT by use count to avoid unbounded growth
  const trimmed = list
    .sort((a, b) => b.useCount - a.useCount || b.lastUsedAt - a.lastUsedAt)
    .slice(0, MAX_FREQUENT);

  await writeList(FREQUENT_KEY, trimmed);
  return trimmed;
}

export async function clearFrequentPlaces() {
  await writeList(FREQUENT_KEY, []);
}
