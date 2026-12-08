import { TOMTOM_API_KEY, ORS_API_KEY } from "./mapProvidersConfig";
import { TRAVEL_MODES } from "./geocoding";

const OSRM_BASE = "https://router.project-osrm.org";
const OSRM_FOOT_BASE = "https://routing.openstreetmap.de/routed-foot";
const ORS_BASE = "https://api.openrouteservice.org";
const TOMTOM_BASE = "https://api.tomtom.com/routing/1";

// OSRM and OpenRouteService both compute "free-flow" travel time from road
// speed limits/classes - they have no live-traffic signal at all, which
// tends to read as noticeably optimistic against real driving time in
// typical Indian city traffic. TomTom's duration is left untouched (with
// traffic=true it already reflects live conditions). This multiplier is a
// documented heuristic, not a measurement - it exists so the ETA shown for
// the two non-traffic-aware providers is closer to real-world experience
// instead of a best-case number nobody actually gets. No entry for walking:
// pedestrian pace doesn't have a "traffic" concept to correct for.
//
// Raised again (1.3->1.4 car, 1.15->1.25 2-wheeler) after user feedback that
// even the first correction still read noticeably faster than Google. Be
// aware this is still just a flat heuristic, not real traffic data - the
// only way to get an actually live, Google-comparable number (not just a
// closer guess) is configuring a free TomTom key (see mapProvidersConfig.js),
// which is why routes not sourced from TomTom are now also flagged
// `estimated: true` and labelled as such in the UI (see normalize* below).
const FREE_FLOW_DURATION_MULTIPLIER = {
  [TRAVEL_MODES.CAR]: 1.4,
  [TRAVEL_MODES.TWO_WHEELER]: 1.25,
};

function adjustFreeFlowDuration(seconds, mode) {
  const factor = FREE_FLOW_DURATION_MULTIPLIER[mode];
  return factor ? Math.round(seconds * factor) : seconds;
}

/**
 * A normalized route option looks like:
 * {
 *   id, label,              // e.g. "Fastest", "No tolls", "Alternate 1"
 *   provider,               // 'tomtom' | 'ors' | 'osrm' | 'osrm-foot'
 *   points,                 // [[lat,lng], ...]
 *   distanceMeters, durationSeconds,
 *   durationTypicalSeconds, // no-traffic baseline, TomTom only
 *   trafficDelaySeconds,    // TomTom only, when traffic adds delay
 *   tollsKnown,             // whether this provider can say anything about tolls
 *   avoidsTolls,            // true if this specific route was requested toll-free
 *   steps: [{ text, distanceMeters, offsetMeters, point }],
 *   approximated,           // true = walking request served by a driving route
 * }
 */

async function fetchJsonWithRetry(url, options, retries = 1) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, options);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw lastErr;
}

function haversine([lat1, lng1], [lat2, lng2]) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// ---------------------------------------------------------------------------
// TomTom - best option when a free key is configured: real live-traffic ETAs,
// a genuine motorcycle profile (not an approximation), toll avoidance, and
// alternative routes, all from one provider.
// ---------------------------------------------------------------------------

const TOMTOM_TRAVEL_MODE = {
  [TRAVEL_MODES.CAR]: "car",
  [TRAVEL_MODES.TWO_WHEELER]: "motorcycle",
  [TRAVEL_MODES.WALKING]: "pedestrian",
};

function formatTomTomInstruction(instr) {
  return instr.message || instr.instruction || "Continue";
}

async function tomtomRequest(from, to, mode, { avoid, waypoints = [], heading = null } = {}) {
  const travelMode = TOMTOM_TRAVEL_MODE[mode] || "car";
  const params = new URLSearchParams({
    key: TOMTOM_API_KEY,
    routeType: "fastest",
    travelMode,
    // Alternatives aren't offered for multi-stop trips (providers only
    // support them for a plain A->B route), so stops => a single route.
    maxAlternatives: avoid || waypoints.length ? "0" : "2",
    instructionsType: "text",
    language: "en-US",
    computeTravelTimeFor: "all",
  });
  if (travelMode === "car" || travelMode === "motorcycle") {
    params.set("traffic", "true");
  }
  if (avoid) params.set("avoid", avoid);
  // Direction of travel, so a reroute started while already moving doesn't
  // send you back the way you came (only meaningful for vehicles).
  if (heading != null && travelMode !== "pedestrian") {
    params.set("vehicleHeading", String(Math.round(((heading % 360) + 360) % 360)));
  }

  const stops = [from, ...waypoints, to].map((p) => `${p.lat},${p.lng}`).join(":");
  const url = `${TOMTOM_BASE}/calculateRoute/${stops}/json?${params.toString()}`;
  const data = await fetchJsonWithRetry(url);
  if (!data.routes || data.routes.length === 0) throw new Error("No TomTom route found");
  return data.routes;
}

