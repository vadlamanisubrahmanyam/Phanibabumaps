import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Alert,
  TextInput,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import {
  getFavorites,
  removeFavorite,
  renameFavorite,
  getFrequentPlaces,
  clearFrequentPlaces,
} from "../services/placesStorage";

export default function SavedPlacesScreen() {
  const [favorites, setFavorites] = useState([]);
  const [frequent, setFrequent] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [editingText, setEditingText] = useState("");

  const load = useCallback(() => {
    getFavorites().then(setFavorites);
    getFrequentPlaces().then(setFrequent);
  }, []);

  useFocusEffect(load);

  const onRemove = (id) => {
    Alert.alert("Remove place", "Remove this from your favorites?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => removeFavorite(id).then(setFavorites),
      },
    ]);
  };

  const startRename = (item) => {
    setEditingId(item.id);
    setEditingText(item.label);
  };

  const commitRename = async () => {
    if (editingId) {
      const next = await renameFavorite(editingId, editingText.trim() || "Untitled");
      setFavorites(next);
    }
    setEditingId(null);
    setEditingText("");
  };

  const onClearFrequent = () => {
    Alert.alert("Clear frequent places", "This clears places the app learned automatically. Favorites are not affected.", [
      { text: "Cancel", style: "cancel" },
      { text: "Clear", style: "destructive", onPress: () => clearFrequentPlaces().then(() => setFrequent([])) },
    ]);
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <Text style={styles.sectionTitle}>★ Favorite places</Text>
      {favorites.length === 0 && <Text style={styles.emptyText}>No favorites saved yet. Save a place from the map screen.</Text>}
      <FlatList
        data={favorites}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.row}>
            {editingId === item.id ? (
              <TextInput
                style={styles.editInput}
                value={editingText}
                onChangeText={setEditingText}
                onSubmitEditing={commitRename}
                onBlur={commitRename}
                autoFocus
              />
            ) : (
              <TouchableOpacity style={{ flex: 1 }} onPress={() => startRename(item)}>
                <Text style={styles.rowLabel}>{item.label}</Text>
                <Text style={styles.rowAddress} numberOfLines={1}>{item.address}</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={() => onRemove(item.id)} style={styles.removeBtn}>
              <Text style={styles.removeBtnText}>Remove</Text>
            </TouchableOpacity>
          </View>
        )}
      />

      <View style={styles.divider} />

      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionTitle}>Frequent places</Text>
        {frequent.length > 0 && (
          <TouchableOpacity onPress={onClearFrequent}>
            <Text style={styles.clearLink}>Clear</Text>
          </TouchableOpacity>
        )}
      </View>
      <Text style={styles.emptyText}>Learned automatically from places you search or pin - no action needed.</Text>
      <FlatList
        data={frequent}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowLabel}>{item.label}</Text>
              <Text style={styles.rowAddress} numberOfLines={1}>{item.address}</Text>
            </View>
            <Text style={styles.useCount}>{item.useCount}×</Text>
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff", paddingHorizontal: 16 },
  sectionTitle: { fontSize: 17, fontWeight: "700", color: "#0F5F82", marginTop: 14, marginBottom: 6 },
  sectionHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  clearLink: { color: "#D64545", fontWeight: "600" },
  emptyText: { color: "#888", fontSize: 12, marginBottom: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#f0f0f0",
  },
  rowLabel: { fontSize: 15, fontWeight: "600", color: "#222" },
  rowAddress: { fontSize: 12, color: "#888" },
  editInput: { flex: 1, fontSize: 15, borderBottomWidth: 1, borderBottomColor: "#0A847A", paddingVertical: 2 },
  removeBtn: { paddingHorizontal: 10, paddingVertical: 6 },
  removeBtnText: { color: "#D64545", fontWeight: "600", fontSize: 12 },
  useCount: { color: "#0A847A", fontWeight: "700" },
  divider: { height: 1, backgroundColor: "#eee", marginVertical: 8 },
});
