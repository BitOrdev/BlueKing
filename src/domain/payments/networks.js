import { PUBLIC_CONFIG } from "../../config/public.js";
const TESTNET_ID = PUBLIC_CONFIG.testnet.chainId,
  MAINNET_ID = PUBLIC_CONFIG.mainnet.chainId;
const MAINNET_ESCROW = PUBLIC_CONFIG.mainnet.escrow;
const MAINNET_TOKEN = PUBLIC_CONFIG.mainnet.token;
const TESTNET_TOKEN = PUBLIC_CONFIG.testnet.token;
const PLATFORM_FEE_WALLET = PUBLIC_CONFIG.feeRecipient;
const paidMode = (p) => (p?.mode === "mainnet" ? "mainnet" : "testnet"); // legacy paid rooms are Sepolia
const paymentNetwork = (mode) =>
  mode === "mainnet"
    ? {
        mode,
        chainId: MAINNET_ID,
        token: MAINNET_TOKEN,
        escrow: MAINNET_ESCROW,
        network: "Base Mainnet",
        currency: "USDC",
        explorer: PUBLIC_CONFIG.mainnet.explorer,
      }
    : {
        mode: "testnet",
        chainId: TESTNET_ID,
        token: TESTNET_TOKEN,
        escrow: PUBLIC_CONFIG.testnet.escrow,
        network: "Base Sepolia",
        currency: "tUSDC",
        explorer: PUBLIC_CONFIG.testnet.explorer,
      };

export {
  TESTNET_ID,
  MAINNET_ID,
  MAINNET_ESCROW,
  MAINNET_TOKEN,
  TESTNET_TOKEN,
  PLATFORM_FEE_WALLET,
  paidMode,
  paymentNetwork,
};
