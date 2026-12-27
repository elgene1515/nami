// Metro (the app bundler). Since SDK 52 Expo's default config handles npm
// workspaces by itself: it watches the monorepo root and resolves packages
// from both node_modules folders, so @nami/shared and the single React copy
// (19.3.0, hoisted to the root) are found.
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);