function normalizeTomTomRoute(route, label, mode, { avoidsTolls = false } = {}) {
  const points = route.legs.flatMap((leg) => leg.points.map((p) => [p.latitude, p.longitude]));
  const steps = (route.guidance?.instructions || []).map((instr) => ({
    text: formatTomTomInstruction(instr),
    offsetMeters: instr.routeOffsetInMeters ?? 0,
    point: instr.point ? [instr.point.latitude, instr.point.longitude] : null,
  }));
  return {
    id: `tomtom-${label}`,
    label,
    provider: "tomtom",
    mode,
    points,
    distanceMeters: route.summary.lengthInMeters,
    durationSeconds: route.summary.travelTimeInSeconds,
    durationTypicalSeconds: route.summary.noTrafficTravelTimeInSeconds ?? null,
    trafficDelaySeconds: route.summary.trafficDelayInSeconds ?? 0,
    tollsKnown: true,
    avoidsTolls,
    steps,
    estimated: false, // traffic=true means this duration reflects live conditions, not a free-flow guess
  };
}

async function getTomTomRoutes(from, to, mode, { avoidTolls, waypoints, heading } = {}) {
  const options = [];
  const plain = await tomtomRequest(from, to, mode, { waypoints, heading });
  plain.forEach((r, i) =>
    options.push(normalizeTomTomRoute(r, i === 0 ? "Fastest" : `Alternate ${i}`, mode))
  );
  if (avoidTolls && mode !== TRAVEL_MODES.WALKING) {
    try {
      const tollFree = await tomtomRequest(from, to, mode, { avoid: "tollRoads", waypoints, heading });
      options.push(normalizeTomTomRoute(tollFree[0], "No tolls", mode, { avoidsTolls: true }));
    } catch (e) {
      // Not fatal - the fastest/alternate options above are still valid.
      console.warn("TomTom toll-free route failed", e?.message);
    }
  }
  return options;
}

// ---------------------------------------------------------------------------
// OpenRouteService - second choice: still supports alternatives and toll
// avoidance for driving, and a real pedestrian profile, but no live traffic
// and no distinct motorcycle profile (falls back to driving-car, like OSRM).
// ---------------------------------------------------------------------------

const ORS_PROFILE = {
  [TRAVEL_MODES.CAR]: "driving-car",
  [TRAVEL_MODES.TWO_WHEELER]: "driving-car",
  [TRAVEL_MODES.WALKING]: "foot-walking",
};

function formatOrsStep(step) {
  return step.instruction || "Continue";
}

