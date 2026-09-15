import React, { useEffect } from "react";
import { StatusBar } from "expo-status-bar";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { SafeAreaProvider } from "react-native-safe-area-context";

import HomeMapScreen from "./src/screens/HomeMapScreen";
import SavedPlacesScreen from "./src/screens/SavedPlacesScreen";
import SharingSettingsScreen from "./src/screens/SharingSettingsScreen";
import NavigationScreen from "./src/screens/NavigationScreen";
import { resumeSharingIfEnabled } from "./src/services/locationSharing";

const Stack = createNativeStackNavigator();

export default function App() {
  useEffect(() => {
    // If the user had sharing turned on last time, make sure the background
    // task is actually (re)registered after a fresh app launch.
    resumeSharingIfEnabled().catch((e) => console.warn("resumeSharingIfEnabled failed", e?.message));
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" backgroundColor="#0F5F82" />
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Home" component={HomeMapScreen} />
          <Stack.Screen
            name="SavedPlaces"
            component={SavedPlacesScreen}
            options={{ headerShown: true, title: "Saved Places" }}
          />
          <Stack.Screen
            name="Sharing"
            component={SharingSettingsScreen}
            options={{ headerShown: true, title: "Family Sharing" }}
          />
          <Stack.Screen
            name="Navigation"
            component={NavigationScreen}
            options={{ headerShown: false, gestureEnabled: false }}
          />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
