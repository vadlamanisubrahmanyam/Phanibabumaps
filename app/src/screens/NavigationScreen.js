import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Alert,
  FlatList,
  ActivityIndicator,
  Share,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Location from "expo-location";
import * as Speech from "expo-speech";
import { useKeepAwake } from "expo-keep-awake";
import MapWebView from "../components/MapWebView";
import { getRoutes } from "../services/routingProviders";
import {
  nearestPointOnRoute,
  totalRouteLengthMeters,
  haversineMeters,
  bearingDegrees,
  angleDiffDegrees,
} from "../services/navUtils";

const EMPTY = [];

// Off-route detection. The base distance is widened by the GPS accuracy of
// the current fix (a poor fix must not look like a deviation) and a fix is
// only believed after a couple of consecutive readings.
const OFF_ROUTE_BASE_METERS = { car: 40, twowheeler: 35, walking: 25 };
const OFF_ROUTE_STRIKES = 2;
const WRONG_WAY_STRIKES = 3; // driving against the route direction
const REROUTE_COOLDOWN_MS = 20000; // don't recalculate again right after a reroute

// "Faster route available" checks while still on the route.
const BETTER_ROUTE_CHECK_MS = 90000;
const BETTER_ROUTE_MIN_SAVING_S = 120;
const BETTER_ROUTE_MIN_SAVING_RATIO = 0.1;
const BETTER_ROUTE_PROMPT_MS = 20000;
const BETTER_ROUTE_SNOOZE_MS = 180000;

const ARRIVAL_METERS = 25;
const STOP_REACHED_METERS = 40;
// A maneuver counts as passed once we are this far beyond its point; the
// banner and voice then move on to the next one.
const STEP_PASSED_METERS = 10;
// Voice prompts before each maneuver: an early heads-up ("In 300 meters,
// turn left") and a final one just before the turn.
const VOICE_PROMPT_METERS = {
  car: { far: 400, near: 70 },
  twowheeler: { far: 300, near: 50 },
  walking: { far: 80, near: 20 },
};
const MOVING_SPEED_MS = 2; // above this, GPS course is a better heading than the compass

