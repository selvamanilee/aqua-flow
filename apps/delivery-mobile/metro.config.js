// Expo finds the workspace packages on its own; see docs/architecture/monorepo.md.
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);
