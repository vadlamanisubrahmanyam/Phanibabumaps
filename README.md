# PhaniBabuMaps

A personal, free-tier family maps app: pick a From/To, choose Walk / 2-wheeler
/ Car, compare route options (fastest, no-toll, alternates), start turn-by-
turn navigation with voice guidance and auto-recalculation, save places, and
continuously share live location with your family circle. Built with Expo
(React Native) + OpenStreetMap + Firebase Firestore free tier. No paid
services, no Play Store account, no Apple Developer account — sideloaded via
ADB, same approach as the rest of this portfolio (FamilyCircle, SpamGuard,
CallVault).

*Developed by Subrahmanyam.*

---

## 1. What's in this repo

```
.github/workflows/build-apk.yml   CI: builds a signed release APK on every push to main
app/                               Expo app source
  App.js                          Navigation root (Home, SavedPlaces, Sharing, Navigation)
  app.json                        Expo config (name, icons, permissions, plugins)
  plugins/
    withLocationForegroundService.js   Pins Kotlin/compileSdk versions + boot/foreground-service permissions
    withReleaseSigning.js              Wires the committed keystore into the release build
  src/
    screens/
      HomeMapScreen.js            Map, From/To, mode tabs, route options, current-location button
      NavigationScreen.js         Turn-by-turn navigation: instructions, ETA, auto-reroute, voice, exit
      SavedPlacesScreen.js        Favorite + frequent places management
      SharingSettingsScreen.js    Continuous location sharing on/off, family member list
    components/
      MapWebView.js               Leaflet map: Street/Terrain/Cycle layers, live traffic, "you are here"
    services/
      geocoding.js                Free, proximity-biased address search + reverse geocode (Nominatim)
      routingProviders.js         Multi-provider routing with automatic fallback (TomTom -> OpenRouteService -> OSRM)
      navUtils.js                 Off-route detection / route-progress geometry helpers
      placesStorage.js            AsyncStorage-backed favorites + auto-learned frequent places
      firebase.js / firebaseConfig.js   Firestore-based family location sharing
      mapProvidersConfig.js       Optional free API keys (TomTom, OpenRouteService)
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

### 2.2 Strongly recommended: free routing keys (fixes "routing failed")
If you saw a "routing failed" error, it's almost always the free public OSRM
demo server having a bad moment — it's a shared, best-effort community
server with no uptime guarantee. Configuring **either key below** fixes this,
because the app then tries that provider first and only falls back to OSRM
if it's unreachable:

| Feature | Provider | Get a free key |
|---|---|---|
| Robust routing, live-traffic ETAs, real 2-wheeler profile, tolls, alternates | TomTom (free tier: 2,500 requests/day, no card) | https://developer.tomtom.com |
| Backup routing provider, real walking directions, tolls, alternates | OpenRouteService (free tier: 2,000 requests/day, no card) | https://openrouteservice.org/dev |

Paste either or both into `app/src/services/mapProvidersConfig.js`.
**Configuring both is the most robust setup**: routing tries TomTom, then
OpenRouteService, then OSRM — a single provider having an outage no longer
means routing just fails. Leave both blank and the app still works using
OSRM alone, just with less reliability and no live traffic/real 2-wheeler
profile/toll awareness.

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
  sharing; one-off route planning and navigation still work with just
  "While using the app", but continuous family sharing needs the "always"
  grant).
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
disable battery optimization for it. The same applies while actively
navigating — keep the app in the foreground/screen on for turn-by-turn to
keep tracking (see §6).

## 5. What's new: routing, navigation, current location, bike/walk map

### Build 8 — review fixes, voice guidance, arrival time & Share ETA (latest)
- **Turn-by-turn now looks ahead** — the banner used to show the maneuver
  you had just *passed* ("in 0 m"), and the voice only spoke a turn ~15 m
  before it. It now shows the **next** maneuver with the real distance, and
  the voice gives an early prompt ("In 300 meters, turn left onto Main
  Road" — 400 m car / 300 m 2-wheeler / 80 m walking), a final prompt just
  before the turn, and a "Continue for 2 kilometers" on long stretches.
- **Arrival time** — route cards and the navigation bar show "Arrive 5:42 PM".
- **Share ETA** — a button in navigation opens the share sheet (WhatsApp,
  SMS…) with your destination, arrival time and a map link to where you are.
  No Firebase needed.
- **Real walking routes without a key** — if TomTom/OpenRouteService aren't
  available, walking uses the free FOSSGIS foot router instead of a driving
  route. Keyless directions also keep left/right on every maneuver, name the
  roundabout exit, and say "Arrive at stop 1" for intermediate stops.
- **Fixes** — a slow search reply can no longer overwrite newer results;
  place and family-member names are HTML-escaped in map popups; family
  popups show "Updated 3 min ago"; and with the placeholder Firebase config
  the Sharing screen now says sharing isn't set up instead of running a
  background service that sends nothing.

### Reset button
A "✕ Reset From/To" link appears above the From/To fields whenever either
has a value — clears both fields, drops any route options, and clears the
pins/route off the map, without touching your selected travel mode or toll
preference.

### Reorderable stops & cursor-aware favorites (latest)
- **Move stops, and move a stop into the destination slot, like Google** —
  each stop now has ▲▼ buttons to swap it with its neighbor; the first
  stop's ▲ is disabled (From is a fixed starting point, not reorderable),
  and the last stop's ▼ swaps it with the destination itself — so a
  waypoint can become the new To, and the old To slides back to being the
  last stop. The To row gets a matching ▲ (shown whenever there's at least
  one stop) that does the same swap from the other direction.
- **Favorites/frequent places now go wherever you were last editing** —
  previously they always landed in To. Now, if you tap into From, a
  specific stop, or To before opening Saved Places, picking a place there
  sends it back to that exact field; only when nothing was focused does it
  default to To.

### Stops, navigation marker, compass & smarter rerouting
- **Add stops** — an "Add stop" link under the To field adds up to 3
  intermediate stops (each with the same search box), shown as numbered
  orange markers on the map; also reachable by tapping the map with no
  field focused ("Add as stop"). Providers only offer alternate routes for
  plain A→B trips, so a route with stops returns a single option — a
  provider limitation, not a bug. During navigation, a bar shows the next
  stop with a Skip button, and each is marked reached within 40 m.
- **Bigger, steadier navigation marker** — a 64px blue disc with a heading
  arrow, updated in place instead of being redrawn every GPS fix (no more
  flicker), and the map no longer force-resets your zoom on every update.
- **Compass fixed** — it previously relied only on GPS course, which doesn't
  exist while stationary or moving slowly. It now blends GPS course (when
  moving ≥2 m/s) with the phone's actual compass (when slow/stopped), smooths
  the readings, and shows a proper needle dial plus a "45° NE"-style label —
  instead of a static emoji that didn't track anything.
- **Smarter rerouting** — off-route thresholds are tighter and now scale
  with GPS accuracy (so a weak fix isn't mistaken for a wrong turn); if you
  take a road that matches one of the *other* routes already fetched (e.g.
  an alternate), navigation switches to it instantly with no recalculation
  delay; wrong-way driving is detected directly (heading vs. route bearing,
  not just distance); and every ~90 seconds a check runs for a meaningfully
  faster route from your current spot, offering "Switch" without forcing it.

### Route picking & map polish
- **Favorites/frequent places jump straight to "To"** — tap any saved or
  frequent place on the Saved Places screen and it's applied as your
  destination immediately (defaults to To, since that's the far more common
  reason to pick a saved place); rename moved to a separate ✎ button so
  tapping the row itself is unambiguous.
- **Tap the map to set From or To, like Google** — tapping anywhere on the
  map with no field focused now reverse-geocodes that point and asks "Set as
  From" / "Set as To" instead of doing nothing; tapping with a field already
  focused still fills that field directly as a shortcut.
- **Alternate routes — audited** — the request logic was double-checked and
  is working as designed; TomTom now requests up to 3 total routes and
  OpenRouteService up to 4 (both raised from their previous counts). If
  you're only ever seeing one "Fastest" option, it's almost always because
  neither a TomTom nor an OpenRouteService key is configured yet, so routing
  falls back to the free OSRM baseline alone — which frequently has only one
  route for shorter/simpler trips. The app now says this explicitly under
  the route cards when it happens, with a pointer to §2.2 below.
- **ETA correction increased** — after feedback that travel times still read
  faster than Google even with the first correction, the free-flow duration
  multiplier for non-traffic-aware providers was raised again (car ×1.3→1.4,
  2-wheeler ×1.15→1.25), and routes not sourced from TomTom are now labelled
  "estimate, no live traffic" on their card so it's clear when a number is a
  heuristic rather than a live figure.

### Navigation polish
- **Screen stays on during navigation** — the phone won't auto-lock while
  the Navigation screen is open (`expo-keep-awake`), and reverts to normal
  behavior the moment you exit.
- **Compass** — a small always-on compass badge (top-right) shows which way
  is north relative to your current heading, the same idea as Google's
  navigation compass.
- **Recenter button** — pan the map to look around and a 🎯 button appears
  (bottom-right) to snap back to following your live position; until you
  tap it, the map won't fight your manual pan on every GPS update.
- **Fixed overlapping controls** — the map's zoom +/- control now sits
  bottom-left (it used to collide with Exit at top-left); Voice and the
  compass are now stacked one above the other below the map's own
  Street/Terrain/Cycle layer switcher (top-right) instead of overlapping it.
- **Live traffic shown by default while navigating** — if a TomTom key is
  configured, the traffic-flow overlay switches on automatically for the
  Navigation screen (no manual toggle needed), and a "+N min traffic" note
  appears in the instruction banner when the current route has a
  meaningful delay.
- **More route options** — TomTom now requests up to 2 alternates (3 routes
  total) and OpenRouteService up to 3, instead of 1; OSRM's baseline still
  returns whatever alternates it has, which can be as few as one on short
  or simple routes — a free-tier limitation, not a bug.
- **More realistic ETAs from the keyless providers** — OSRM and
  OpenRouteService compute "free-flow" time from road speed limits with no
  live-traffic signal at all, which reads as noticeably optimistic in real
  Indian city traffic. Their car/2-wheeler durations are now scaled by a
  documented heuristic (×1.3 car, ×1.15 2-wheeler) to track real-world
  experience more closely. TomTom's duration is left untouched since, with
  `traffic=true`, it's already live-traffic-based rather than an estimate.

- **Current-location button** — a round button floats on the map itself
  (bottom-right, like Google Maps) that centers on and marks where you are
  right now with a distinct blue dot, without touching your From/To fields.
  (The existing "Use current" button on the From field still exists too, for
  starting a route from where you are.)
- **Robust multi-provider routing** — "Show routes" now tries TomTom, then
  OpenRouteService, then OSRM, automatically, and retries once on a
  transient network error before giving up. This is the fix for "routing
  failed": one flaky free provider no longer breaks route planning.
- **Route options: Fastest / No tolls / Alternate** — shown as cards under
  the map; tap one to preview it, then start navigation on whichever you
  picked. "Avoid tolls" is a toggle next to the mode tabs (car/2-wheeler
  only). Toll avoidance and alternates need TomTom or OpenRouteService —
  with neither configured, OSRM still returns alternates but has no concept
  of tolls, so the toggle has no effect (documented, not hidden).
- **Turn-by-turn navigation** — "Start navigation" opens a full-screen guided
  view: next-instruction banner, live ETA/remaining distance, your position
  following on the map, and optional spoken instructions (on-device, via
  `expo-speech` — free, no key, no internet needed for the voice itself).
  **Auto-recalculation**: if you drift off the selected route (checked every
  GPS fix), the app automatically fetches a fresh route from your new
  position after two consecutive off-route readings (to ignore normal GPS
  jitter) and keeps going — shown with a "Recalculating route..." banner.
  You can also switch between the alternate routes mid-navigation via the
  "Routes" button. Tap "Exit" any time to stop and return home.
- **Bike & walking map customization** — 2-wheeler mode auto-switches the
  map to **CyclOSM**, a free OpenStreetMap-based style that renders cycle
  lanes/paths more clearly (handy lane context even though full motorcycle
  routing isn't free everywhere — see below); walking and 2-wheeler routes
  are drawn with distinct dash patterns (dotted for walk, dash-dot for
  2-wheeler, solid for car) instead of all looking the same; and the
  destination pin picks up the selected mode's color. You can still
  manually cycle Street -> Terrain -> Cycle with the map's layer button at
  any time — a manual pick always wins over the automatic suggestion.

## 6. Free-tier services used (by design)

| Need | Service used | Why it's free |
|---|---|---|
| Map tiles (Street) | OpenStreetMap | Free, no API key |
| Map tiles (Terrain) | OpenTopoMap | Free, no API key — hillshading + contour lines, like Google's Terrain layer |
| Map tiles (Cycle) | CyclOSM | Free, no API key — cycle lanes/paths rendered clearly, auto-used for 2-wheeler mode |
| Address search / reverse geocoding | Nominatim (OSM) | Free, proximity-biased toward your area for better short-query results |
| Routing (primary) | TomTom | Free tier, one-time signup — live traffic ETAs, real motorcycle profile, tolls, alternates, turn-by-turn guidance text |
| Routing (fallback) | OpenRouteService | Free tier, one-time signup — alternates, toll avoidance, real walking profile |
| Routing (baseline) | OSRM public demo server | Free, keyless, always available — used when no key is configured or as the last-resort fallback |
| Live traffic overlay | TomTom | Same key as routing above; overlay simply doesn't appear if not configured |
| Voice guidance | `expo-speech` (on-device TTS) | Fully free, no key, works offline |
| Live location sharing | Firebase Firestore (Spark/free tier) | Generous free quota, no billing account required |
| Local saved places | AsyncStorage on-device | No server needed |

## 7. Known limitations of this build (see design doc for the full list)

- No authentication — anyone with the `CIRCLE_ID` string and the APK can
  join the circle. Fine for a private family install; a real invite-code
  system is a phase 2 item.
- "2-wheeler" mode gets a **real** motorcycle routing profile only when a
  TomTom key is configured; otherwise it shares the car driving route (road
  path realistic, travel-time is a car-speed estimate) since OSRM/ORS have
  no free motorbike profile.
- Turn-by-turn navigation tracks your position only while the app is open
  and in the foreground (screen on) — like most free/offline nav tools, it
  does not continue guidance if you lock the phone or switch apps. Family
  location sharing (Sharing screen) is separate and does work in the
  background; navigation intentionally is not merged into that background
  task to avoid a much heavier battery/permissions footprint for a feature
  you use for minutes at a time, not all day.
- Off-route detection uses a fixed distance threshold per mode rather than
  a full map-matching algorithm — very occasionally it may reroute a beat
  early/late on complex multi-lane roads.
- Frequent places are learned per-device only (not synced across family
  members' phones).
- Tested on a Nokia 8 (Android 9) and a Samsung S24 (Android 16).
