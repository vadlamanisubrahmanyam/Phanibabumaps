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

export default function SavedPlacesScreen({ navigation }) {
  const [favorites, setFavorites] = useState([]);
  const [frequent, setFrequent] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [editingText, setEditingText] = useState("");

  const load = useCallback(() => {
    getFavorites().then(setFavorites);
    getFrequentPlaces().then(setFrequent);
  }, []);

  useFocusEffect(load);

  // Tapping a saved/frequent place sends it straight back to the map as the
  // destination - the same "pick a place, go there" flow Google Maps uses,
  // rather than requiring a separate "use this" step.
  const selectPlace = (item) => {
    // Which field it lands in (From, a stop, or To) is decided on the Home
    // screen based on whichever field was last focused there - this just
    // hands the place back.
    navigation.navigate("Home", { selectedPlace: item });
  };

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
      <Text style={styles.emptyText}>
        Tap a place to add it wherever you were last editing on the map (From, a stop, or To) -
        defaults to To if nothing was focused.
      </Text>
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
              <TouchableOpacity style={{ flex: 1 }} onPress={() => selectPlace(item)}>
                <Text style={styles.rowLabel}>{item.label}</Text>
                <Text style={styles.rowAddress} numberOfLines={1}>{item.address}</Text>
              </TouchableOpacity>
            )}
            {editingId !== item.id && (
              <TouchableOpacity onPress={() => startRename(item)} style={styles.editBtn}>
                <Text style={styles.editBtnText}>✎</Text>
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
      <Text style={styles.emptyText}>Learned automatically from places you search or pin - tap one to add it wherever you were last editing.</Text>
      <FlatList
        data={frequent}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <TouchableOpacity style={{ flex: 1 }} onPress={() => selectPlace(item)}>
              <Text style={styles.rowLabel}>{item.label}</Text>
              <Text style={styles.rowAddress} numberOfLines={1}>{item.address}</Text>
            </TouchableOpacity>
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
  editBtn: { paddingHorizontal: 8, paddingVertical: 6 },
  editBtnText: { color: "#0A847A", fontSize: 15 },
  removeBtn: { paddingHorizontal: 6, paddingVertical: 6 },
  removeBtnText: { color: "#D64545", fontWeight: "600", fontSize: 12 },
  useCount: { color: "#0A847A", fontWeight: "700" },
  divider: { height: 1, backgroundColor: "#eee", marginVertical: 8 },
});
