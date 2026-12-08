import React, { forwardRef, useMemo } from "react";
import { WebView } from "react-native-webview";
import { TOMTOM_API_KEY } from "../services/mapProvidersConfig";

function buildHtml(tomtomKey) {
  const hasTraffic = Boolean(tomtomKey);
  return `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { height: 100%; margin: 0; padding: 0; background: #eef2f5; }
    .leaflet-control-layers { font-size: 13px; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    // Zoom control moved to bottom-left (Leaflet's default top-left spot
    // collides with the Exit button on the full-screen Navigation view).
    const map = L.map('map', { zoomControl: false }).setView([17.385, 78.4867], 12);
    L.control.zoom({ position: 'bottomleft' }).addTo(map);

    const streetLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    });
    const terrainLayer = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxZoom: 17,
      attribution: '&copy; OpenStreetMap contributors, SRTM | &copy; OpenTopoMap (CC-BY-SA)'
    });
    // CyclOSM - a free, keyless OSM-based style that renders cycle lanes,
    // cycle paths, and surface type more clearly than the standard street
    // style. Used to "customize the map for bike" - auto-suggested when
    // 2-wheeler mode is active (see autoSuggestLayerForMode below), and
    // still manually selectable/overridable from the layers control.
    const cycleLayer = L.tileLayer('https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', {
      maxZoom: 20,
      subdomains: 'abc',
      attribution: '&copy; OpenStreetMap contributors | Style: CyclOSM'
    });
    streetLayer.addTo(map);

    const baseLayers = { 'Street': streetLayer, 'Terrain': terrainLayer, 'Cycle': cycleLayer };
    let overlays = {};

    const HAS_TRAFFIC = ${hasTraffic};
    let trafficLayer = null;
    if (HAS_TRAFFIC) {
      trafficLayer = L.tileLayer(
        'https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${tomtomKey}',
        { maxZoom: 19, opacity: 0.8, attribution: 'Traffic &copy; TomTom' }
      );
      overlays['Live traffic'] = trafficLayer;
    }
    L.control.layers(baseLayers, overlays, { collapsed: true, position: 'topright' }).addTo(map);

    let fromMarker = null, toMarker = null, routeLine = null, myLocationMarker = null;
    let waypointMarkers = [];
    const memberMarkers = {};
    let routeOptionLayers = {};

    function pinIcon(color) {
      return L.divIcon({
        className: '',
        html: '<div style="background:' + color + ';width:18px;height:18px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:2px solid white;box-shadow:0 1px 3px rgba(0,0,0,0.4);"></div>',
        iconSize: [18, 18],
        iconAnchor: [9, 18],
      });
    }

    // Labels come from OSM search results and from family members' own
    // display names in Firestore - never inject them into popups as HTML.
    function esc(text) {
      return String(text == null ? '' : text).replace(/[&<>"']/g, function(c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    function timeAgo(ms) {
      if (!ms) return '';
      const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
      if (s < 60) return 'just now';
      if (s < 3600) return Math.floor(s / 60) + ' min ago';
      if (s < 86400) return Math.floor(s / 3600) + ' h ago';
      return Math.floor(s / 86400) + ' d ago';
    }

    function post(msg) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    }

    const ROUTE_COLORS = { car: '#0A847A', twowheeler: '#7A3FA0', walking: '#D64545' };
    const MODE_EMOJI = { car: '\uD83D\uDE97', twowheeler: '\uD83D\uDEF5', walking: '\uD83D\uDEB6' };

    // Numbered orange circle for each intermediate stop.
    function stopIcon(n) {
      return L.divIcon({
        className: '',
        html: '<div style="background:#E08A00;color:#fff;width:22px;height:22px;border-radius:50%;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,0.45);font:700 12px/18px sans-serif;text-align:center;">' + n + '</div>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
    }

    function setFromTo(from, to, mode, waypoints) {
      if (fromMarker) { map.removeLayer(fromMarker); fromMarker = null; }
      if (toMarker) { map.removeLayer(toMarker); toMarker = null; }
      waypointMarkers.forEach(function(m) { map.removeLayer(m); });
      waypointMarkers = [];
      const bounds = [];
      (waypoints || []).forEach(function(w, i) {
        if (!w) return;
        waypointMarkers.push(L.marker([w.lat, w.lng], { icon: stopIcon(i + 1) }).addTo(map)
          .bindPopup('Stop ' + (i + 1) + ': ' + esc(w.label)));
        bounds.push([w.lat, w.lng]);
      });
      if (from) {
        fromMarker = L.marker([from.lat, from.lng], { icon: pinIcon('#0F5F82') }).addTo(map)
          .bindPopup(esc(from.label || 'From'));
        bounds.push([from.lat, from.lng]);
      }
      if (to) {
        // Destination pin picks up the mode's color (and a matching emoji in
        // its popup) so it visually matches the selected route - a small but
        // deliberate bit of "customize the map for bike/walking".
        const color = mode ? (ROUTE_COLORS[mode] || '#FFCD3C') : '#FFCD3C';
        const emoji = mode ? (MODE_EMOJI[mode] || '') : '';
        toMarker = L.marker([to.lat, to.lng], { icon: pinIcon(color) }).addTo(map)
          .bindPopup((emoji ? emoji + ' ' : '') + esc(to.label || 'To'));
        bounds.push([to.lat, to.lng]);
      }
      if (bounds.length >= 2) map.fitBounds(bounds, { padding: [60, 60] });
      else if (bounds.length === 1) map.setView(bounds[0], 15);
    }

    function setRoute(points, mode) {
      if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
      if (points && points.length > 1) {
        const color = ROUTE_COLORS[mode] || '#0A847A';
        // Walking: fine dotted line (footpath feel). 2-wheeler: dash-dot, to
        // read as distinct from the solid car route at a glance. Car: solid.
        const dashArray = mode === 'walking' ? '1 10' : mode === 'twowheeler' ? '10 6 2 6' : null;
        routeLine = L.polyline(points, { color, weight: 6, opacity: 0.9, dashArray, lineCap: 'round' }).addTo(map);
        map.fitBounds(routeLine.getBounds(), { padding: [60, 60] });
      }
    }

    function clearRoute() {
      if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    }

    // Multiple candidate routes shown at once (Fastest / No tolls / Alternate)
    // before the user picks one - the chosen one is drawn bold, the rest dim.
    function clearRouteOptions() {
      Object.values(routeOptionLayers).forEach(l => map.removeLayer(l));
      routeOptionLayers = {};
    }

    function setRouteOptions(routes, selectedId) {
      clearRouteOptions();
      let allPoints = [];
      // Draw unselected first so the selected route renders on top.
      routes.filter(r => r.id !== selectedId).forEach(r => {
        const line = L.polyline(r.points, { color: '#9AA5AA', weight: 4, opacity: 0.55, dashArray: '3 9' }).addTo(map);
        routeOptionLayers[r.id] = line;
        allPoints = allPoints.concat(r.points);
      });
      const sel = routes.find(r => r.id === selectedId);
      if (sel) {
        const color = ROUTE_COLORS[sel.mode] || '#0A847A';
        const dashArray = sel.mode === 'walking' ? '1 10' : sel.mode === 'twowheeler' ? '10 6 2 6' : null;
        const line = L.polyline(sel.points, { color, weight: 6, opacity: 0.9, dashArray, lineCap: 'round' }).addTo(map);
        routeOptionLayers[sel.id] = line;
        allPoints = allPoints.concat(sel.points);
      }
      if (allPoints.length > 1) map.fitBounds(L.latLngBounds(allPoints), { padding: [60, 60] });
    }

    // "You are here". On the Home map it is the small blue dot; during
    // navigation (opts.nav) it is a large blue disc with a white heading
    // arrow that rotates with the direction of travel. The marker is updated
    // in place, and the map only changes zoom when a zoom is explicitly
    // requested - so pinching to zoom while following is no longer undone by
    // the next GPS fix.
    function myLocationIcon(opts) {
      if (opts.nav) {
        const h = (opts.heading || opts.heading === 0) ? opts.heading : 0;
        const html = '<div style="width:64px;height:64px;position:relative;">'
          + '<div style="position:absolute;top:0;left:0;width:64px;height:64px;border-radius:50%;background:rgba(26,115,232,0.20);"></div>'
          + '<svg width="64" height="64" viewBox="0 0 64 64" style="position:absolute;top:0;left:0;transform:rotate(' + h + 'deg);filter:drop-shadow(0 2px 3px rgba(0,0,0,0.45));">'
          + '<circle cx="32" cy="32" r="20" fill="#1A73E8" stroke="#ffffff" stroke-width="4"/>'
          + '<path d="M32 12 L43 44 L32 37 L21 44 Z" fill="#ffffff"/></svg></div>';
        return L.divIcon({ className: '', html: html, iconSize: [64, 64], iconAnchor: [32, 32] });
      }
      const html2 = (opts.heading || opts.heading === 0)
        ? '<div style="width:0;height:0;margin:6px;border-left:8px solid transparent;border-right:8px solid transparent;border-bottom:18px solid #1A73E8;transform:rotate(' + opts.heading + 'deg);filter:drop-shadow(0 1px 2px rgba(0,0,0,0.45));"></div>'
        : '<div style="width:16px;height:16px;border-radius:50%;background:#1A73E8;border:3px solid #fff;box-shadow:0 0 0 6px rgba(26,115,232,0.28);"></div>';
      return L.divIcon({ className: '', html: html2, iconSize: [26, 26], iconAnchor: [13, 13] });
    }

    function showMyLocation(lat, lng, opts) {
      opts = opts || {};
      const icon = myLocationIcon(opts);
      if (myLocationMarker) {
        myLocationMarker.setLatLng([lat, lng]);
        myLocationMarker.setIcon(icon);
      } else {
        myLocationMarker = L.marker([lat, lng], { icon: icon, zIndexOffset: 1000 }).addTo(map);
      }
      if (opts.center) map.setView([lat, lng], opts.zoom || map.getZoom());
    }

    function memberPopup(member) {
      const ago = timeAgo(member.updatedAt);
      return '<b>' + esc(member.name || 'Family member') + '</b>'
        + (ago ? '<br><span style="color:#777;font-size:11px;">Updated ' + ago + '</span>' : '');
    }

    function upsertMember(member) {
      const existing = memberMarkers[member.id];
      const latlng = [member.lat, member.lng];
      if (existing) {
        existing.setLatLng(latlng);
        existing.setPopupContent(memberPopup(member));
      } else {
        const m = L.marker(latlng, { icon: pinIcon('#D64545') }).addTo(map)
          .bindPopup(memberPopup(member));
        memberMarkers[member.id] = m;
      }
    }
    function removeMember(id) {
      if (memberMarkers[id]) { map.removeLayer(memberMarkers[id]); delete memberMarkers[id]; }
    }
    function syncMembers(members) {
      const ids = new Set(members.map(m => m.id));
      Object.keys(memberMarkers).forEach(id => { if (!ids.has(id)) removeMember(id); });
      members.forEach(upsertMember);
    }

    function setBaseLayer(name) {
      Object.values(baseLayers).forEach(l => map.removeLayer(l));
      (baseLayers[name] || streetLayer).addTo(map);
    }

    function setTrafficVisible(visible) {
      if (!trafficLayer) { post({ type: 'trafficUnavailable' }); return; }
      if (visible) trafficLayer.addTo(map); else map.removeLayer(trafficLayer);
    }

    map.on('click', function(e) {
      post({ type: 'mapClick', lat: e.latlng.lat, lng: e.latlng.lng });
    });

    // Lets a screen (mainly Navigation) know the user dragged the map away
    // from the "follow my location" view, so it can show a Recenter button
    // instead of fighting the user's pan on every GPS tick.
    map.on('dragstart', function() {
      post({ type: 'userPanned' });
    });

    document.addEventListener('message', handleMessage); // Android
    window.addEventListener('message', handleMessage);   // iOS/dev

    function handleMessage(event) {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'setFromTo') setFromTo(msg.from, msg.to, msg.mode, msg.waypoints);
        if (msg.type === 'setRoute') setRoute(msg.points, msg.mode);
        if (msg.type === 'clearRoute') clearRoute();
        if (msg.type === 'setRouteOptions') setRouteOptions(msg.routes || [], msg.selectedId);
        if (msg.type === 'clearRouteOptions') clearRouteOptions();
        if (msg.type === 'syncMembers') syncMembers(msg.members || []);
        if (msg.type === 'centerOn') map.setView([msg.lat, msg.lng], msg.zoom || 15);
        if (msg.type === 'setBaseLayer') setBaseLayer(msg.layer);
        if (msg.type === 'setTrafficVisible') setTrafficVisible(msg.visible);
        if (msg.type === 'showMyLocation') showMyLocation(msg.lat, msg.lng, { heading: msg.heading, center: msg.center, zoom: msg.zoom, nav: msg.nav });
      } catch (e) {}
    }

    post({ type: 'ready', hasTraffic: HAS_TRAFFIC });
  </script>
</body>
</html>
`;
}

