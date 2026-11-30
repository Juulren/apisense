// iPhone only. Expo adds the push entitlement by itself because expo-notifications
// is installed, even though the iPhone build never asks for a push token. A free
// Apple ID cannot sign an app that carries it, so it is taken out. The phone's own
// reminders do not need it. Remove this plugin once there is a paid Apple account
// and push is set up for iPhone.
const { withEntitlementsPlist } = require("expo/config-plugins");

module.exports = (config) =>
  withEntitlementsPlist(config, (mod) => {
    delete mod.modResults["aps-environment"];
    return mod;
  });
