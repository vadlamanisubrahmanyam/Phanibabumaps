// Small, dependency-free geometry helpers used for off-route detection and
// progress tracking during turn-by-turn navigation. Distances are
// approximate (equirectangular projection) which is more than accurate
// enough at the scale of "am I still on this road" / "how far to the next
// turn" - full geodesic math would be overkill here.

const EARTH_RADIUS_M = 6371000;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

export function haversineMeters([lat1, lng1], [lat2, lng2]) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Perpendicular distance (meters, approx) from point p to segment [a,b]. */
function distanceToSegmentMeters(p, a, b) {
  // Local flat-earth projection around `a`, fine for segment lengths of a
  // few hundred meters typical of road links.
  const latRef = toRad(a[0]);
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos(latRef);

  const toXY = ([lat, lng]) => [(lng - a[1]) * mPerDegLng, (lat - a[0]) * mPerDegLat];
  const [px, py] = toXY(p);
  const [bx, by] = toXY(b);

  const segLenSq = bx * bx + by * by;
  let t = segLenSq === 0 ? 0 : (px * bx + py * by) / segLenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = bx * t;
  const cy = by * t;
  const dx = px - cx;
  const dy = py - cy;
  return { distance: Math.sqrt(dx * dx + dy * dy), t };
}

/**
 * Finds the closest point on a polyline to `current`, returning the
 * perpendicular distance, which segment it fell on, and the cumulative
 * distance travelled along the route up to that point - used both for
 * off-route detection and for "distance remaining" during navigation.
 */
export function nearestPointOnRoute(current, points) {
  if (!points || points.length < 2) {
    return { distanceMeters: Infinity, segmentIndex: 0, traveledMeters: 0 };
  }
  let best = { distanceMeters: Infinity, segmentIndex: 0, traveledMeters: 0 };
  let cumulative = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const segLen = haversineMeters(points[i], points[i + 1]);
    const { distance, t } = distanceToSegmentMeters(current, points[i], points[i + 1]);
    if (distance < best.distanceMeters) {
      best = {
        distanceMeters: distance,
        segmentIndex: i,
        traveledMeters: cumulative + t * segLen,
      };
    }
    cumulative += segLen;
  }
  return best;
}

export function totalRouteLengthMeters(points) {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += haversineMeters(points[i], points[i + 1]);
  }
  return total;
}

/** Initial compass bearing (0-360, clockwise from north) from point a to b. */
export function bearingDegrees([lat1, lng1], [lat2, lng2]) {
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dLng = toRad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Signed shortest rotation (-180..180) needed to go from angle a to angle b. */
export function angleDiffDegrees(a, b) {
  return ((b - a + 540) % 360) - 180;
}