function formatDuration(seconds) {
  const mins = Math.max(0, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} hr ${mins % 60} min`;
}
function formatDistance(meters) {
  if (meters < 950) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}
function spokenDistance(meters) {
  if (meters < 1000) return `${Math.max(50, Math.round(meters / 50) * 50)} meters`;
  const km = Math.round(meters / 100) / 10;
  return km === 1 ? "1 kilometer" : `${km} kilometers`;
}
function lowerFirst(text) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
function isArrivalStep(text) {
  return /^(arrive|you have arrived|you will arrive)/i.test(text || "");
}
// Wall-clock arrival time, e.g. "5:42 PM". Formatted by hand so it doesn't
// depend on the Intl support of the JS engine.
function formatClock(secondsFromNow) {
  const d = new Date(Date.now() + Math.max(0, secondsFromNow) * 1000);
  const h = d.getHours();
  const m = d.getMinutes();
  return `${h % 12 || 12}:${m < 10 ? "0" : ""}${m} ${h < 12 ? "AM" : "PM"}`;
}
const CARDINALS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
function cardinal(deg) {
  return CARDINALS[Math.round(deg / 45) % 8];
}

// Pick the quickest option; if the user chose a toll-free route, stay toll-free.
function pickBest(list, preferTollFree) {
  let pool = list;
  if (preferTollFree) {
    const tollFree = list.filter((r) => r.avoidsTolls);
    if (tollFree.length) pool = tollFree;
  }
  return pool.reduce((a, b) => (b.durationSeconds < a.durationSeconds ? b : a));
}

// Does `candidate` follow a genuinely different road from `base`? Samples a few
// points along the candidate and checks how far they are from the base line.
function followsDifferentRoad(candidate, base) {
  const pts = candidate.points;
  if (pts.length < 5) return false;
  let maxDist = 0;
  for (const f of [0.2, 0.4, 0.6, 0.8]) {
    const p = pts[Math.floor(pts.length * f)];
    maxDist = Math.max(maxDist, nearestPointOnRoute(p, base.points).distanceMeters);
  }
  return maxDist > 100;
}

export default function NavigationScreen({ route, navigation }) {
  // Keeps the screen awake while navigating; released automatically on exit.
  useKeepAwake();

  const { destination, mode } = route.params;
  const stops = route.params.waypoints || EMPTY;

  const [routes, setRoutes] = useState(route.params.routes || []);
  const [activeRoute, setActiveRoute] = useState(
    route.params.routes?.find((r) => r.id === route.params.selectedId) || route.params.routes?.[0]
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [remainingMeters, setRemainingMeters] = useState(activeRoute?.distanceMeters || 0);
  const [remainingSeconds, setRemainingSeconds] = useState(activeRoute?.durationSeconds || 0);
  const [traveledMeters, setTraveledMeters] = useState(0);
  const [recalculating, setRecalculating] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [showAlternates, setShowAlternates] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [heading, setHeading] = useState(null); // smoothed, degrees; null until known
  const [following, setFollowing] = useState(true);
  const [trafficLayerOn, setTrafficLayerOn] = useState(false);
  const [visitedStops, setVisitedStops] = useState(0); // how many stops are done/skipped
  const [betterRoute, setBetterRoute] = useState(null); // { route, routes, savingSeconds }

  const mapRef = useRef(null);
  const mapReadyRef = useRef(false);
  const watchRef = useRef(null);
  const headingWatchRef = useRef(null);
  const offRouteStrikesRef = useRef(0);
  const wrongWayStrikesRef = useRef(0);
  const announcedRef = useRef(new Set()); // "<step>:far" / "<step>:near" / "<step>:cont" already spoken
  const totalMetersRef = useRef(totalRouteLengthMeters(activeRoute?.points || []));
  const lastPositionRef = useRef(null); // { lat, lng, speed, course, accuracy }
  const deviceHeadingRef = useRef(null);
  const smoothHeadingRef = useRef(null);
  const shownHeadingRef = useRef(null);
  const lastMapHeadingPostRef = useRef({ t: 0, h: null });
  const firstFixDoneRef = useRef(false);
  const visitedStopsRef = useRef(new Set());
  const recalcInFlightRef = useRef(false);
  const lastRerouteAtRef = useRef(0);
  const lastBetterCheckRef = useRef(Date.now());
  const betterCheckInFlightRef = useRef(false);
  const betterSnoozedUntilRef = useRef(0);
  const remainingSecondsRef = useRef(activeRoute?.durationSeconds || 0);

  const remainingStops = () => stops.filter((_, i) => !visitedStopsRef.current.has(i));

  const drawActiveRoute = useCallback(
    (r) => {
      if (!mapReadyRef.current || !r) return;
      mapRef.current?.postMessage(JSON.stringify({ type: "setRoute", points: r.points, mode }));
      mapRef.current?.postMessage(
        JSON.stringify({ type: "setFromTo", from: null, to: destination, mode, waypoints: stops })
      );
    },
    [mode, destination, stops]
  );

  useEffect(() => {
    totalMetersRef.current = totalRouteLengthMeters(activeRoute?.points || []);
    offRouteStrikesRef.current = 0;
    wrongWayStrikesRef.current = 0;
    announcedRef.current = new Set();
    setStepIndex(0);
    setTraveledMeters(0);
    if (activeRoute) {
      setRemainingMeters(activeRoute.distanceMeters);
      setRemainingSeconds(activeRoute.durationSeconds);
      remainingSecondsRef.current = activeRoute.durationSeconds;
    }
    if (mapReadyRef.current) drawActiveRoute(activeRoute);
  }, [activeRoute, drawActiveRoute]);

  const speak = useCallback(
    (text) => {
      if (voiceOn) Speech.speak(text, { language: "en-US" });
    },
    [voiceOn]
  );

  // ---- "You are here" marker + heading -------------------------------------

  const postMyLocation = useCallback((opts = {}) => {
    const p = lastPositionRef.current;
    if (!p) return;
    mapRef.current?.postMessage(
      JSON.stringify({
        type: "showMyLocation",
        lat: p.lat,
        lng: p.lng,
        heading: smoothHeadingRef.current ?? 0,
        nav: true, // large arrow for navigation
        center: !!opts.center,
        zoom: opts.zoom,
      })
    );
  }, []);

  // One place that every heading sample (GPS course or phone compass) goes
  // through: smooths jitter, updates the compass badge, and turns the arrow
  // on the map.
  const applyHeadingSample = useCallback(
    (raw) => {
      if (raw == null || Number.isNaN(raw) || raw < 0) return;
      const prev = smoothHeadingRef.current;
      const next = prev == null ? raw : (prev + angleDiffDegrees(prev, raw) * 0.4 + 360) % 360;
      smoothHeadingRef.current = next;

      const shown = shownHeadingRef.current;
      if (shown == null || Math.abs(angleDiffDegrees(shown, next)) >= 2) {
        shownHeadingRef.current = next;
        setHeading(next);
      }
      const now = Date.now();
      const last = lastMapHeadingPostRef.current;
      if (now - last.t >= 400 && (last.h == null || Math.abs(angleDiffDegrees(last.h, next)) >= 3)) {
        lastMapHeadingPostRef.current = { t: now, h: next };
        postMyLocation({ center: false });
      }
    },
    [postMyLocation]
  );

  // ---- Rerouting -----------------------------------------------------------

  const recalculateFrom = useCallback(
    async (current, { announce = true } = {}) => {
      if (recalcInFlightRef.current) return;
      recalcInFlightRef.current = true;
      setRecalculating(true);
      try {
        const p = lastPositionRef.current;
        const moving = p && p.speed >= MOVING_SPEED_MS && p.course != null;
        const tollFree = !!activeRoute?.avoidsTolls;
        const fresh = await getRoutes(current, destination, mode, {
          avoidTolls: tollFree,
          waypoints: remainingStops(),
          heading: moving ? p.course : null,
        });
        const best = pickBest(fresh, tollFree);
        setRoutes(fresh);
        setActiveRoute(best);
        setBetterRoute(null);
        if (announce) speak("Route updated");
      } catch (e) {
        console.warn("Reroute failed", e?.message);
      } finally {
        lastRerouteAtRef.current = Date.now();
        offRouteStrikesRef.current = 0;
        wrongWayStrikesRef.current = 0;
        recalcInFlightRef.current = false;
        setRecalculating(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeRoute, destination, mode, speak]
  );

  // While still on the route, occasionally ask whether a clearly quicker way
  // exists from where we are now (live traffic changes, or a better road
  // appears after a detour) and offer it instead of silently switching.
  const checkForBetterRoute = useCallback(
    async (current) => {
      if (betterCheckInFlightRef.current || !activeRoute) return;
      betterCheckInFlightRef.current = true;
      try {
        const tollFree = !!activeRoute.avoidsTolls;
        const fresh = await getRoutes(current, destination, mode, {
          avoidTolls: tollFree,
          waypoints: remainingStops(),
        });
        const best = pickBest(fresh, tollFree);
        const saving = remainingSecondsRef.current - best.durationSeconds;
        const needed = Math.max(
          BETTER_ROUTE_MIN_SAVING_S,
          remainingSecondsRef.current * BETTER_ROUTE_MIN_SAVING_RATIO
        );
        if (saving >= needed && followsDifferentRoad(best, activeRoute)) {
          setBetterRoute({ route: best, routes: fresh, savingSeconds: saving });
          speak("A faster route is available");
        }
      } catch (e) {
        // Best-effort only - never disturb navigation because this failed.
      } finally {
        betterCheckInFlightRef.current = false;
      }
    },
    [activeRoute, destination, mode, speak]
  );

  const acceptBetterRoute = () => {
    if (!betterRoute) return;
    setRoutes(betterRoute.routes);
    setActiveRoute(betterRoute.route);
    setBetterRoute(null);
    speak("Switched to the faster route");
  };
  const dismissBetterRoute = useCallback(() => {
    betterSnoozedUntilRef.current = Date.now() + BETTER_ROUTE_SNOOZE_MS;
    setBetterRoute(null);
  }, []);

  useEffect(() => {
    if (!betterRoute) return undefined;
    const t = setTimeout(dismissBetterRoute, BETTER_ROUTE_PROMPT_MS);
    return () => clearTimeout(t);
  }, [betterRoute, dismissBetterRoute]);

  const switchRoute = (r) => {
    setActiveRoute(r);
    setShowAlternates(false);
    speak("Switched route");
  };

  const skipNextStop = () => {
    const idx = stops.findIndex((_, i) => !visitedStopsRef.current.has(i));
    if (idx < 0) return;
    visitedStopsRef.current.add(idx);
    setVisitedStops(visitedStopsRef.current.size);
    const p = lastPositionRef.current;
    if (p) recalculateFrom({ lat: p.lat, lng: p.lng }, { announce: false });
  };

  // ---- GPS updates ---------------------------------------------------------

  const onPositionUpdate = useCallback(
    (loc) => {
      const c = loc.coords;
      const current = [c.latitude, c.longitude];
      const validCourse = c.heading != null && c.heading >= 0;
      lastPositionRef.current = {
        lat: c.latitude,
        lng: c.longitude,
        speed: c.speed != null && c.speed >= 0 ? c.speed : 0,
        course: validCourse ? c.heading : null,
        accuracy: c.accuracy || 0,
      };
      const speed = lastPositionRef.current.speed;

      // Heading: direction of travel when moving, phone compass when slow/stopped.
      if (validCourse && speed >= MOVING_SPEED_MS) applyHeadingSample(c.heading);
      else if (deviceHeadingRef.current != null) applyHeadingSample(deviceHeadingRef.current);
      else if (validCourse) applyHeadingSample(c.heading);

      postMyLocation({
        center: following,
        zoom: firstFixDoneRef.current ? undefined : 17,
      });
      firstFixDoneRef.current = true;

      if (!activeRoute || arrived) return;

      // Intermediate stops: mark reached when within range.
      stops.forEach((s, i) => {
        if (!visitedStopsRef.current.has(i) && haversineMeters(current, [s.lat, s.lng]) < STOP_REACHED_METERS) {
          visitedStopsRef.current.add(i);
          setVisitedStops(visitedStopsRef.current.size);
          speak(`Reached stop ${i + 1}`);
        }
      });

      const stopsLeft = stops.length - visitedStopsRef.current.size;
      const distToDest = haversineMeters(current, [destination.lat, destination.lng]);
      if (distToDest < ARRIVAL_METERS && stopsLeft === 0) {
        setArrived(true);
        speak("You have arrived at your destination");
        return;
      }

      const nearest = nearestPointOnRoute(current, activeRoute.points);
      const threshold = Math.max(OFF_ROUTE_BASE_METERS[mode] || 40, lastPositionRef.current.accuracy * 1.5);
      const now = Date.now();

      // Wrong-way check (vehicles only): moving clearly against the route.
      let wrongWay = false;
      if (mode !== "walking" && validCourse && speed >= 3 && nearest.distanceMeters <= threshold) {
        const pts = activeRoute.points;
        const seg = Math.min(nearest.segmentIndex, pts.length - 2);
        const routeBearing = bearingDegrees(pts[seg], pts[seg + 1]);
        wrongWay = Math.abs(angleDiffDegrees(c.heading, routeBearing)) > 120;
      }
      wrongWayStrikesRef.current = wrongWay ? wrongWayStrikesRef.current + 1 : 0;

      const offRoute = nearest.distanceMeters > threshold;
      if (offRoute) {
        // Maybe the driver simply took one of the other routes we already know.
        const other = routes
          .filter((r) => r.id !== activeRoute.id)
          .map((r) => ({ r, d: nearestPointOnRoute(current, r.points).distanceMeters }))
          .filter((x) => x.d <= threshold * 0.8)
          .sort((a, b) => a.d - b.d)[0];
        if (other) {
          setActiveRoute(other.r);
          offRouteStrikesRef.current = 0;
          speak("Following the alternate route");
          return;
        }
        offRouteStrikesRef.current += 1;
      } else {
        offRouteStrikesRef.current = 0;
      }

      const shouldReroute =
        offRouteStrikesRef.current >= OFF_ROUTE_STRIKES || wrongWayStrikesRef.current >= WRONG_WAY_STRIKES;
      if (shouldReroute && now - lastRerouteAtRef.current > REROUTE_COOLDOWN_MS) {
        recalculateFrom({ lat: c.latitude, lng: c.longitude });
        return;
      }
      if (offRoute) return; // waiting for another reading to confirm

      const traveled = nearest.traveledMeters;
      const total = totalMetersRef.current || activeRoute.distanceMeters;
      const remaining = Math.max(0, total - traveled);
      const remainingSec = Math.max(0, activeRoute.durationSeconds * (remaining / (total || 1)));
      setRemainingMeters(remaining);
      setRemainingSeconds(remainingSec);
      setTraveledMeters(traveled);
      remainingSecondsRef.current = remainingSec;

      // The banner and voice always describe the NEXT maneuver ahead (the
      // first one whose point we haven't passed yet), with the distance to
      // it - not the one just completed.
      const steps = activeRoute.steps || [];
      if (steps.length) {
        let idx = steps.findIndex((st) => st.offsetMeters > traveled + STEP_PASSED_METERS);
        if (idx < 0) idx = steps.length - 1;
        if (idx !== stepIndex) setStepIndex(idx);

        const step = steps[idx];
        const dist = Math.max(0, step.offsetMeters - traveled);
        const prompts = VOICE_PROMPT_METERS[mode] || VOICE_PROMPT_METERS.car;
        const said = announcedRef.current;
        const arrival = isArrivalStep(step.text);
        if (dist <= prompts.near) {
          // Arrival itself is announced by the stop/destination checks above.
          if (!said.has(`${idx}:near`) && !arrival) speak(step.text);
          said.add(`${idx}:near`);
          said.add(`${idx}:far`);
          said.add(`${idx}:cont`);
        } else if (dist <= prompts.far) {
          if (!said.has(`${idx}:far`)) {
            const text = arrival ? step.text.replace(/^you have arrived/i, "you will arrive") : step.text;
            speak(`In ${spokenDistance(dist)}, ${lowerFirst(text)}`);
          }
          said.add(`${idx}:far`);
          said.add(`${idx}:cont`);
        } else if (!said.has(`${idx}:cont`)) {
          // Next maneuver is far off: one "Continue for 2 kilometers" so the
          // driver knows guidance is still running.
          said.add(`${idx}:cont`);
          speak(`Continue for ${spokenDistance(dist)}`);
        }
      }

      // Periodic "is there a quicker way from here?" check.
      if (
        mode !== "walking" &&
        !betterRoute &&
        remainingSec > 180 &&
        now - lastBetterCheckRef.current > BETTER_ROUTE_CHECK_MS &&
        now > betterSnoozedUntilRef.current
      ) {
        lastBetterCheckRef.current = now;
        checkForBetterRoute({ lat: c.latitude, lng: c.longitude });
      }
    },
    [
      activeRoute,
      routes,
      arrived,
      betterRoute,
      destination,
      following,
      mode,
      stops,
      stepIndex,
      applyHeadingSample,
      checkForBetterRoute,
      postMyLocation,
      recalculateFrom,
      speak,
    ]
  );

  // The watchers below start once, so route every fix through a ref that
  // always points at the newest handler (otherwise it would keep using the
  // route/state from the moment navigation started).
  const onPositionUpdateRef = useRef(onPositionUpdate);
  useEffect(() => {
    onPositionUpdateRef.current = onPositionUpdate;
  }, [onPositionUpdate]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Location needed", "Navigation needs location permission.", [
          { text: "OK", onPress: () => navigation.goBack() },
        ]);
        return;
      }
      const gps = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 2000, distanceInterval: 5 },
        (loc) => onPositionUpdateRef.current(loc)
      );
      if (cancelled) gps.remove();
      else watchRef.current = gps;

      // Phone compass (magnetometer). Works when standing still, where GPS
      // has no direction of travel. Optional: if the device has no compass
      // we simply keep using the GPS course.
      try {
        const compass = await Location.watchHeadingAsync((h) => {
          const v = h.trueHeading != null && h.trueHeading >= 0 ? h.trueHeading : h.magHeading;
          if (v == null || v < 0) return;
          deviceHeadingRef.current = v;
          const p = lastPositionRef.current;
          const movingFast = p && p.speed >= MOVING_SPEED_MS && p.course != null;
          if (!movingFast) applyHeadingSample(v);
        });
        if (cancelled) compass.remove();
        else headingWatchRef.current = compass;
      } catch (e) {
        console.warn("Compass unavailable", e?.message);
      }
    })();
    return () => {
      cancelled = true;
      watchRef.current?.remove?.();
      headingWatchRef.current?.remove?.();
      Speech.stop();
    };
  }, [navigation, applyHeadingSample]);

  const onMapMessage = (event) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === "ready") {
        mapReadyRef.current = true;
        drawActiveRoute(activeRoute);
        // Show live traffic on the map by default while navigating when a
        // TomTom key makes it available.
        if (msg.hasTraffic) {
          mapRef.current?.postMessage(JSON.stringify({ type: "setTrafficVisible", visible: true }));
          setTrafficLayerOn(true);
        }
      }
      if (msg.type === "userPanned") setFollowing(false);
    } catch (e) {}
  };

  const shareEta = () => {
    const p = lastPositionRef.current;
    const where = destination?.label || "my destination";
    const lines = [
      `I'm on my way to ${where}. Arriving around ${formatClock(remainingSeconds)} ` +
        `(${formatDuration(remainingSeconds)}, ${formatDistance(remainingMeters)} to go).`,
    ];
    if (p) {
      const lat = p.lat.toFixed(5);
      const lng = p.lng.toFixed(5);
      lines.push(`I'm here now: https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`);
    }
    lines.push("- sent from PhaniBabuMaps");
    Share.share({ message: lines.join("\n") }).catch(() => {});
  };

  const recenter = () => {
    setFollowing(true);
    postMyLocation({ center: true, zoom: 17 });
  };

  const exitNavigation = () => {
    watchRef.current?.remove?.();
    headingWatchRef.current?.remove?.();
    Speech.stop();
    navigation.goBack();
  };

  const currentStep = activeRoute?.steps?.[stepIndex];
  const toNextStepMeters = currentStep ? Math.max(0, currentStep.offsetMeters - traveledMeters) : 0;
  const trafficDelayMin =
    activeRoute?.trafficDelaySeconds > 60 ? Math.round(activeRoute.trafficDelaySeconds / 60) : 0;
  const nextStopIndex = stops.findIndex((_, i) => !visitedStopsRef.current.has(i));
  const nextStop = nextStopIndex >= 0 ? stops[nextStopIndex] : null;
  const compassDeg = heading == null ? 0 : heading;

  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <View style={styles.instructionBanner}>
        {recalculating ? (
          <View style={styles.recalcRow}>
            <ActivityIndicator color="#fff" />
            <Text style={styles.recalcText}>Recalculating route…</Text>
          </View>
        ) : arrived ? (
          <Text style={styles.instructionText}>🏁 You have arrived</Text>
        ) : (
          <>
            <Text style={styles.instructionText} numberOfLines={2}>
              {currentStep ? currentStep.text : "Head toward your destination"}
            </Text>
            <View style={styles.instructionMetaRow}>
              {currentStep && (
                <Text style={styles.instructionMeta}>
                  in {formatDistance(toNextStepMeters)}
                </Text>
              )}
              {trafficDelayMin > 0 && <Text style={styles.trafficNote}>🚦 +{trafficDelayMin} min traffic</Text>}
            </View>
          </>
        )}
      </View>

      <View style={styles.mapWrap}>
        <MapWebView ref={mapRef} style={{ flex: 1 }} onMessage={onMapMessage} />

        <TouchableOpacity style={styles.exitBtn} onPress={exitNavigation}>
          <Text style={styles.exitBtnText}>✕ Exit</Text>
        </TouchableOpacity>
        {routes.length > 1 && (
          <TouchableOpacity style={styles.altBtn} onPress={() => setShowAlternates((s) => !s)}>
            <Text style={styles.altBtnText}>🔀 Routes</Text>
          </TouchableOpacity>
        )}

        {/* Right-side stack sits below the map's own layer switcher. */}
        <TouchableOpacity style={styles.voiceBtn} onPress={() => setVoiceOn((v) => !v)}>
          <Text style={styles.voiceBtnIcon}>{voiceOn ? "🔊" : "🔇"}</Text>
        </TouchableOpacity>

        <View style={styles.compassBtn} pointerEvents="none">
          <View style={[styles.compassDial, { transform: [{ rotate: `${-compassDeg}deg` }] }]}>
            <Text style={styles.compassN}>N</Text>
            <View style={styles.needleNorth} />
            <View style={styles.needleSouth} />
          </View>
        </View>
        <View style={styles.compassLabel} pointerEvents="none">
          <Text style={styles.compassLabelText}>
            {heading == null ? "--" : `${Math.round(compassDeg)}° ${cardinal(compassDeg)}`}
          </Text>
        </View>

        {!following && (
          <TouchableOpacity style={styles.recenterBtn} onPress={recenter}>
            <Text style={styles.recenterBtnIcon}>🎯</Text>
          </TouchableOpacity>
        )}

        {trafficLayerOn && (
          <View style={styles.trafficBadge} pointerEvents="none">
            <Text style={styles.trafficBadgeText}>🚦 Live traffic</Text>
          </View>
        )}
      </View>

      {betterRoute && (
        <View style={styles.betterBar}>
          <View style={{ flex: 1 }}>
            <Text style={styles.betterTitle}>Faster route available</Text>
            <Text style={styles.betterSub}>
              Saves about {Math.max(1, Math.round(betterRoute.savingSeconds / 60))} min
            </Text>
          </View>
          <TouchableOpacity style={styles.betterSwitch} onPress={acceptBetterRoute}>
            <Text style={styles.betterSwitchText}>Switch</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.betterDismiss} onPress={dismissBetterRoute}>
            <Text style={styles.betterDismissText}>Keep</Text>
          </TouchableOpacity>
        </View>
      )}

      {nextStop && !arrived && (
        <View style={styles.stopBar}>
          <Text style={styles.stopBarText} numberOfLines={1}>
            🟠 Stop {nextStopIndex + 1} of {stops.length}: {nextStop.label}
          </Text>
          <TouchableOpacity onPress={skipNextStop}>
            <Text style={styles.stopSkip}>Skip</Text>
          </TouchableOpacity>
        </View>
      )}

      {showAlternates && (
        <View style={styles.alternatesBar}>
          <FlatList
            horizontal
            data={routes}
            keyExtractor={(r) => r.id}
            contentContainerStyle={{ paddingHorizontal: 10 }}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[styles.altCard, item.id === activeRoute?.id && styles.altCardActive]}
                onPress={() => switchRoute(item)}
              >
                <Text style={styles.altCardLabel}>{item.label}</Text>
                <Text style={styles.altCardMeta}>
                  {formatDuration(item.durationSeconds)} · {(item.distanceMeters / 1000).toFixed(1)} km
                </Text>
              </TouchableOpacity>
            )}
          />
        </View>
      )}

      <View style={styles.bottomBar}>
        <View>
          <Text style={styles.etaText}>{formatDuration(remainingSeconds)}</Text>
          <Text style={styles.etaSub}>
            {formatDistance(remainingMeters)} · arrive {formatClock(remainingSeconds)}
          </Text>
        </View>
        {arrived ? (
          <TouchableOpacity style={styles.doneBtn} onPress={exitNavigation}>
            <Text style={styles.doneBtnText}>Done</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={styles.shareBtn} onPress={shareEta}>
            <Text style={styles.shareBtnText}>📤 Share ETA</Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0F5F82" },
  instructionBanner: { backgroundColor: "#0F5F82", paddingHorizontal: 18, paddingVertical: 14 },
  instructionText: { color: "#fff", fontSize: 19, fontWeight: "800" },
  instructionMetaRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 2 },
  instructionMeta: { color: "#CFE3EA", fontSize: 13 },
  trafficNote: { color: "#FFCD3C", fontSize: 12, fontWeight: "700" },
  recalcRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  recalcText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  mapWrap: { flex: 1, position: "relative" },

  exitBtn: {
    position: "absolute", top: 10, left: 10, backgroundColor: "#fff",
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, elevation: 4,
  },
  exitBtnText: { color: "#D64545", fontWeight: "800", fontSize: 12 },
  altBtn: {
    position: "absolute", top: 54, left: 10, backgroundColor: "#fff",
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, elevation: 4,
  },
  altBtnText: { color: "#0F5F82", fontWeight: "800", fontSize: 12 },

  voiceBtn: {
    position: "absolute", top: 54, right: 10, backgroundColor: "#fff",
    width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", elevation: 4,
  },
  voiceBtnIcon: { fontSize: 16 },

  // Compass: a dial that turns opposite to the heading so the red needle
  // always points to north.
  compassBtn: {
    position: "absolute", top: 100, right: 6, backgroundColor: "#fff",
    width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", elevation: 4,
  },
  compassDial: { width: 42, height: 42, alignItems: "center" },
  compassN: { fontSize: 8, fontWeight: "900", color: "#D64545", height: 10, lineHeight: 10 },
  needleNorth: {
    width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderBottomWidth: 14,
    borderLeftColor: "transparent", borderRightColor: "transparent", borderBottomColor: "#D64545",
  },
  needleSouth: {
    width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderTopWidth: 14,
    borderLeftColor: "transparent", borderRightColor: "transparent", borderTopColor: "#9AA5AA",
  },
  compassLabel: {
    position: "absolute", top: 150, right: 6, backgroundColor: "rgba(15,95,130,0.92)",
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8,
  },
  compassLabelText: { color: "#fff", fontSize: 9, fontWeight: "800" },

  recenterBtn: {
    position: "absolute", bottom: 14, right: 10, backgroundColor: "#fff",
    width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center",
    elevation: 4, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 4, shadowOffset: { width: 0, height: 2 },
  },
  recenterBtnIcon: { fontSize: 18 },
  trafficBadge: {
    position: "absolute", bottom: 14, left: 70, backgroundColor: "rgba(15,95,130,0.9)",
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12,
  },
  trafficBadgeText: { color: "#fff", fontSize: 10, fontWeight: "700" },

  betterBar: {
    backgroundColor: "#FFF6DA", flexDirection: "row", alignItems: "center", gap: 8,
    paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: "#F0DFA6",
  },
  betterTitle: { fontSize: 13, fontWeight: "800", color: "#7A5A00" },
  betterSub: { fontSize: 11, color: "#7A5A00" },
  betterSwitch: { backgroundColor: "#0A847A", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  betterSwitchText: { color: "#fff", fontWeight: "800", fontSize: 12 },
  betterDismiss: { paddingHorizontal: 10, paddingVertical: 8 },
  betterDismissText: { color: "#7A5A00", fontWeight: "700", fontSize: 12 },

  stopBar: {
    backgroundColor: "#FFF1DC", flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 14, paddingVertical: 8, borderTopWidth: 1, borderTopColor: "#F3D9AE",
  },
  stopBarText: { flex: 1, fontSize: 12, fontWeight: "700", color: "#8A5200" },
  stopSkip: { color: "#D64545", fontWeight: "800", fontSize: 12, paddingLeft: 12 },

  alternatesBar: { backgroundColor: "#fff", paddingVertical: 8, borderTopWidth: 1, borderTopColor: "#eee" },
  altCard: {
    backgroundColor: "#F4F7F8", borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12,
    marginRight: 8, minWidth: 120, borderWidth: 1.5, borderColor: "#EEF3F5",
  },
  altCardActive: { borderColor: "#0A847A", backgroundColor: "#EAF3F2" },
  altCardLabel: { fontSize: 12, fontWeight: "800", color: "#0F5F82" },
  altCardMeta: { fontSize: 11, color: "#555", marginTop: 2 },
  bottomBar: {
    backgroundColor: "#fff", flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 18, paddingVertical: 14,
  },
  etaText: { fontSize: 20, fontWeight: "800", color: "#0A847A" },
  etaSub: { fontSize: 12, color: "#777" },
  doneBtn: { backgroundColor: "#0A847A", paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  doneBtnText: { color: "#fff", fontWeight: "800" },
  shareBtn: { backgroundColor: "#EAF3F2", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
  shareBtnText: { color: "#0A847A", fontWeight: "800", fontSize: 13 },
});
