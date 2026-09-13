# PhaniBabuMaps

A personal, free-tier family maps app: pick a From/To, see a route, save
favorite and frequently-used places, and continuously share your live
location with your family circle. Built with Expo (React Native) + OpenStreetMap
+ Firebase Firestore free tier. No paid services, no Play Store account, no
Apple Developer account — sideloaded via ADB, same approach as the rest of
this portfolio (FamilyCircle, SpamGuard, CallVault).

*Developed by Subrahmanyam.*

---

## 1. What's in this repo

```
.github/workflows/build-apk.yml   CI: builds a signed release APK on every push to main
app/                               Expo app source
  App.js                          Navigation root
  app.json                        Expo config (name, icons, permissions, plugins)
  plugins/
    withLocationForegroundService.js   Pins Kotlin/compileSdk versions + boot/foreground-service permissions
    withReleaseSigning.js              Wires the committed keystore into the release build
  src/
    screens/
      HomeMapScreen.js            Map, From/To inputs, current-location button, route, save place
      SavedPlacesScreen.js        Favorite + frequent places management
      SharingSettingsScreen.js    Continuous location sharing on/off, family member list
    components/
      MapWebView.js               Leaflet/OpenStreetMap map rendered in a WebView
    services/
      geocoding.js                Free search/routing + travel-mode-aware directions (Walk/2-wheeler/Car)
      placesStorage.js            AsyncStorage-backed favorites + auto-learned frequent places
      firebase.js / firebaseConfig.js   Firestore-based family location sharing
      mapProvidersConfig.js       Optional free API keys for live traffic (TomTom) + walking directions (OpenRouteService)
      locationSharing.js          Background location task (expo-location + expo-task-manager)
  android-keystore/release.keystore   Self-signed keystore committed to the repo (see below)
wireframes/PhaniBabuMaps_Wireframes.html   Static visual wireframe of all screens
PhaniBabuMaps_Design_Document.docx         Full design document (Word)
```

## 2. One-time setup before your first build

### 2.1 Create a free Firebase project (for location sharing)
1. Go to the Firebase console and create a new project (no billing account
   needed — the free "Spark" plan is enough).
2. Add a **Web app** to the project (even though this is a mobile app, the
   `firebase` JS SDK used here talks to Firestore over the Web SDK).
3. Enable **Firestore Database** in the console, in test mode is fine for a
   private family app (tighten rules later if you want).
4. Copy the config object shown and paste the values into
   `app/src/services/firebaseConfig.js`.
5. Optionally change `CIRCLE_ID` in that same file to any string you like —
   every family member's install must use the **same** value.

### 2.2 Optional: free keys for traffic + true walking directions
Everything else in the app (map tiles, terrain, search, driving/2-wheeler
routing) works with **zero signup**. Two Google-Maps-style extras need a
free API key because no keyless equivalent exists anywhere:

| Feature | Provider | Get a free key |
|---|---|---|
| Live traffic overlay | TomTom (free tier: 2,500 tile requests/day, no card) | https://developer.tomtom.com |
| True walking directions (footpaths, not roads) | OpenRouteService (free tier: 2,000 requests/day, no card) | https://openrouteservice.org/dev |

Paste either or both into `app/src/services/mapProvidersConfig.js`. Leave
either blank and the app degrades gracefully:
- No TomTom key → the "Traffic" map button explains how to add one instead
  of silently doing nothing.
- No OpenRouteService key → Walking mode shows the driving route instead,
  clearly labelled "driving-route estimate" in the summary pill, rather than
  pretending it's a real pedestrian route.

### 2.3 Keystore (already done for you)
A release keystore is already generated and committed at
`app/android-keystore/release.keystore` (alias `phanibabumaps`, password
`phanibabu123`). This is intentional for a private, sideloaded family app:
it keeps the signing key stable across every CI build, so updates install
over the previous version without an uninstall step. If you'd rather use
your own keystore, replace that file and update the four values at the top
of `app/plugins/withReleaseSigning.js`.

## 3. Building the APK (GitHub Actions)

1. Push this repo to GitHub.
2. The `Build PhaniBabuMaps APK` workflow runs automatically on every push
   to `main`, or trigger it manually from the **Actions** tab
   ("Run workflow").
3. It runs `expo prebuild` to generate the native Android project fresh
   each time (the generated `app/android/` folder is git-ignored on
   purpose), then `./gradlew assembleRelease`.
4. Download the **PhaniBabuMaps-release-apk** artifact from the finished
   run.

## 4. Installing on a phone (Android 9+)

```bash
adb install -r PhaniBabuMaps.apk
```

On first launch the app asks for:
- **Location — "Allow all the time"** (needed for continuous background
  sharing; the app still works for one-off route-planning if you only grant
  "While using the app", but continuous sharing needs the "always" grant).
- **Notifications** (Android 13+ only) — needed to show the "sharing your
  location" ongoing notification required by Android's foreground-service
  rules.

No Play Store install step, no Google sign-in — it's a plain signed APK.

### If background sharing stops on its own
Several OEMs (Xiaomi/MIUI, Oppo/ColorOS, Vivo, and some Samsung models)
aggressively kill background apps regardless of what the OS APIs say. This
is the same device-level issue already seen with FamilyCircle, not a bug in
this app. The Sharing screen has a "Sharing keeps stopping?" link that opens
your phone's app battery settings — set PhaniBabuMaps to "No restrictions" /
disable battery optimization for it.

## 5. Free-tier services used (by design)

| Need | Service used | Why it's free |
|---|---|---|
| Map tiles (Street) | OpenStreetMap | Free, no API key |
| Map tiles (Terrain) | OpenTopoMap | Free, no API key — hillshading + contour lines, like Google's Terrain layer |
| Address search / reverse geocoding | Nominatim (OSM) | Free public instance, fair-use rate limits — fine for personal/family volume |
| Turn-by-turn route line (Car / 2-wheeler) | OSRM public demo server | Free, keyless — same fair-use caveat; no separate motorbike profile exists for free, so 2-wheeler shares the driving route |
| Turn-by-turn route line (Walking) | OpenRouteService | Free tier, needs a one-time free signup — real pedestrian routing (footpaths, no one-way restrictions); falls back to the driving route if no key is configured |
| Live traffic overlay | TomTom | Free tier, needs a one-time free signup — no keyless live-traffic source exists anywhere; the overlay simply doesn't appear if no key is configured |
| Live location sharing | Firebase Firestore (Spark/free tier) | Generous free quota, no billing account required |
| Local saved places | AsyncStorage on-device | No server needed |

If usage ever grows past personal/family scale, the design document notes
self-hosting Nominatim/OSRM as the natural next step — no code changes
needed beyond swapping the base URLs in `app/src/services/geocoding.js`.

## 6. Known limitations of this MVP (see design doc §10 for the full list)

- No authentication — anyone with the `CIRCLE_ID` string and the APK can
  join the circle. Fine for a private family install; a real invite-code
  system is a phase 2 item.
- "2-wheeler" mode reuses the Car driving route (no free motorbike-specific
  routing profile exists) — the road path is realistic, but travel-time is a
  car-speed estimate, not a two-wheeler-speed one.
- Walking mode needs a free OpenRouteService key for a true pedestrian
  route; without one it falls back to (and clearly labels) the driving route.
- Live traffic needs a free TomTom key; without one the Traffic button
  explains how to add it instead of showing an overlay.
- Frequent places are learned per-device only (not synced across family
  members' phones).
- Tested on a Nokia 8 (Android 9) and a Samsung S24 (Android 16).
