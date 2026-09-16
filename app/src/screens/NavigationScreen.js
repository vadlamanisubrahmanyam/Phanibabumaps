import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Alert,
  FlatList,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Location from "expo-location";
import * as Speech from "expo-speech";
import { useKeepAwake } from "expo-keep-awake";
import MapWebView from "../components/MapWebView";
import { getRoutes } from "../services/routingProviders";
import { nearestPointOnRoute, totalRouteLengthMeters } from "../services/navUtils";

const OFF_ROUTE_METERS = { car: 60, twowheeler: 55, walking: 30 };
const OFF_ROUTE_STRIKES = 2; // consecutive bad fixes before we trust it's a real deviation
const ARRIVAL_METERS = 25;
const STEP_LOOKAHEAD_METERS = 15;

function formatDuration(seconds) {
  const mins = Math.max(0, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} hr ${mins % 60} min`;
}
function formatDistance(meters) {
  if (meters < 950) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export default function NavigationScreen({ route, navigation }) {
  // Keeps the screen from auto-locking for as long as this screen is
  // mounted - navigation is useless if the phone sleeps mid-turn. Turns
  // itself back off automatically when the user leaves this screen.
  useKeepAwake();

  const { destination, mode } = route.params;
  const [routes, setRoutes] = useState(route.params.routes || []);
  const [activeRoute, setActiveRoute] = useState(
    route.params.routes?.find((r) => r.id === route.params.selectedId) || route.params.routes?.[0]
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [remainingMeters, setRemainingMeters] = useState(activeRoute?.distanceMeters || 0);
  const [remainingSeconds, setRemainingSeconds] = useState(activeRoute?.durationSeconds || 0);
  const [recalculating, setRecalculating] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [showAlternates, setShowAlternates] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [heading, setHeading] = useState(0);
  const [following, setFollowing] = useState(true); // map auto-recenters on your position
  const [trafficLayerOn, setTrafficLayerOn] = useState(false);

  const mapRef = useRef(null);
  const mapReadyRef = useRef(false);
  const watchRef = useRef(null);
  const offRouteStrikesRef = useRef(0);
  const lastAnnouncedStepRef = useRef(-1);
  const totalMetersRef = useRef(totalRouteLengthMeters(activeRoute?.points || []));
  const lastPositionRef = useRef(null);

  const drawActiveRoute = useCallback((r) => {
    if (!mapReadyRef.current || !r) return;
    mapRef.current?.postMessage(JSON.stringify({ type: "setRoute", points: r.points, mode }));
    mapRef.current?.postMessage(JSON.stringify({ type: "setFromTo", from: null, to: destination, mode }));
  }, [mode, destination]);

  useEffect(() => {
    totalMetersRef.current = totalRouteLengthMeters(activeRoute?.points || []);
    offRouteStrikesRef.current = 0;
    lastAnnouncedStepRef.current = -1;
    setStepIndex(0);
    if (mapReadyRef.current) drawActiveRoute(activeRoute);
  }, [activeRoute, drawActiveRoute]);

  const speak = useCallback((text) => {
    if (voiceOn) Speech.speak(text, { language: "en-US" });
  }, [voiceOn]);

  const switchRoute = (r) => {
    setActiveRoute(r);
    setShowAlternates(false);
    speak("Switched route");
  };

  const recalculateFrom = useCallback(
    async (current) => {
      if (recalculating || !activeRoute) return;
      setRecalculating(true);
      try {
        const fresh = await getRoutes(current, destination, mode, {});
        const best = fresh.find((r) => r.label === "Fastest") || fresh[0];
        setRoutes(fresh);
        setActiveRoute(best);
        speak("Recalculating route");
      } catch (e) {
        console.warn("Reroute failed", e?.message);
      } finally {
        offRouteStrikesRef.current = 0;
        setRecalculating(false);
      }
    },
    [activeRoute, destination, mode, recalculating, speak]
  );

  const onPositionUpdate = useCallback(
    (loc) => {
      const current = [loc.coords.latitude, loc.coords.longitude];
      lastPositionRef.current = current;
      const hdg = loc.coords.heading != null && loc.coords.heading >= 0 ? loc.coords.heading : null;
      if (hdg != null) setHeading(hdg);

      mapRef.current?.postMessage(
        JSON.stringify({
          type: "showMyLocation",
          lat: current[0],
          lng: current[1],
          heading: hdg,
          center: following,
          zoom: 17,
        })
      );

      if (!activeRoute || arrived) return;

      const distToDest = totalRouteLengthMeters([current, [destination.lat, destination.lng]]);
      if (distToDest < ARRIVAL_METERS) {
        setArrived(true);
        speak("You have arrived at your destination");
        return;
      }

      const nearest = nearestPointOnRoute(current, activeRoute.points);
      const threshold = OFF_ROUTE_METERS[mode] || 60;

      if (nearest.distanceMeters > threshold) {
        offRouteStrikesRef.current += 1;
        if (offRouteStrikesRef.current >= OFF_ROUTE_STRIKES) {
          recalculateFrom({ lat: current[0], lng: current[1] });
          return;
        }
      } else {
        offRouteStrikesRef.current = 0;
      }

      const traveled = nearest.traveledMeters;
      const total = totalMetersRef.current || activeRoute.distanceMeters;
      const remaining = Math.max(0, total - traveled);
      setRemainingMeters(remaining);
      setRemainingSeconds(Math.max(0, activeRoute.durationSeconds * (remaining / (total || 1))));

      const steps = activeRoute.steps || [];
      if (steps.length) {
        let idx = 0;
        for (let i = 0; i < steps.length; i++) {
          if (traveled + STEP_LOOKAHEAD_METERS >= steps[i].offsetMeters) idx = i;
        }
        if (idx !== stepIndex) setStepIndex(idx);
        if (idx !== lastAnnouncedStepRef.current) {
          lastAnnouncedStepRef.current = idx;
          speak(steps[idx].text);
        }
      }
    },
    [activeRoute, arrived, destination, following, mode, recalculateFrom, speak, stepIndex]
  );

  // watchPositionAsync is started ONCE (mount only) below, so its callback
  // closure would otherwise go stale as activeRoute/following/etc change
  // (e.g. after an auto-reroute, off-route checks would keep comparing
  // against the OLD route). Routing every GPS fix through a ref that always
  // points at the latest onPositionUpdate avoids that without having to
  // restart the location subscription on every state change.
  const onPositionUpdateRef = useRef(onPositionUpdate);
  useEffect(() => {
    onPositionUpdateRef.current = onPositionUpdate;
  }, [onPositionUpdate]);

  useEffect(() => {
    let sub;
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Location needed", "Navigation needs location permission.", [
          { text: "OK", onPress: () => navigation.goBack() },
        ]);
        return;
      }
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 3000, distanceInterval: 8 },
        (loc) => onPositionUpdateRef.current(loc)
      );
      watchRef.current = sub;
    })();
    return () => {
      watchRef.current?.remove?.();
      Speech.stop();
    };
  }, [navigation]);

  const onMapMessage = (event) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === "ready") {
        mapReadyRef.current = true;
        drawActiveRoute(activeRoute);
        // Show live traffic coloring right on the route by default while
        // navigating, whenever a free TomTom key makes it available - this
        // is the "overlay live traffic on the map" ask; it's just the map's
        // existing traffic layer, switched on automatically for this screen
        // instead of requiring a manual toggle.
        if (msg.hasTraffic) {
          mapRef.current?.postMessage(JSON.stringify({ type: "setTrafficVisible", visible: true }));
          setTrafficLayerOn(true);
        }
      }
      if (msg.type === "userPanned") setFollowing(false);
    } catch (e) {}
  };

  const recenter = () => {
    setFollowing(true);
    if (lastPositionRef.current) {
      mapRef.current?.postMessage(
        JSON.stringify({
          type: "showMyLocation",
          lat: lastPositionRef.current[0],
          lng: lastPositionRef.current[1],
          heading,
          center: true,
          zoom: 17,
        })
      );
    }
  };

  const exitNavigation = () => {
    watchRef.current?.remove?.();
    Speech.stop();
    navigation.goBack();
  };

  const currentStep = activeRoute?.steps?.[stepIndex];
  const traveledSoFar = activeRoute ? activeRoute.distanceMeters - remainingMeters : 0;
  const trafficDelayMin = activeRoute?.trafficDelaySeconds > 60 ? Math.round(activeRoute.trafficDelaySeconds / 60) : 0;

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
                  in {formatDistance(Math.max(0, currentStep.offsetMeters - traveledSoFar))}
                </Text>
              )}
              {trafficDelayMin > 0 && (
                <Text style={styles.trafficNote}>🚦 +{trafficDelayMin} min traffic</Text>
              )}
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

        {/* Right-side stack, positioned below the map's own Street/Terrain/
            Cycle layer control (top-right, drawn inside the WebView) so
            nothing overlaps it. */}
        <TouchableOpacity style={styles.voiceBtn} onPress={() => setVoiceOn((v) => !v)}>
          <Text style={styles.voiceBtnIcon}>{voiceOn ? "🔊" : "🔇"}</Text>
        </TouchableOpacity>
        <View style={styles.compassBtn} pointerEvents="none">
          <Text style={[styles.compassArrow, { transform: [{ rotate: `${-heading}deg` }] }]}>⬆️</Text>
          <Text style={styles.compassLabel}>N</Text>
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
          <Text style={styles.etaSub}>{formatDistance(remainingMeters)} remaining</Text>
        </View>
        {arrived && (
          <TouchableOpacity style={styles.doneBtn} onPress={exitNavigation}>
            <Text style={styles.doneBtnText}>Done</Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0F5F82" },
  instructionBanner: {
    backgroundColor: "#0F5F82",
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  instructionText: { color: "#fff", fontSize: 19, fontWeight: "800" },
  instructionMetaRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 2 },
  instructionMeta: { color: "#CFE3EA", fontSize: 13 },
  trafficNote: { color: "#FFCD3C", fontSize: 12, fontWeight: "700" },
  recalcRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  recalcText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  mapWrap: { flex: 1, position: "relative" },

  // Top-left column: Exit, then Routes stacked below it.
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

  // Top-right column: the map's own layer-switcher renders here too (inside
  // the WebView) - Voice and the compass sit below it, not on top of it.
  voiceBtn: {
    position: "absolute", top: 54, right: 10, backgroundColor: "#fff",
    width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", elevation: 4,
  },
  voiceBtnIcon: { fontSize: 16 },
  compassBtn: {
    position: "absolute", top: 100, right: 10, backgroundColor: "#fff",
    width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", elevation: 4,
  },
  compassArrow: { fontSize: 16, lineHeight: 16 },
  compassLabel: { fontSize: 7, fontWeight: "800", color: "#D64545", marginTop: -2 },

  // Bottom-right: Recenter (Google-style "locate me" target), above the
  // bottom bar. The map's own zoom +/- control renders bottom-left.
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
});
