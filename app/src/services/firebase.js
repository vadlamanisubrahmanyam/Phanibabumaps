import { initializeApp, getApps, getApp } from "firebase/app";
import {
  getFirestore,
  doc,
  setDoc,
  onSnapshot,
  collection,
  serverTimestamp,
} from "firebase/firestore";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { firebaseConfig, CIRCLE_ID } from "./firebaseConfig";

/**
 * True once firebaseConfig.js holds a real project's values instead of the
 * "YOUR_..." placeholders. Until then every sharing call below is a no-op,
 * so the app never runs a background location service that can't deliver
 * anything.
 */
export const isFirebaseConfigured = [firebaseConfig.apiKey, firebaseConfig.projectId, firebaseConfig.appId].every(
  (v) => typeof v === "string" && v.length > 0 && !v.startsWith("YOUR_")
);

let db = null;
function getDb() {
  if (!isFirebaseConfigured) return null;
  if (!db) {
    const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    db = getFirestore(app);
  }
  return db;
}

const DEVICE_ID_KEY = "pbm:deviceMemberId";
const DEVICE_NAME_KEY = "pbm:memberDisplayName";

/**
 * A stable per-install member id, generated once and cached locally. This
 * keeps the MVP account-free: every device is "a member" identified by an
 * id it generates for itself, and a display name the user sets once.
 */
export async function getOrCreateMemberId() {
  let id = await AsyncStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `member-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await AsyncStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export async function getDisplayName() {
  return (await AsyncStorage.getItem(DEVICE_NAME_KEY)) || "";
}

export async function setDisplayName(name) {
  await AsyncStorage.setItem(DEVICE_NAME_KEY, name);
}

function memberDocRef(memberId) {
  return doc(collection(getDb(), "circles", CIRCLE_ID, "members"), memberId);
}

/**
 * Pushes a single location update for this member up to Firestore. Called
 * repeatedly by the background location task while sharing is turned on.
 */
export async function pushLocationUpdate(memberId, displayName, { latitude, longitude, accuracy, battery }) {
  if (!isFirebaseConfigured) return;
  try {
    await setDoc(
      memberDocRef(memberId),
      {
        name: displayName || "Family member",
        lat: latitude,
        lng: longitude,
        accuracy: accuracy ?? null,
        battery: battery ?? null,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (e) {
    // Swallow network errors here - the background task will retry on the
    // next tick. Surfacing every transient failure to the user would be
    // more annoying than useful for a periodic background ping.
    console.warn("pushLocationUpdate failed", e?.message);
  }
}

export async function setSharingPaused(memberId, paused) {
  if (!isFirebaseConfigured) return;
  try {
    await setDoc(memberDocRef(memberId), { paused }, { merge: true });
  } catch (e) {
    console.warn("setSharingPaused failed", e?.message);
  }
}

/**
 * Subscribes to live updates for every member of the family circle.
 * Returns an unsubscribe function.
 */
export function subscribeToCircleMembers(onChange) {
  if (!isFirebaseConfigured) return () => {};
  const colRef = collection(getDb(), "circles", CIRCLE_ID, "members");
  return onSnapshot(
    colRef,
    (snapshot) => {
      const members = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      onChange(members);
    },
    (error) => {
      console.warn("subscribeToCircleMembers error", error?.message);
    }
  );
}
