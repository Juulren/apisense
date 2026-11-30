const fs = require("node:fs");
const path = require("node:path");
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
} = require("expo/config-plugins");

// The little icon in Android's status bar must be a white shape on nothing: the
// launcher icon shows there as a blank square. It is the app's box hive
// (src/components/HiveIcon.tsx).
const NAME = "notification_icon";
const PATHS = [
  "M4.2,2.2h15.6c0.5,0 0.9,0.3 1.1,0.7l1.5,3c0.3,0.7 -0.2,1.5 -1,1.5H2.6c-0.8,0 -1.3,-0.8 -1,-1.5l1.5,-3c0.2,-0.4 0.6,-0.7 1.1,-0.7z",
  "M4.5,8.4h15v5.1h-15zM9.5,10.2a0.8,0.8 0,0 0,0 1.6h5a0.8,0.8 0,0 0,0 -1.6z",
  "M4.5,14.5h15v5.3h-15zM7.8,17.4c-0.4,0 -0.8,0.4 -0.8,0.8v0.8h10v-0.8c0,-0.4 -0.4,-0.8 -0.8,-0.8z",
  "M3,19.8h18c0.4,0 0.7,0.3 0.7,0.7s-0.3,0.8 -0.7,0.8H3c-0.4,0 -0.7,-0.4 -0.7,-0.8s0.3,-0.7 0.7,-0.7z",
  "M5.6,21.3h2.2v1.9c0,0.3 -0.2,0.5 -0.5,0.5H6.1c-0.3,0 -0.5,-0.2 -0.5,-0.5zM16.2,21.3h2.2v1.9c0,0.3 -0.2,0.5 -0.5,0.5h-1.2c-0.3,0 -0.5,-0.2 -0.5,-0.5z",
];
const VECTOR = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
${PATHS.map((d) => `  <path android:fillColor="#FFFFFFFF" android:fillType="evenOdd" android:pathData="${d}" />`).join("\n")}
</vector>
`;
// One name for the reminders the phone schedules, another for the alerts Firebase
// shows while the app is closed.
const META = [
  "expo.modules.notifications.default_notification_icon",
  "com.google.firebase.messaging.default_notification_icon",
];

const drawable = (config) =>
  withDangerousMod(config, [
    "android",
    async (mod) => {
      const folder = path.join(mod.modRequest.platformProjectRoot, "app/src/main/res/drawable");
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, `${NAME}.xml`), VECTOR);
      return mod;
    },
  ]);

const manifest = (config) =>
  withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    for (const name of META)
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, name, `@drawable/${NAME}`, "resource");
    return mod;
  });

module.exports = (config) => manifest(drawable(config));
module.exports.VECTOR = VECTOR;
