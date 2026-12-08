import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  getOrCreateMemberId,
  getDisplayName,
  pushLocationUpdate,
  setSharingPaused,
  isFirebaseConfigured,
} from "./firebase";

export const LOCATION_TASK_NAME = "pbm-background-location-task";
const SHARING_ENABLED_KEY = "pbm:sharingEnabled";

// Persisted (not just in-memory) so a killed-and-relaunched app remembers
// whether sharing was on - storing this only in a React ref was the exact
// bug that caused repeated-notification / reset issues in an earlier
// project, so it lives in AsyncStorage instead.
export async function isSharingEnabled() {
  const v = await AsyncStorage.getItem(SHARING_ENABLED_KEY);
  return v === "true";
}

async function setSharingEnabledFlag(enabled) {
  await AsyncStorage.setItem(SHARING_ENABLED_KEY, enabled ? "true" : "false");
}

TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.warn("Location task error:", error.message);
    return;
  }
  if (!data) return;
  const { locations } = data;
  const latest = locations?.[locations.length - 1];
  if (!latest) return;

  try {
    const memberId = await getOrCreateMemberId();
    const displayName = await getDisplayName();
    await pushLocationUpdate(memberId, displayName, {
      latitude: latest.coords.latitude,
      longitude: latest.coords.longitude,
      accuracy: latest.coords.accuracy,
      battery: null,
    });
  } catch (e) {
    console.warn("Location task push failed:", e?.message);
  }
});

export async function requestLocationPermissions() {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== "granted") {
    return { granted: false, stage: "foreground" };
  }
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== "granted") {
    return { granted: false, stage: "background" };
  }
  return { granted: true };
}

export async function startSharing() {
  if (!isFirebaseConfigured) return { granted: false, stage: "notConfigured" };
  const perms = await requestLocationPermissions();
  if (!perms.granted) return perms;

  const already = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if (!already) {
    await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
      accuracy: Location.Accuracy.Balanced,
      timeInterval: 3 * 60 * 1000, // ~3 min, balances battery vs freshness
      distanceInterval: 75, // meters
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: "PhaniBabuMaps is sharing your location",
        notificationBody: "Sharing with your family circle. Tap to open.",
        notificationColor: "#0F5F82",
      },
      pausesUpdatesAutomatically: false,
    });
  }

  await setSharingEnabledFlag(true);
  const memberId = await getOrCreateMemberId();
  await setSharingPaused(memberId, false);
  return { granted: true };
}

export async function stopSharing() {
  const already = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if (already) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
  }
  await setSharingEnabledFlag(false);
  try {
    const memberId = await getOrCreateMemberId();
    await setSharingPaused(memberId, true);
  } catch (e) {
    // best-effort
  }
}

/** Call once at app startup to resume sharing if it was left on. */
export async function resumeSharingIfEnabled() {
  const enabled = await isSharingEnabled();
  if (enabled) {
    const already = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if (!already) {
      await startSharing();
    }
  }
}

export async function getCurrentLocationOnce() {
  const { status } = await Location.getForegroundPermissionsAsync();
  if (status !== "granted") {
    const req = await Location.requestForegroundPermissionsAsync();
    if (req.status !== "granted") {
      throw new Error("Location permission not granted");
    }
  }
  const pos = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
  });
  return pos.coords;
}