async function orsRequest(from, to, mode, { avoidTolls, alternatives, waypoints = [] } = {}) {
  const profile = ORS_PROFILE[mode] || "driving-car";
  const body = {
    coordinates: [from, ...waypoints, to].map((p) => [p.lng, p.lat]),
    instructions: true,
  };
  // ORS only supports alternative routes for exactly two coordinates.
  if (alternatives && profile === "driving-car" && waypoints.length === 0) {
    body.alternative_routes = { target_count: 3, share_factor: 0.6 };
  }
  if (avoidTolls && profile === "driving-car") {
    body.options = { avoid_features: ["tollways"] };
  }
  const url = `${ORS_BASE}/v2/directions/${profile}/geojson`;
  const data = await fetchJsonWithRetry(url, {
    method: "POST",
    headers: { Authorization: ORS_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!data.features || data.features.length === 0) throw new Error("No ORS route found");
  return data.features;
}

function normalizeOrsFeature(feature, label, mode, { avoidsTolls = false, approximated = false } = {}) {
  const points = feature.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  const steps = [];
  let offset = 0;
  (feature.properties.segments || []).forEach((seg) => {
    (seg.steps || []).forEach((step) => {
      const wpIndex = step.way_points?.[0] ?? 0;
      steps.push({ text: formatOrsStep(step), offsetMeters: offset, point: points[wpIndex] || null });
      offset += step.distance;
    });
  });
  return {
    id: `ors-${label}`,
    label,
    provider: "ors",
    mode,
    points,
    distanceMeters: feature.properties.summary.distance,
    durationSeconds: adjustFreeFlowDuration(feature.properties.summary.duration, mode),
    durationTypicalSeconds: null,
    trafficDelaySeconds: 0,
    tollsKnown: mode !== TRAVEL_MODES.WALKING,
    avoidsTolls,
    steps,
    approximated,
    // Driving/2-wheeler durations here are the free-flow heuristic above,
    // not live traffic - flagged so the UI can say so. Walking has no
    // traffic concept, so it's never flagged as an estimate on that basis.
    estimated: mode !== TRAVEL_MODES.WALKING,
  };
}

async function getOrsRoutes(from, to, mode, { avoidTolls, waypoints } = {}) {
  const options = [];
  const plain = await orsRequest(from, to, mode, { alternatives: true, waypoints });
  plain.forEach((f, i) =>
    options.push(normalizeOrsFeature(f, i === 0 ? "Fastest" : `Alternate ${i}`, mode))
  );
  if (avoidTolls && mode !== TRAVEL_MODES.WALKING) {
    try {
      const tollFree = await orsRequest(from, to, mode, { avoidTolls: true, waypoints });
      options.push(normalizeOrsFeature(tollFree[0], "No tolls", mode, { avoidsTolls: true }));
    } catch (e) {
      console.warn("ORS toll-free route failed", e?.message);
    }
  }
  return options;
}

// ---------------------------------------------------------------------------
// OSRM - always-available, keyless baseline. Driving profile only, no toll
// awareness, no live traffic. Used when no API key is configured, and as the
// last-resort fallback if TomTom/ORS both fail (e.g. transient outage), so a
// single flaky provider never fully breaks routing.
// ---------------------------------------------------------------------------

const TURN_WORDS = {
  uturn: "make a U-turn",
  "sharp right": "turn sharp right",
  right: "turn right",
  "slight right": "turn slightly right",
  straight: "continue straight",
  "slight left": "turn slightly left",
  left: "turn left",
  "sharp left": "turn sharp left",
};

function ordinal(n) {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th";
  return `${n}${suffix}`;
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function sideWord(modifier) {
  if (modifier?.includes("left")) return "left";
  if (modifier?.includes("right")) return "right";
  return null;
}

// Turns an OSRM step/maneuver into a readable (and speakable) instruction.
// Keeps the left/right modifier for every maneuver type, says which exit to
// take at roundabouts, and names intermediate stops instead of announcing
// "you have arrived" at each one.
function formatOsrmStep(step, { legIndex = 0, isLastLeg = true } = {}) {
  const { type, modifier, exit } = step.maneuver;
  const onto = step.name ? ` onto ${step.name}` : "";
  const turn = TURN_WORDS[modifier];
  const side = sideWord(modifier);
  switch (type) {
    case "depart":
      return `Head out${onto}`;
    case "arrive":
      return isLastLeg ? "Arrive at your destination" : `Arrive at stop ${legIndex + 1}`;
    case "roundabout":
    case "rotary":
      return exit ? `At the roundabout, take the ${ordinal(exit)} exit${onto}` : `Enter the roundabout${onto}`;
    case "exit roundabout":
    case "exit rotary":
      return `Exit the roundabout${onto}`;
    case "end of road":
      return `At the end of the road, ${turn || "turn"}${onto}`;
    case "fork":
      return `At the fork, ${side ? `keep ${side}` : "continue"}${onto}`;
    case "merge":
      return `Merge${side ? ` ${side}` : ""}${onto}`;
    case "on ramp":
      return `Take the ramp${side ? ` on the ${side}` : ""}${onto}`;
    case "off ramp":
      return `Take the exit${side ? ` on the ${side}` : ""}${onto}`;
    default:
      // "turn", "new name", "continue", "roundabout turn", "notification"...
      return turn && modifier !== "straight" ? `${capitalize(turn)}${onto}` : `Continue${onto}`;
  }
}

async function osrmRequest(from, to, waypoints = [], base = OSRM_BASE) {
  const coords = [from, ...waypoints, to].map((p) => `${p.lng},${p.lat}`).join(";");
  // OSRM can't return alternatives when there are intermediate stops.
  const alternatives = waypoints.length ? "false" : "true";
  const url = `${base}/route/v1/driving/${coords}?alternatives=${alternatives}&steps=true&geometries=geojson&overview=full`;
  const data = await fetchJsonWithRetry(url, undefined, 1);
  if (!data.routes || data.routes.length === 0) throw new Error("No route found");
  return data.routes;
}

function normalizeOsrmRoute(route, label, mode, { approximated = false, provider = "osrm" } = {}) {
  const points = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  const steps = [];
  let offset = 0;
  route.legs.forEach((leg, legIndex) => {
    const isLastLeg = legIndex === route.legs.length - 1;
    leg.steps.forEach((step) => {
      steps.push({
        text: formatOsrmStep(step, { legIndex, isLastLeg }),
        offsetMeters: offset,
        point: step.maneuver.location ? [step.maneuver.location[1], step.maneuver.location[0]] : null,
      });
      offset += step.distance;
    });
  });
  return {
    id: `${provider}-${label}`,
    label,
    provider,
    mode,
    points,
    distanceMeters: route.distance,
    durationSeconds: adjustFreeFlowDuration(route.duration, mode),
    durationTypicalSeconds: null,
    trafficDelaySeconds: 0,
    tollsKnown: false,
    avoidsTolls: null,
    steps,
    approximated,
    estimated: mode !== TRAVEL_MODES.WALKING,
  };
}

async function getOsrmRoutes(from, to, mode, { waypoints } = {}) {
  if (mode === TRAVEL_MODES.WALKING) {
    // The OSRM demo server only has a car profile. FOSSGIS runs a free,
    // keyless OSRM instance with a real pedestrian profile (footpaths,
    // shortcuts, no one-way restrictions), so walking tries that first and
    // only falls back to the driving route if it is unreachable.
    try {
      const walk = await osrmRequest(from, to, waypoints, OSRM_FOOT_BASE);
      return walk.map((r, i) =>
        normalizeOsrmRoute(r, i === 0 ? "Fastest" : `Alternate ${i}`, mode, { provider: "osrm-foot" })
      );
    } catch (e) {
      console.warn("OSRM foot router failed, using driving route", e?.message);
    }
  }
  const approximated = mode === TRAVEL_MODES.WALKING;
  const routes = await osrmRequest(from, to, waypoints);
  return routes.map((r, i) =>
    normalizeOsrmRoute(r, i === 0 ? "Fastest" : `Alternate ${i}`, mode, { approximated })
  );
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Returns an array of route options for the requested mode, trying the
 * most capable configured provider first and automatically falling back
 * to the next one if a provider errors out or is unreachable - this is
 * what prevents one flaky free service from making routing "just fail".
 *
 *   getRoutes(from, to, 'car', { avoidTolls: true })
 *
 * Options:
 *   avoidTolls  - also request a toll-free option (TomTom / ORS only)
 *   waypoints   - ordered intermediate stops [{lat,lng}, ...]; multi-stop
 *                 trips return a single route (no alternates)
 *   heading     - current direction of travel in degrees, used when
 *                 rerouting mid-drive (TomTom only)
 */
export async function getRoutes(
  from,
  to,
  mode = TRAVEL_MODES.CAR,
  { avoidTolls = false, waypoints = [], heading = null } = {}
) {
  const errors = [];

  if (TOMTOM_API_KEY) {
    try {
      const routes = await getTomTomRoutes(from, to, mode, { avoidTolls, waypoints, heading });
      if (routes.length) return routes;
    } catch (e) {
      errors.push(`TomTom: ${e.message}`);
    }
  }

  if (ORS_API_KEY) {
    try {
      const routes = await getOrsRoutes(from, to, mode, { avoidTolls, waypoints });
      if (routes.length) return routes;
    } catch (e) {
      errors.push(`OpenRouteService: ${e.message}`);
    }
  }

  try {
    const routes = await getOsrmRoutes(from, to, mode, { waypoints });
    if (routes.length) return routes;
  } catch (e) {
    errors.push(`OSRM: ${e.message}`);
  }

  throw new Error(
    `Couldn't calculate a route right now (${errors.join("; ") || "no route found"}). Check your connection and try again.`
  );
}

export function estimateHaversineMeters(from, to) {
  return haversine([from.lat, from.lng], [to.lat, to.lng]);
}
