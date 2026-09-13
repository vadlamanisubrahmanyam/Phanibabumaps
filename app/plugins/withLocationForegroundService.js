/**
 * withLocationForegroundService
 * ------------------------------
 * A small native config plugin (no custom Kotlin/Java code needed) that:
 *
 *  1. Pins compileSdkVersion/targetSdkVersion to 34 and Kotlin to 1.9.24.
 *     This exact combination is the known-stable one for Expo SDK 51 +
 *     expo-modules-core 1.12.x. Bumping compileSdkVersion to 35 pulls a
 *     newer Kotlin compiler that is incompatible with expo-modules-core
 *     1.12.0 and breaks the release build - so it is pinned here instead
 *     of left to whatever the template scaffolds.
 *
 *  2. Adds RECEIVE_BOOT_COMPLETED so a future phase can restart the
 *     background location task after a phone reboot (Android kills all
 *     background tasks on reboot otherwise).
 *
 *  3. Makes sure the foreground-service-location permission block is
 *     present for Android 10+ (API 29+), required to keep posting
 *     location updates while the app is not in the foreground.
 */
const { withProjectBuildGradle, withAppBuildGradle, withAndroidManifest } = require("@expo/config-plugins");

const KOTLIN_VERSION = "1.9.24";
const COMPILE_SDK = 34;
const TARGET_SDK = 34;

function withPinnedVersions(config) {
  config = withProjectBuildGradle(config, (config) => {
    if (config.modResults.language === "groovy") {
      let contents = config.modResults.contents;
      if (contents.includes("kotlinVersion")) {
        contents = contents.replace(/kotlinVersion\s*=\s*['"][^'"]*['"]/, `kotlinVersion = '${KOTLIN_VERSION}'`);
      } else {
        contents = contents.replace(
          /ext\s*{/,
          `ext {\n        kotlinVersion = '${KOTLIN_VERSION}'`
        );
      }
      config.modResults.contents = contents;
    }
    return config;
  });

  config = withAppBuildGradle(config, (config) => {
    if (config.modResults.language === "groovy") {
      let contents = config.modResults.contents;
      contents = contents.replace(/compileSdkVersion\s+\d+/, `compileSdkVersion ${COMPILE_SDK}`);
      contents = contents.replace(/targetSdkVersion\s+\d+/, `targetSdkVersion ${TARGET_SDK}`);
      config.modResults.contents = contents;
    }
    return config;
  });

  return config;
}

function withExtraManifestBits(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    manifest["uses-permission"] = manifest["uses-permission"] || [];

    const ensurePermission = (name) => {
      const exists = manifest["uses-permission"].some(
        (p) => p.$["android:name"] === name
      );
      if (!exists) {
        manifest["uses-permission"].push({ $: { "android:name": name } });
      }
    };

    ensurePermission("android.permission.RECEIVE_BOOT_COMPLETED");
    ensurePermission("android.permission.FOREGROUND_SERVICE_LOCATION");

    return config;
  });
}

module.exports = function withLocationForegroundService(config) {
  config = withPinnedVersions(config);
  config = withExtraManifestBits(config);
  return config;
};
