/**
 * withReleaseSigning
 * -------------------
 * Wires the self-signed keystore committed at /android-keystore/release.keystore
 * into android/app/build.gradle so `gradlew assembleRelease` produces an APK
 * that is already signed and directly installable via adb - no separate
 * manual signing step, and no changing key between CI builds (which would
 * otherwise force every family member to uninstall before each update).
 *
 * Credentials are intentionally NOT secret here: this is a personal/family
 * app sideloaded via adb, never published to a store, so a keystore
 * committed to the repo (matching the project's "no paid services / no
 * store account" approach) is an acceptable, simple tradeoff.
 */
const { withAppBuildGradle } = require("@expo/config-plugins");

const STORE_FILE = "../../android-keystore/release.keystore";
const STORE_PASSWORD = "phanibabu123";
const KEY_ALIAS = "phanibabumaps";
const KEY_PASSWORD = "phanibabu123";

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (config) => {
    if (config.modResults.language !== "groovy") return config;
    let contents = config.modResults.contents;

    const signingConfigBlock = `
    release {
        storeFile file('${STORE_FILE}')
        storePassword '${STORE_PASSWORD}'
        keyAlias '${KEY_ALIAS}'
        keyPassword '${KEY_PASSWORD}'
    }`;

    if (contents.includes("signingConfigs {")) {
      // Add (or leave alone if already present) a release block inside the
      // existing signingConfigs { ... } group.
      if (!contents.includes("storeFile file('../../android-keystore/release.keystore')")) {
        contents = contents.replace(
          /signingConfigs\s*{/,
          `signingConfigs {${signingConfigBlock}`
        );
      }
    } else {
      contents = contents.replace(
        /android\s*{/,
        `android {\n    signingConfigs {${signingConfigBlock}\n    }`
      );
    }

    // Point the release buildType at our signing config.
    contents = contents.replace(
      /buildTypes\s*{\s*release\s*{([^}]*)}/,
      (match, inner) => {
        if (inner.includes("signingConfig")) {
          return match.replace(/signingConfig\s+signingConfigs\.\w+/, "signingConfig signingConfigs.release");
        }
        return `buildTypes {\n        release {\n            signingConfig signingConfigs.release${inner}}`;
      }
    );

    config.modResults.contents = contents;
    return config;
  });
};
