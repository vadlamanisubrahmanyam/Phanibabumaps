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
    const map = L.map('map', { zoomControl: true }).setView([17.385, 78.4867], 12);

    const streetLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    });

    // Free, keyless terrain tiles (hillshading + contour lines) - the
    // OpenTopoMap project, no API key required. This is the "Terrain" layer,
    // the free-tier equivalent of Google Maps' Terrain view.
    const terrainLayer = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxZoom: 17,
      attribution: '&copy; OpenStreetMap contributors, SRTM | &copy; OpenTopoMap (CC-BY-SA)'
    });

    streetLayer.addTo(map);

    const baseLayers = { 'Street': streetLayer, 'Terrain': terrainLayer };
    let overlays = {};

    const HAS_TRAFFIC = ${hasTraffic};
    let trafficLayer = null;
    if (HAS_TRAFFIC) {
      // Live traffic flow, colored by relative congestion - needs a free
      // TomTom API key (see mapProvidersConfig.js). Only added to the layer
      // control when a key is actually configured.
      trafficLayer = L.tileLayer(
        'https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${tomtomKey}',
        { maxZoom: 19, opacity: 0.8, attribution: 'Traffic &copy; TomTom' }
      );
      overlays['Live traffic'] = trafficLayer;
    }

    const layersControl = L.control.layers(baseLayers, overlays, { collapsed: true, position: 'topright' }).addTo(map);

    let fromMarker = null, toMarker = null, routeLine = null;
    const memberMarkers = {};

    function icon(color) {
      return L.divIcon({
        className: '',
        html: '<div style="background:' + color + ';width:18px;height:18px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:2px solid white;box-shadow:0 1px 3px rgba(0,0,0,0.4);"></div>',
        iconSize: [18, 18],
        iconAnchor: [9, 18],
      });
    }

    function post(msg) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    }

    function setFromTo(from, to) {
      if (fromMarker) { map.removeLayer(fromMarker); fromMarker = null; }
      if (toMarker) { map.removeLayer(toMarker); toMarker = null; }
      const bounds = [];
      if (from) {
        fromMarker = L.marker([from.lat, from.lng], { icon: icon('#0F5F82') }).addTo(map)
          .bindPopup(from.label || 'From');
        bounds.push([from.lat, from.lng]);
      }
      if (to) {
        toMarker = L.marker([to.lat, to.lng], { icon: icon('#FFCD3C') }).addTo(map)
          .bindPopup(to.label || 'To');
        bounds.push([to.lat, to.lng]);
      }
      if (bounds.length === 2) {
        map.fitBounds(bounds, { padding: [60, 60] });
      } else if (bounds.length === 1) {
        map.setView(bounds[0], 15);
      }
    }

    const ROUTE_COLORS = { car: '#0A847A', twowheeler: '#7A3FA0', walking: '#D64545' };

    function setRoute(points, mode) {
      if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
      if (points && points.length > 1) {
        const color = ROUTE_COLORS[mode] || '#0A847A';
        const dashArray = mode === 'walking' ? '2 10' : null;
        routeLine = L.polyline(points, { color, weight: 5, opacity: 0.85, dashArray }).addTo(map);
        map.fitBounds(routeLine.getBounds(), { padding: [60, 60] });
      }
    }

    function clearRoute() {
      if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    }

    function upsertMember(member) {
      const existing = memberMarkers[member.id];
      const latlng = [member.lat, member.lng];
      if (existing) {
        existing.setLatLng(latlng);
        existing.setPopupContent(member.name || 'Family member');
      } else {
        const m = L.marker(latlng, { icon: icon('#D64545') }).addTo(map)
          .bindPopup(member.name || 'Family member');
        memberMarkers[member.id] = m;
      }
    }

    function removeMember(id) {
      if (memberMarkers[id]) {
        map.removeLayer(memberMarkers[id]);
        delete memberMarkers[id];
      }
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
      if (!trafficLayer) {
        post({ type: 'trafficUnavailable' });
        return;
      }
      if (visible) trafficLayer.addTo(map);
      else map.removeLayer(trafficLayer);
    }

    map.on('click', function(e) {
      post({ type: 'mapClick', lat: e.latlng.lat, lng: e.latlng.lng });
    });

    document.addEventListener('message', handleMessage); // Android
    window.addEventListener('message', handleMessage);   // iOS/dev

    function handleMessage(event) {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'setFromTo') setFromTo(msg.from, msg.to);
        if (msg.type === 'setRoute') setRoute(msg.points, msg.mode);
        if (msg.type === 'clearRoute') clearRoute();
        if (msg.type === 'syncMembers') syncMembers(msg.members || []);
        if (msg.type === 'centerOn') map.setView([msg.lat, msg.lng], msg.zoom || 15);
        if (msg.type === 'setBaseLayer') setBaseLayer(msg.layer);
        if (msg.type === 'setTrafficVisible') setTrafficVisible(msg.visible);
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
 *   { type: 'setFromTo', from, to }
 *   { type: 'setRoute', points: [[lat,lng], ...], mode: 'car'|'twowheeler'|'walking' }
 *   { type: 'clearRoute' }
 *   { type: 'syncMembers', members: [{id,name,lat,lng}, ...] }
 *   { type: 'centerOn', lat, lng, zoom }
 *   { type: 'setBaseLayer', layer: 'Street' | 'Terrain' }
 *   { type: 'setTrafficVisible', visible: true|false }
 *
 * The WebView also has a native Leaflet layer-switcher control (top right)
 * for Street/Terrain + the Live traffic overlay, matching the usual
 * Google-Maps-style layers button - the postMessage API above is there for
 * screens that want their own custom toggle UI instead/as well.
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
