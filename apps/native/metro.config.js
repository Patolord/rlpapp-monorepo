const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Prevent Metro from resolving react-native@0.85.x installed as a transitive
// dependency of other workspace packages (e.g. styled-components via Sanity).
config.resolver.blockList = [
  /node_modules\/\.pnpm\/react-native@0\.85\./,
];

// Ensure react-native always resolves from this app's own node_modules first.
config.resolver.extraNodeModules = {
  "react-native": path.resolve(__dirname, "node_modules/react-native"),
};

// O expo-symbols (que vem com o expo-router) embute as 7 fontes do Material Symbols, cerca de 7 MB
// no Android, para as abas nativas. O app não usa essas abas: os ícones são do lucide e do phosphor.
config.resolver.resolveRequest = (context, moduleName, platform) =>
  /\/MaterialSymbols_\w+\.ttf$/.test(moduleName)
    ? { type: "empty" }
    : context.resolveRequest(context, moduleName, platform);

module.exports = config;
