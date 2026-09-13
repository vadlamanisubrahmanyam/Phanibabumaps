import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  Switch,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  FlatList,
  Linking,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  isSharingEnabled,
  startSharing,
  stopSharing,
} from "../services/locationSharing";
import {
  getDisplayName,
  setDisplayName as saveDisplayName,
  subscribeToCircleMembers,
  getOrCreateMemberId,
} from "../services/firebase";
import { CIRCLE_ID } from "../services/firebaseConfig";

function timeAgo(ts) {
  if (!ts) return "never";
  const seconds = Math.floor((Date.now() - ts) / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

export default function SharingSettingsScreen() {
  const [sharing, setSharing] = useState(false);
  const [name, setName] = useState("");
  const [members, setMembers] = useState([]);
  const [myId, setMyId] = useState(null);

  useEffect(() => {
    isSharingEnabled().then(setSharing);
    getDisplayName().then(setName);
    getOrCreateMemberId().then(setMyId);
    const unsub = subscribeToCircleMembers(setMembers);
    return unsub;
  }, []);

  const onToggleSharing = async (value) => {
    if (value) {
      const result = await startSharing();
      if (!result.granted) {
        setSharing(false);
        Alert.alert(
          "Permission needed",
          "PhaniBabuMaps needs 'Allow all the time' location permission to keep sharing while the app is closed. Please grant it in Settings.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Open Settings", onPress: () => Linking.openSettings() },
          ]
        );
        return;
      }
      setSharing(true);
    } else {
      await stopSharing();
      setSharing(false);
    }
  };

  const onNameBlur = async () => {
    await saveDisplayName(name.trim());
  };

  const openBatteryOptimizationHelp = () => {
    Alert.alert(
      "If sharing stops unexpectedly",
      "Some phones (Xiaomi, Oppo, Vivo, Samsung, etc.) aggressively kill background apps to save battery. If your location stops updating, open your phone's Battery/App settings and set PhaniBabuMaps to 'No restrictions' / disable battery optimization for this app.",
      [
        { text: "OK", style: "cancel" },
        Platform.OS === "android"
          ? { text: "Open App Settings", onPress: () => Linking.openSettings() }
          : null,
      ].filter(Boolean)
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <Text style={styles.title}>Family location sharing</Text>
      <Text style={styles.subtitle}>Circle: {CIRCLE_ID}</Text>

      <View style={styles.card}>
        <Text style={styles.label}>Your name (shown to family)</Text>
        <TextInput
          style={styles.nameInput}
          value={name}
          onChangeText={setName}
          onBlur={onNameBlur}
          placeholder="e.g. Subrahmanyam"
        />
      </View>

      <View style={styles.card}>
        <View style={styles.toggleRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Share my location continuously</Text>
            <Text style={styles.helperText}>
              Keeps sending your location in the background (~every few minutes) so family can see it live.
            </Text>
          </View>
          <Switch value={sharing} onValueChange={onToggleSharing} />
        </View>
      </View>

      <TouchableOpacity onPress={openBatteryOptimizationHelp} style={styles.linkRow}>
        <Text style={styles.linkText}>Sharing keeps stopping on its own? Tap here.</Text>
      </TouchableOpacity>

      <Text style={styles.sectionTitle}>Family circle members</Text>
      <FlatList
        data={members}
        keyExtractor={(m) => m.id}
        ListEmptyComponent={<Text style={styles.helperText}>No one has shared yet.</Text>}
        renderItem={({ item }) => (
          <View style={styles.memberRow}>
            <View style={[styles.statusDot, { backgroundColor: item.paused ? "#bbb" : "#0A847A" }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.memberName}>
                {item.name || "Unnamed"} {item.id === myId ? "(you)" : ""}
              </Text>
              <Text style={styles.memberMeta}>
                {item.paused ? "Sharing paused" : `Updated ${timeAgo(item.updatedAt?.toMillis?.() ?? item.updatedAt)}`}
              </Text>
            </View>
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff", paddingHorizontal: 16 },
  title: { fontSize: 20, fontWeight: "700", color: "#0F5F82", marginTop: 12 },
  subtitle: { fontSize: 12, color: "#888", marginBottom: 12 },
  card: { backgroundColor: "#F7FAFA", borderRadius: 12, padding: 14, marginBottom: 12 },
  label: { fontSize: 14, fontWeight: "600", color: "#222" },
  helperText: { fontSize: 12, color: "#888", marginTop: 4 },
  nameInput: { borderBottomWidth: 1, borderBottomColor: "#0A847A", paddingVertical: 6, marginTop: 6, fontSize: 15 },
  toggleRow: { flexDirection: "row", alignItems: "center" },
  linkRow: { marginBottom: 16 },
  linkText: { color: "#0A847A", fontWeight: "600", fontSize: 13 },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: "#0F5F82", marginBottom: 8 },
  memberRow: { flexDirection: "row", alignItems: "center", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#f0f0f0" },
  statusDot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
  memberName: { fontSize: 14, fontWeight: "600", color: "#222" },
  memberMeta: { fontSize: 11, color: "#888" },
});
