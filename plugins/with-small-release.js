const { withAppBuildGradle, withGradleProperties } = require("expo/config-plugins");

// A smaller APK for sideloading: R8 removes unused Java and Kotlin, and the native
// libraries travel compressed (they are unpacked when installed). Resource
// shrinking stays off: fonts, the sound and the logo are looked up by name from
// JavaScript, and the shrinker cannot see that use.
const PROPERTIES = {
  "android.enableMinifyInReleaseBuilds": "true",
  "expo.useLegacyPackaging": "true",
};

// The libraries bring their texts in dozens of languages. The app is in Spanish;
// the default (English) resources always stay.
const LOCALES = '        resourceConfigurations += ["es"]\n';

const spanishOnly = (config) =>
  withAppBuildGradle(config, (mod) => {
    if (!mod.modResults.contents.includes(LOCALES))
      mod.modResults.contents = mod.modResults.contents.replace(
        /defaultConfig \{\n/,
        (start) => start + LOCALES,
      );
    return mod;
  });

const smaller = (config) =>
  withGradleProperties(config, (mod) => {
    mod.modResults = mod.modResults.filter(
      (item) => !(item.type === "property" && item.key in PROPERTIES),
    );
    for (const [key, value] of Object.entries(PROPERTIES))
      mod.modResults.push({ type: "property", key, value });
    return mod;
  });

module.exports = (config) => spanishOnly(smaller(config));
