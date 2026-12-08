import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Platform,
  KeyboardAvoidingView,
  Switch,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import MapWebView from "../components/MapWebView";
import { searchPlaces, reverseGeocode, TRAVEL_MODES } from "../services/geocoding";
import { getRoutes } from "../services/routingProviders";
import {
  addFavorite,
  getFrequentPlaces,
  recordPlaceUsage,
} from "../services/placesStorage";
import { getCurrentLocationOnce } from "../services/locationSharing";
import { subscribeToCircleMembers } from "../services/firebase";
import { TOMTOM_API_KEY } from "../services/mapProvidersConfig";

const FIELD_FROM = "from";
const FIELD_TO = "to";
const MAX_STOPS = 3; // intermediate stops between From and To
const stopField = (id) => `stop:${id}`;

const MODE_TABS = [
  { key: TRAVEL_MODES.WALKING, label: "🚶 Walk" },
  { key: TRAVEL_MODES.TWO_WHEELER, label: "🛵 2-wheeler" },
  { key: TRAVEL_MODES.CAR, label: "🚗 Car" },
];

function formatDuration(seconds) {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} hr ${mins % 60} min`;
}
// Arrival time if leaving now, e.g. "5:42 PM".
function formatClock(secondsFromNow) {
  const d = new Date(Date.now() + Math.max(0, secondsFromNow) * 1000);
  const h = d.getHours();
  const m = d.getMinutes();
  return `${h % 12 || 12}:${m < 10 ? "0" : ""}${m} ${h < 12 ? "AM" : "PM"}`;
}

export default function HomeMapScreen({ navigation, route }) {
  const mapRef = useRef(null);
  const [from, setFrom] = useState(null); // {label,address,lat,lng}
  const [to, setTo] = useState(null);
  const [fromText, setFromText] = useState("");
  const [toText, setToText] = useState("");
  const [stops, setStops] = useState([]); // [{id, text, place|null}] intermediate stops, in order
  const [activeField, setActiveField] = useState(null);
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [routeOptions, setRouteOptions] = useState([]); // [{id,label,...}]
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [routing, setRouting] = useState(false);
  const [fewOptionsNote, setFewOptionsNote] = useState(false);
  const [avoidTolls, setAvoidTolls] = useState(false);
  const [frequentPlaces, setFrequentPlaces] = useState([]);
  const [mapReady, setMapReady] = useState(false);
  const [travelMode, setTravelMode] = useState(TRAVEL_MODES.CAR);
  const [baseLayer, setBaseLayer] = useState("Street");
  const [layerManuallySet, setLayerManuallySet] = useState(false);
  const [trafficOn, setTrafficOn] = useState(false);
  const [myLocation, setMyLocation] = useState(null); // for search proximity bias

  const searchTimer = useRef(null);
  const searchSeq = useRef(0); // ignores late answers to an older query

  useEffect(() => {
    getFrequentPlaces().then(setFrequentPlaces);
    // Best-effort, silent: just used to bias search results toward the
    // user's area. Failure here should never interrupt anything else.
    getCurrentLocationOnce()
      .then((c) => setMyLocation({ lat: c.latitude, lng: c.longitude }))
      .catch(() => {});
  }, []);

  // Live family member markers - unsubscribes cleanly on unmount so this
  // never re-subscribes on every render (a past bug came from listeners
  // being recreated on every snapshot due to a stale dependency).
  useEffect(() => {
    const unsub = subscribeToCircleMembers((members) => {
      if (!mapRef.current) return;
      const payload = members
        .filter((m) => typeof m.lat === "number" && typeof m.lng === "number" && !m.paused)
        .map((m) => ({
          id: m.id,
          name: m.name,
          lat: m.lat,
          lng: m.lng,
          updatedAt: m.updatedAt?.toMillis?.() ?? (typeof m.updatedAt === "number" ? m.updatedAt : null),
        }));
      mapRef.current.postMessage(JSON.stringify({ type: "syncMembers", members: payload }));
    });
    return unsub;
  }, [mapReady]);

  const runSearch = useCallback(
    (text) => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      const seq = ++searchSeq.current;
      if (!text || text.trim().length < 2) {
        setResults([]);
        setSearching(false);
        return;
      }
      searchTimer.current = setTimeout(async () => {
        setSearching(true);
        try {
          const found = await searchPlaces(text, { near: myLocation });
          // A slow reply for "hyd" must not replace results already shown
          // for "hyderabad central".
          if (seq === searchSeq.current) setResults(found);
        } catch (e) {
          console.warn("search failed", e?.message);
        } finally {
          if (seq === searchSeq.current) setSearching(false);
        }
      }, 350); // debounce so Nominatim isn't hit on every keystroke
    },
    [myLocation]
  );

  const onChangeFromText = (text) => {
    setFromText(text);
    setActiveField(FIELD_FROM);
    runSearch(text);
  };
  const onChangeToText = (text) => {
    setToText(text);
    setActiveField(FIELD_TO);
    runSearch(text);
  };

  const onChangeStopText = (id, text) => {
    // Editing the text invalidates the previously picked place until a new
    // suggestion is chosen.
    setStops((list) => list.map((s) => (s.id === id ? { ...s, text, place: null } : s)));
    setActiveField(stopField(id));
    runSearch(text);
  };

  const addStop = (place = null) => {
    if (stops.length >= MAX_STOPS) {
      Alert.alert("Stop limit", `You can add up to ${MAX_STOPS} stops.`);
      return;
    }
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setStops((list) => [...list, { id, text: place ? place.label : "", place }]);
    setRouteOptions([]);
    setSelectedRouteId(null);
    setFewOptionsNote(false);
    if (!place) setActiveField(stopField(id));
  };

  const removeStop = (id) => {
    setStops((list) => list.filter((s) => s.id !== id));
    setResults([]);
    setActiveField(null);
    clearRoutes();
  };

  // Reordering, like Google's stop editor: any stop can move up/down past
  // its neighbours, and the last stop can move past the destination itself -
  // swapping places with To, so what used to be a waypoint becomes the new
  // destination and the old destination becomes the last stop.
  const swapStopWithDestination = (index) => {
    setStops((list) => {
      const stop = list[index];
      const next = [...list];
      next[index] = { ...stop, text: toText, place: to };
      return next;
    });
    setTo(stops[index].place);
    setToText(stops[index].text);
  };

  const moveStopUp = (index) => {
    if (index === 0) return; // From is fixed as the starting point
    setStops((list) => {
      const next = [...list];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      return next;
    });
    clearRoutes();
  };

  const moveStopDown = (index) => {
    if (index === stops.length - 1) {
      swapStopWithDestination(index);
    } else {
      setStops((list) => {
        const next = [...list];
        [next[index], next[index + 1]] = [next[index + 1], next[index]];
        return next;
      });
    }
    clearRoutes();
  };

  // On the To row: moving "up" means swapping with the last stop, the
  // mirror image of a last stop moving "down" into the destination slot.
  const moveDestinationUp = () => {
    if (stops.length === 0) return;
    swapStopWithDestination(stops.length - 1);
    clearRoutes();
  };

  const applyPlace = useCallback((place, field) => {
    if (typeof field === "string" && field.startsWith("stop:")) {
      const id = field.slice(5);
      setStops((list) => list.map((s) => (s.id === id ? { ...s, text: place.label, place } : s)));
    } else if (field === FIELD_FROM) {
      setFrom(place);
      setFromText(place.label);
    } else {
      setTo(place);
      setToText(place.label);
    }
    setResults([]);
    setActiveField(null);
    setRouteOptions([]);
    setSelectedRouteId(null);
    setFewOptionsNote(false);
    recordPlaceUsage(place).then(() => getFrequentPlaces().then(setFrequentPlaces));
  }, []);

  useEffect(() => {
    if (mapReady) {
      const waypoints = stops.filter((s) => s.place).map((s) => s.place);
      mapRef.current?.postMessage(JSON.stringify({ type: "setFromTo", from, to, mode: travelMode, waypoints }));
    }
  }, [from, to, stops, mapReady, travelMode]);

  // Picking a favorite or frequent place on the Saved Places screen
  // navigates back here with these params - land it wherever the cursor
  // was last (From, a specific stop, or To), the same way typing a search
  // result does. activeField survives the trip to Saved Places and back
  // since this screen stays mounted underneath it, so it still reflects
  // whichever field was focused right before the user left. Only when
  // nothing was focused (e.g. they tapped "Places" without touching a
  // field first) does this fall back to To, the more common target.
  useEffect(() => {
    if (route?.params?.selectedPlace) {
      applyPlace(route.params.selectedPlace, activeField || FIELD_TO);
      navigation.setParams({ selectedPlace: undefined });
    }
  }, [route?.params?.selectedPlace, applyPlace, navigation, activeField]);

  const useCurrentLocationAsFrom = async () => {
    try {
      const coords = await getCurrentLocationOnce();
      const place = await reverseGeocode(coords.latitude, coords.longitude).catch(() => ({
        label: "Current location",
        address: `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`,
        lat: coords.latitude,
        lng: coords.longitude,
      }));
      applyPlace(place, FIELD_FROM);
      mapRef.current?.postMessage(
        JSON.stringify({ type: "centerOn", lat: coords.latitude, lng: coords.longitude, zoom: 15 })
      );
    } catch (e) {
      Alert.alert(
        "Location unavailable",
        "Couldn't get your current location. Check that location permission is granted and GPS/location is turned on."
      );
    }
  };

  /** Locate-me map button - just shows where you are, doesn't touch From/To. */
  const showMyLocationOnMap = async () => {
    try {
      const coords = await getCurrentLocationOnce();
      setMyLocation({ lat: coords.latitude, lng: coords.longitude });
      mapRef.current?.postMessage(
        JSON.stringify({
          type: "showMyLocation",
          lat: coords.latitude,
          lng: coords.longitude,
          center: true,
          zoom: 16,
        })
      );
    } catch (e) {
      Alert.alert(
        "Location unavailable",
        "Couldn't get your current location. Check that location permission is granted and GPS/location is turned on."
      );
    }
  };

  const swapFromTo = () => {
    const oldFrom = from, oldFromText = fromText;
    setFrom(to); setFromText(toText);
    setTo(oldFrom); setToText(oldFromText);
    setStops((list) => [...list].reverse()); // stops are visited in the opposite order now
    setRouteOptions([]);
    setSelectedRouteId(null);
    setFewOptionsNote(false);
  };

  const drawRouteOptions = (routes, selectedId) => {
    mapRef.current?.postMessage(JSON.stringify({ type: "setRouteOptions", routes, selectedId }));
  };

  const fetchRoutes = useCallback(
    async (mode = travelMode, tolls = avoidTolls) => {
      if (!from || !to) {
        Alert.alert("Missing locations", "Pick both a From and a To location first.");
        return;
      }
      const unresolved = stops.filter((s) => !s.place && s.text.trim());
      if (unresolved.length) {
        Alert.alert("Stop not chosen", "Pick a suggestion for each stop you typed, or remove it.");
        return;
      }
      const waypoints = stops.filter((s) => s.place).map((s) => s.place);
      setRouting(true);
      try {
        const routes = await getRoutes(from, to, mode, { avoidTolls: tolls, waypoints });
        setRouteOptions(routes);
        const preferred = routes.find((r) => r.label === "Fastest") || routes[0];
        setSelectedRouteId(preferred.id);
        drawRouteOptions(routes, preferred.id);
        // Only one option AND it came from the free OSRM baseline (no
        // TomTom/OpenRouteService key configured) almost always means there
        // just isn't a free, keyless way to get more alternates or a live-
        // traffic-based time for this trip - not a bug in the app. Surface
        // that plainly instead of leaving it looking broken.
        setFewOptionsNote(routes.length === 1 && routes[0].provider === "osrm" && waypoints.length === 0);
      } catch (e) {
        setRouteOptions([]);
        setSelectedRouteId(null);
        setFewOptionsNote(false);
        mapRef.current?.postMessage(JSON.stringify({ type: "clearRouteOptions" }));
        Alert.alert("Routing failed", e.message || "Couldn't calculate a route. Please try again.");
      } finally {
        setRouting(false);
      }
    },
    [from, to, stops, travelMode, avoidTolls]
  );

  const onSelectMode = (mode) => {
    setTravelMode(mode);
    if (routeOptions.length) fetchRoutes(mode, avoidTolls);
    // Auto-switch to the CyclOSM "Cycle" style for 2-wheeler (shows cycle
    // lanes/paths, useful lane context) and back to Street when leaving it -
    // but never override a layer the user picked by hand via the map button.
    if (!layerManuallySet) {
      const suggested = mode === TRAVEL_MODES.TWO_WHEELER ? "Cycle" : "Street";
      if (suggested !== baseLayer) {
        setBaseLayer(suggested);
        mapRef.current?.postMessage(JSON.stringify({ type: "setBaseLayer", layer: suggested }));
      }
    }
  };

  const onToggleAvoidTolls = (value) => {
    setAvoidTolls(value);
    if (routeOptions.length) fetchRoutes(travelMode, value);
  };

  const onSelectRouteOption = (id) => {
    setSelectedRouteId(id);
    drawRouteOptions(routeOptions, id);
  };

  const clearRoutes = () => {
    setRouteOptions([]);
    setSelectedRouteId(null);
    setFewOptionsNote(false);
    mapRef.current?.postMessage(JSON.stringify({ type: "clearRouteOptions" }));
  };

  const startNavigation = () => {
    const selected = routeOptions.find((r) => r.id === selectedRouteId);
    if (!selected) return;
    // NavigationScreen expects the full route list + which one is selected
    // (so it can offer mid-navigation alternate switching) - passing only a
    // single selected route here was the bug behind "remaining showing 0 min
    // 0 km": NavigationScreen read route.params.routes, which was undefined,
    // so its activeRoute (and therefore distance/duration) started out empty.
    navigation.navigate("Navigation", {
      routes: routeOptions,
      selectedId: selectedRouteId,
      destination: to,
      waypoints: stops.filter((s) => s.place).map((s) => s.place),
      mode: travelMode,
    });
  };

  const resetLocations = () => {
    setFrom(null);
    setTo(null);
    setFromText("");
    setToText("");
    setStops([]);
    setResults([]);
    setActiveField(null);
    clearRoutes();
    mapRef.current?.postMessage(JSON.stringify({ type: "setFromTo", from: null, to: null, mode: travelMode, waypoints: [] }));
  };

  const LAYER_CYCLE = ["Street", "Terrain", "Cycle"];
  const toggleBaseLayer = () => {
    const next = LAYER_CYCLE[(LAYER_CYCLE.indexOf(baseLayer) + 1) % LAYER_CYCLE.length];
    setBaseLayer(next);
    setLayerManuallySet(true);
    mapRef.current?.postMessage(JSON.stringify({ type: "setBaseLayer", layer: next }));
  };
  const LAYER_ICON = { Street: "🗺️ Street", Terrain: "⛰️ Terrain", Cycle: "🚴 Cycle" };

  const toggleTraffic = () => {
    if (!TOMTOM_API_KEY) {
      Alert.alert(
        "Live traffic needs a free key",
        "Add a free TomTom API key to src/services/mapProvidersConfig.js to turn on the live traffic layer. See the README for the 2-minute signup."
      );
      return;
    }
    const next = !trafficOn;
    setTrafficOn(next);
    mapRef.current?.postMessage(JSON.stringify({ type: "setTrafficVisible", visible: next }));
  };

  const saveAsFavorite = async (place) => {
    if (!place) return;
    await addFavorite(place);
    Alert.alert("Saved", `"${place.label}" was added to your favorite places.`);
  };

  const onMapMessage = (event) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === "ready") setMapReady(true);
      if (msg.type === "mapClick") {
        reverseGeocode(msg.lat, msg.lng)
          .catch(() => ({
            label: "Pinned location",
            address: `${msg.lat.toFixed(5)}, ${msg.lng.toFixed(5)}`,
            lat: msg.lat,
            lng: msg.lng,
          }))
          .then((place) => {
            if (activeField) {
              // An input was already focused - tapping the map is the
              // shortcut for "fill that one", so just do it directly.
              applyPlace(place, activeField);
            } else {
              // Nothing focused: point-on-the-map like Google - ask which
              // field this pin should become instead of guessing.
              // Android shows at most three buttons, so there is no explicit
              // Cancel - tapping outside the dialog dismisses it.
              Alert.alert(
                place.label,
                place.address,
                [
                  { text: "Set as From", onPress: () => applyPlace(place, FIELD_FROM) },
                  { text: "Set as To", onPress: () => applyPlace(place, FIELD_TO) },
                  { text: "Add as stop", onPress: () => addStop(place) },
                ],
                { cancelable: true }
              );
            }
          });
      }
    } catch (e) {}
  };

  const renderResults = () => {
    if (!activeField) return null;
    if (searching) {
      return (
        <View style={styles.resultsBox}>
          <ActivityIndicator style={{ padding: 12 }} />
        </View>
      );
    }
    if (results.length === 0) return null;
    return (
      <View style={styles.resultsBox}>
        <FlatList
          keyboardShouldPersistTaps="handled"
          data={results}
          keyExtractor={(item, idx) => `${item.lat},${item.lng},${idx}`}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.resultRow} onPress={() => applyPlace(item, activeField)}>
              <Text style={styles.resultLabel}>{item.label}</Text>
              <Text style={styles.resultAddress} numberOfLines={1}>{item.address}</Text>
            </TouchableOpacity>
          )}
        />
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.header}>
          <Text style={styles.title}>PhaniBabuMaps</Text>
          <TouchableOpacity onPress={() => navigation.navigate("Sharing")}>
            <Text style={styles.headerLink}>Sharing</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => navigation.navigate("SavedPlaces")}>
            <Text style={styles.headerLink}>Places</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.creditLine}>Developed by Subrahmanyam</Text>

        <View style={styles.inputsCard}>
          {(from || to || fromText || toText || stops.length > 0) && (
            <TouchableOpacity style={styles.resetRow} onPress={resetLocations}>
              <Text style={styles.resetBtnText}>✕ Reset From/To</Text>
            </TouchableOpacity>
          )}
          <View style={styles.inputRow}>
            <View style={[styles.dot, { backgroundColor: "#0F5F82" }]} />
            <TextInput
              style={styles.input}
              placeholder="From"
              value={fromText}
              onChangeText={onChangeFromText}
              onFocus={() => setActiveField(FIELD_FROM)}
            />
            <TouchableOpacity style={styles.smallBtn} onPress={useCurrentLocationAsFrom}>
              <Text style={styles.smallBtnText}>Use current</Text>
            </TouchableOpacity>
          </View>
          {stops.map((stop, idx) => (
            <View key={stop.id} style={styles.inputRow}>
              <View style={styles.stopBadge}>
                <Text style={styles.stopBadgeText}>{idx + 1}</Text>
              </View>
              <TextInput
                style={styles.input}
                placeholder={`Stop ${idx + 1}`}
                value={stop.text}
                onChangeText={(t) => onChangeStopText(stop.id, t)}
                onFocus={() => setActiveField(stopField(stop.id))}
              />
              <View style={styles.reorderBtns}>
                <TouchableOpacity
                  style={[styles.reorderBtn, idx === 0 && styles.reorderBtnDisabled]}
                  disabled={idx === 0}
                  onPress={() => moveStopUp(idx)}
                >
                  <Text style={styles.reorderBtnText}>▲</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.reorderBtn} onPress={() => moveStopDown(idx)}>
                  <Text style={styles.reorderBtnText}>▼</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity style={styles.smallBtn} onPress={() => removeStop(stop.id)}>
                <Text style={styles.smallBtnText}>✕</Text>
              </TouchableOpacity>
            </View>
          ))}
          <View style={styles.inputRow}>
            <View style={[styles.dot, { backgroundColor: "#FFCD3C" }]} />
            <TextInput
              style={styles.input}
              placeholder="To"
              value={toText}
              onChangeText={onChangeToText}
              onFocus={() => setActiveField(FIELD_TO)}
            />
            {stops.length > 0 && (
              <TouchableOpacity style={styles.reorderBtn} onPress={moveDestinationUp}>
                <Text style={styles.reorderBtnText}>▲</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.smallBtn} onPress={swapFromTo}>
              <Text style={styles.smallBtnText}>Swap</Text>
            </TouchableOpacity>
          </View>
          {stops.length < MAX_STOPS && (
            <TouchableOpacity style={styles.addStopRow} onPress={() => addStop()}>
              <Text style={styles.addStopText}>＋ Add stop</Text>
            </TouchableOpacity>
          )}
          {renderResults()}
        </View>

        <View style={styles.modeRow}>
          <View style={styles.modeTabs}>
            {MODE_TABS.map((tab) => (
              <TouchableOpacity
                key={tab.key}
                style={[styles.modeTab, travelMode === tab.key && styles.modeTabActive]}
                onPress={() => onSelectMode(tab.key)}
              >
                <Text style={[styles.modeTabText, travelMode === tab.key && styles.modeTabTextActive]}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {travelMode !== TRAVEL_MODES.WALKING && (
            <View style={styles.tollsToggle}>
              <Text style={styles.tollsLabel}>Avoid tolls</Text>
              <Switch value={avoidTolls} onValueChange={onToggleAvoidTolls} />
            </View>
          )}
        </View>
      </KeyboardAvoidingView>

      <View style={styles.mapWrap}>
        <MapWebView ref={mapRef} style={{ flex: 1 }} onMessage={onMapMessage} />
        <View style={styles.layerButtons}>
          <TouchableOpacity style={styles.layerBtn} onPress={toggleBaseLayer}>
            <Text style={styles.layerBtnText}>{LAYER_ICON[baseLayer]}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.layerBtn, trafficOn && styles.layerBtnActive]} onPress={toggleTraffic}>
            <Text style={[styles.layerBtnText, trafficOn && styles.layerBtnTextActive]}>🚦 Traffic</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity style={styles.locateBtn} onPress={showMyLocationOnMap}>
          <Text style={styles.locateBtnIcon}>📍</Text>
        </TouchableOpacity>
      </View>

      {routeOptions.length > 0 && (
        <View style={styles.routeOptionsBar}>
          <FlatList
            horizontal
            showsHorizontalScrollIndicator={false}
            data={routeOptions}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingHorizontal: 10 }}
            renderItem={({ item }) => {
              const selected = item.id === selectedRouteId;
              return (
                <TouchableOpacity
                  style={[styles.routeCard, selected && styles.routeCardSelected]}
                  onPress={() => onSelectRouteOption(item.id)}
                >
                  <Text style={[styles.routeCardLabel, selected && styles.routeCardLabelSelected]}>
                    {item.label}
                  </Text>
                  <Text style={[styles.routeCardMeta, selected && styles.routeCardMetaSelected]}>
                    {formatDuration(item.durationSeconds)} · {(item.distanceMeters / 1000).toFixed(1)} km
                  </Text>
                  <Text style={styles.routeCardArrive}>Arrive {formatClock(item.durationSeconds)}</Text>
                  {item.trafficDelaySeconds > 60 && (
                    <Text style={styles.routeCardDelay}>+{Math.round(item.trafficDelaySeconds / 60)} min traffic</Text>
                  )}
                  {item.approximated && <Text style={styles.routeCardNote}>driving-route estimate</Text>}
                  {!item.approximated && item.estimated && (
                    <Text style={styles.routeCardNote}>estimate, no live traffic</Text>
                  )}
                </TouchableOpacity>
              );
            }}
          />
          {fewOptionsNote && (
            <Text style={styles.fewOptionsHint}>
              Only one free route found, with an estimated (not live) time. Add a free TomTom or
              OpenRouteService key for live traffic and more route choices — see the README.
            </Text>
          )}
        </View>
      )}

      <View style={styles.actionsBar}>
        {routeOptions.length === 0 ? (
          <TouchableOpacity style={styles.primaryBtn} onPress={() => fetchRoutes()} disabled={routing}>
            {routing ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>Show routes</Text>}
          </TouchableOpacity>
        ) : (
          <>
            <TouchableOpacity style={styles.primaryBtn} onPress={startNavigation}>
              <Text style={styles.primaryBtnText}>🧭 Start navigation</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={clearRoutes}>
              <Text style={styles.secondaryBtnText}>Clear</Text>
            </TouchableOpacity>
          </>
        )}
        <TouchableOpacity style={styles.secondaryBtn} onPress={() => saveAsFavorite(to || from)}>
          <Text style={styles.secondaryBtnText}>★ Save</Text>
        </TouchableOpacity>
      </View>

      {frequentPlaces.length > 0 && !activeField && routeOptions.length === 0 && (
        <View style={styles.frequentBar}>
          <FlatList
            horizontal
            showsHorizontalScrollIndicator={false}
            data={frequentPlaces}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.chip}
                onPress={() => applyPlace(item, to ? FIELD_FROM : FIELD_TO)}
              >
                <Text style={styles.chipText} numberOfLines={1}>{item.label}</Text>
              </TouchableOpacity>
            )}
          />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F4F7F8" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
  title: { fontSize: 20, fontWeight: "700", color: "#0F5F82", flex: 1 },
  headerLink: { color: "#0A847A", fontWeight: "600", marginLeft: 16 },
  creditLine: { textAlign: "center", fontSize: 10, color: "#aaa", marginBottom: 4 },
  inputsCard: {
    backgroundColor: "#fff",
    marginHorizontal: 12,
    borderRadius: 14,
    padding: 10,
    elevation: 3,
    shadowColor: "#000",
    shadowOpacity: 0.1,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    position: "relative",
  },
  resetBtn: {
    position: "absolute",
    top: 6,
    right: 6,
    zIndex: 2,
    backgroundColor: "#FBEAEA",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  stopBadge: {
    width: 16, height: 16, borderRadius: 8, backgroundColor: "#E08A00",
    alignItems: "center", justifyContent: "center", marginRight: 6,
  },
  stopBadgeText: { color: "#fff", fontSize: 10, fontWeight: "800" },
  reorderBtns: { flexDirection: "row", marginRight: 4 },
  reorderBtn: {
    paddingHorizontal: 6, paddingVertical: 4, backgroundColor: "#F3F5F6",
    borderRadius: 6, marginLeft: 3,
  },
  reorderBtnDisabled: { opacity: 0.3 },
  reorderBtnText: { color: "#0F5F82", fontSize: 10, fontWeight: "800" },
  addStopRow: { alignSelf: "flex-start", paddingVertical: 4, paddingHorizontal: 2 },
  addStopText: { color: "#0A847A", fontSize: 12, fontWeight: "700" },
  resetRow: { alignSelf: "flex-end", marginBottom: 2 },
  resetBtnText: { color: "#D64545", fontSize: 10, fontWeight: "700" },
  inputRow: { flexDirection: "row", alignItems: "center", paddingVertical: 4 },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 8 },
  input: { flex: 1, fontSize: 15, paddingVertical: 6, color: "#222" },
  smallBtn: { paddingHorizontal: 8, paddingVertical: 4, backgroundColor: "#EAF3F2", borderRadius: 8 },
  smallBtnText: { color: "#0A847A", fontSize: 12, fontWeight: "600" },
  resultsBox: { maxHeight: 220, borderTopWidth: 1, borderTopColor: "#eee", marginTop: 6 },
  resultRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#f0f0f0" },
  resultLabel: { fontSize: 14, fontWeight: "600", color: "#222" },
  resultAddress: { fontSize: 12, color: "#777" },
  modeRow: { flexDirection: "row", alignItems: "center", marginHorizontal: 12, marginTop: 8, gap: 8 },
  modeTabs: {
    flexDirection: "row",
    flex: 1,
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 4,
    elevation: 2,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  modeTab: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 9 },
  modeTabActive: { backgroundColor: "#0F5F82" },
  modeTabText: { fontSize: 12, fontWeight: "700", color: "#0F5F82" },
  modeTabTextActive: { color: "#fff" },
  tollsToggle: { alignItems: "center", backgroundColor: "#fff", borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  tollsLabel: { fontSize: 9, fontWeight: "700", color: "#0F5F82" },
  mapWrap: { flex: 1, marginTop: 8, position: "relative" },
  layerButtons: { position: "absolute", top: 10, left: 10, gap: 6 },
  layerBtn: {
    backgroundColor: "#fff",
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 18,
    elevation: 3,
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  layerBtnActive: { backgroundColor: "#0A847A" },
  layerBtnText: { fontSize: 11, fontWeight: "700", color: "#0F5F82" },
  layerBtnTextActive: { color: "#fff" },
  locateBtn: {
    position: "absolute",
    bottom: 14,
    right: 12,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  locateBtnIcon: { fontSize: 20 },
  routeOptionsBar: { backgroundColor: "#F4F7F8", paddingVertical: 8 },
  routeCard: {
    backgroundColor: "#fff",
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginRight: 8,
    minWidth: 128,
    borderWidth: 1.5,
    borderColor: "#EEF3F5",
  },
  routeCardSelected: { borderColor: "#0A847A", backgroundColor: "#EAF3F2" },
  routeCardLabel: { fontSize: 12, fontWeight: "800", color: "#0F5F82" },
  routeCardLabelSelected: { color: "#0A847A" },
  routeCardMeta: { fontSize: 11, color: "#555", marginTop: 2 },
  routeCardMetaSelected: { color: "#0A847A" },
  routeCardArrive: { fontSize: 10, color: "#777", marginTop: 1 },
  routeCardDelay: { fontSize: 10, color: "#D64545", fontWeight: "700", marginTop: 2 },
  routeCardNote: { fontSize: 9, color: "#999", marginTop: 2, fontStyle: "italic" },
  fewOptionsHint: { fontSize: 10, color: "#888", paddingHorizontal: 14, paddingTop: 6, lineHeight: 14 },
  actionsBar: {
    flexDirection: "row",
    padding: 10,
    gap: 8,
    backgroundColor: "#fff",
    alignItems: "center",
  },
  primaryBtn: {
    backgroundColor: "#0A847A",
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 10,
    flex: 1,
    alignItems: "center",
  },
  primaryBtnText: { color: "#fff", fontWeight: "700" },
  secondaryBtn: {
    backgroundColor: "#EEF3F5",
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  secondaryBtnText: { color: "#0F5F82", fontWeight: "600" },
  frequentBar: { paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#fff" },
  chip: { backgroundColor: "#EAF3F2", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, marginRight: 8, maxWidth: 160 },
  chipText: { color: "#0A847A", fontWeight: "600", fontSize: 12 },
});
