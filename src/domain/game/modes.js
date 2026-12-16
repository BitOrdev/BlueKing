// Matchmaking never falls back to another mode when the selected network is unavailable.
const modes = Object.freeze({
  mainnet: Object.freeze({
    label: "Mainnet",
    network: "Base Mainnet",
    requiresWallet: true,
    practice: false,
    route: "/api/mainnet/match",
    blocked:
      "Mainnet escrow is registered. Real deposits are disabled pending verification and launch approval.",
  }),
  testnet: Object.freeze({
    label: "Testnet",
    network: "Base Sepolia",
    requiresWallet: true,
    practice: false,
    route: "/api/testnet/match",
    blocked: "Testnet escrow deployment is pending. No funds are accepted.",
  }),
  free: Object.freeze({
    label: "Free Play",
    network: "Base",
    requiresWallet: false,
    practice: true,
    route: "/api/match",
    blocked: "",
  }),
});
export function modeState(
  mode,
  testnetEnabled = false,
  mainnetEnabled = false,
) {
  const config = Object.hasOwn(modes, mode) ? modes[mode] : null;
  if (!config) return null;
  return {
    ...config,
    route: mode === "mainnet" && !mainnetEnabled ? null : config.route,
    available:
      mode === "free" ||
      (mode === "testnet" && testnetEnabled) ||
      (mode === "mainnet" && mainnetEnabled),
  };
}