/**
 * Thin wrapper around a Leaflet map running inside a WebView. Talk to it by
 * calling ref.current.postMessage(JSON.stringify({...})) with one of:
 *   { type: 'setFromTo', from, to, mode?, waypoints? }
 *   { type: 'setRoute', points, mode }                          - single active route (navigation)
 *   { type: 'clearRoute' }
 *   { type: 'setRouteOptions', routes: [...], selectedId }      - multi-route preview (route picker)
 *   { type: 'clearRouteOptions' }
 *   { type: 'syncMembers', members: [{id,name,lat,lng,updatedAt?}, ...] }
 *   { type: 'centerOn', lat, lng, zoom }
 *   { type: 'setBaseLayer', layer: 'Street' | 'Terrain' | 'Cycle' }
 *   { type: 'setTrafficVisible', visible }
 *   { type: 'showMyLocation', lat, lng, heading?, center?, zoom?, nav? }  - "you are here" (nav: large arrow)
 *
 * It also SENDS messages up via onMessage, notably:
 *   { type: 'ready', hasTraffic }
 *   { type: 'mapClick', lat, lng }
 *   { type: 'userPanned' }   - user dragged the map (e.g. stop auto-following in navigation)
 *   { type: 'trafficUnavailable' }
 */
const MapWebView = forwardRef(function MapWebView({ onMessage, style }, ref) {
  const source = useMemo(() => ({ html: buildHtml(TOMTOM_API_KEY) }), []);
  return (
    <WebView
      ref={ref}
      originWhitelist={["*"]}
      source={source}
      style={style}
      onMessage={onMessage}
      javaScriptEnabled
      domStorageEnabled
      geolocationEnabled
    />
  );
});

export default MapWebView;
