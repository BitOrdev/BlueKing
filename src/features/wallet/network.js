// EIP-3326 and EIP-3085. Never send a transaction or signature for a mode change.
// Only these fixed network definitions can be passed to the wallet.
import { PUBLIC_CONFIG } from "../../config/public.js";
const network = (mode, chainName) =>
  Object.freeze({
    chainId: "0x" + PUBLIC_CONFIG[mode].chainId.toString(16),
    chainName,
    rpcUrl: PUBLIC_CONFIG[mode].rpcUrl,
    explorer: PUBLIC_CONFIG[mode].explorer,
  });
const CHAINS = Object.freeze({
  mainnet: network("mainnet", "Base Mainnet"),
  testnet: network("testnet", "Base Sepolia"),
});
export function networkForMode(mode) {
  return Object.hasOwn(CHAINS, mode) ? CHAINS[mode] : null;
}
export function canonicalChainId(value) {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) return null;
    return "0x" + BigInt(value).toString(16);
  } catch {
    return null;
  }
}
export const walletErrorCode = (e) =>
  Number(e?.data?.originalError?.code ?? e?.code);
export function networkRequestError(e) {
  const code = walletErrorCode(e);
  return code === 4001
    ? "Network request declined in your wallet."
    : code === -32002
      ? "A request is already waiting in your wallet. Open it to continue."
      : e?.message || "Unable to confirm the requested network.";
}
export async function ensureWalletNetwork(provider, mode, onStep = () => {}) {
  const target = networkForMode(mode);
  if (!target) return { chainId: null, changed: false }; // Free Play never asks a wallet to change chains.
  if (typeof provider?.request !== "function")
    throw Error("Connect a wallet first.");
  const read = async () =>
    canonicalChainId(await provider.request({ method: "eth_chainId" }));
  const switchChain = () =>
    provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: target.chainId }],
    });
  const initial = await read();
  if (initial === target.chainId) return { chainId: initial, changed: false };
  onStep("switch", target);
  try {
    await switchChain();
  } catch (error) {
    if (walletErrorCode(error) !== 4902) throw error;
    onStep("add", target);
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: target.chainId,
          chainName: target.chainName,
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: [target.rpcUrl],
          blockExplorerUrls: [target.explorer],
        },
      ],
    });
    // Some wallets switch when adding a chain. Request a switch only if still necessary.
    if ((await read()) !== target.chainId) {
      onStep("switch", target);
      await switchChain();
    }
  }
  const actual = await read();
  if (actual !== target.chainId)
    throw Error("Wallet did not confirm " + target.chainName + ".");
  return { chainId: actual, changed: true };
}
