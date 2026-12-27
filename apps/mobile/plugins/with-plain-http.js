// Lets the release APK talk to the Nami API over plain http (stage 4 polish).
//
// Why: an Android release build blocks plain-http traffic by default, and the
// Nami API on the PC is http (http://127.0.0.1:8787 over the USB cable with
// "adb reverse", or http://192.168.x.x:8787 on the home Wi-Fi). Without this,
// the APK could not reach it at all. A debug build or Expo Go already allows it.
//
// The trade-off (README "Build the APK at home"): with plain http the
// password, PIN and data are not encrypted on the way. That is fine over the
// cable (it never leaves the phone and the PC), and acceptable only on your
// own home Wi-Fi or hotspot, never on a public or company network.
//
// Uses only the config-plugins that ship with expo (no extra package). Runs
// when you run "npx expo prebuild" (app.json, "plugins").
const { withAndroidManifest } = require('expo/config-plugins');

/** Sets android:usesCleartextTraffic="true" on the <application> of the manifest. */
function allowPlainHttp(androidManifest) {
  const application = androidManifest && androidManifest.manifest && androidManifest.manifest.application && androidManifest.manifest.application[0];
  if (!application) throw new Error('with-plain-http: the AndroidManifest has no <application> element');
  application.$ = { ...(application.$ || {}), 'android:usesCleartextTraffic': 'true' };
  return androidManifest;
}

function withPlainHttp(config) {
  return withAndroidManifest(config, (c) => {
    c.modResults = allowPlainHttp(c.modResults);
    return c;
  });
}

module.exports = withPlainHttp;
module.exports.allowPlainHttp = allowPlainHttp;
