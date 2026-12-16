import {
  createPublicClient,
  http,
  verifyMessage,
  isAddress,
  toHex,
  keccak256,
  getAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import { verifyRuntimeCode } from "../../domain/payments/mainnet-verification.js";
import { mainnetReadTransport } from "./mainnet-rpc.js";
import {
  TESTNET_ID,
  MAINNET_ID,
  MAINNET_ESCROW,
  MAINNET_TOKEN,
  TESTNET_TOKEN,
  PLATFORM_FEE_WALLET,
  paidMode,
  paymentNetwork,
  PAYMENT_ABI,
  TOKEN_ABI,
  JOIN_TYPES,
  RESULT_TYPES,
  domainFor,
  units,
  walletProof,
  sameWallet,
  MATCH_FEE_BPS,
  POINTS_PER_FEE_USDC,
  POINTS_PER_ENTRY_USDC,
  matchPointAllocation,
  earnedMatchPoints,
} from "../../domain/payments/index.js";
import { PUBLIC_CONFIG } from "../../config/public.js";
import MAINNET_REFERENCES from "../../../artifacts/MainnetRuntimeReference.json" with { type: "json" };
const PAYMENT_ALLOWED = PUBLIC_CONFIG.entryAmounts;
const JOIN_WINDOW = PUBLIC_CONFIG.joinWindow;
const CONFIRMATIONS = PUBLIC_CONFIG.confirmations;
function paymentContext(env, mode = "testnet") {
  const net = paymentNetwork(mode),
    mainnet = mode === "mainnet",
    chain = mainnet ? base : baseSepolia;
  // The hosted Worker and local EVM tests historically supply a runtime
  // Sepolia escrow override. Native Next uses the prefixed public setting.
  const configured = mainnet
    ? MAINNET_ESCROW
    : env.BLUEKING_TESTNET_ESCROW || PUBLIC_CONFIG.testnet.escrow;
  // The owner confirmed the same deployed oracle address. Reuse its existing
  // server-only signing secret only when explicitly enabled, and verify the
  // on-chain ORACLE before issuing any Mainnet signature.
  const signer = mainnet
    ? env.BLUEKING_MAINNET_ORACLE_PRIVATE_KEY ||
      (env.BLUEKING_MAINNET_REUSE_TESTNET_ORACLE === "true"
        ? env.BLUEKING_ORACLE_PRIVATE_KEY
        : undefined)
    : env.BLUEKING_ORACLE_PRIVATE_KEY;
  const expectedCodeHash = mainnet
    ? env.BLUEKING_MAINNET_VERIFIED_CODE_HASH || null
    : null;
  if (
    !configured ||
    !signer ||
    (expectedCodeHash && !/^0x[0-9a-fA-F]{64}$/.test(expectedCodeHash))
  )
    return null;
  try {
    const address = getAddress(configured),
      oracle = signer ? privateKeyToAccount(signer) : null;
    if (/^0x0{40}$/i.test(address)) return null;
    const rpc =
      (mainnet ? env.BLUEKING_MAINNET_RPC_URL : env.BLUEKING_TESTNET_RPC_URL) ||
      chain.rpcUrls.default.http[0];
    const rpcDiagnostic = {},
      transport = mainnet
        ? mainnetReadTransport(rpc, rpcDiagnostic, {
            fallbacks: env.BLUEKING_MAINNET_RPC_FALLBACKS,
            escrow: address,
          })
        : http(rpc, { timeout: 10000, retryCount: 0 });
    return {
      ...net,
      address,
      oracle,
      expectedCodeHash,
      codeHash: null,
      verified: false,
      rpcDiagnostic,
      launchEnabled:
        !mainnet ||
        (env.BLUEKING_MAINNET_ENABLED === "true" && !!oracle),
      publicClient: createPublicClient({ chain, transport }),
      rpc,
    };
  } catch {
    return null;
  }
}
function publicPaymentConfig(ctx, mode = "testnet") {
  const net = paymentNetwork(mode);
  return {
    enabled: !!ctx && ctx.launchEnabled && (mode !== "mainnet" || ctx.verified === true),
    mode: net.mode,
    chainId: net.chainId,
    token: net.token,
    escrow: ctx?.address || net.escrow || null,
    feeWallet: PLATFORM_FEE_WALLET,
    oracle: ctx?.oracle?.address || null,
    codeHash: mode === "mainnet" && ctx?.verified === true ? ctx.codeHash : null,
    feeBps: MATCH_FEE_BPS,
    autoRelay: false,
    explorer: net.explorer,
    ...(mode === "mainnet"
      ? {
          verified: !!ctx?.verified,
          profile: ctx?.profile || null,
          onchainOracle: ctx?.onchainOracle || null,
          signerConfigured: !!ctx?.oracle,
          rpcProvider: ctx?.rpcDiagnostic?.provider || null,
          reason: ctx?.launchEnabled
            ? ""
            : !ctx?.oracle
              ? "Mainnet oracle signer not configured."
              : "Mainnet admission is paused.",
        }
      : {}),
  };
}
const validatedContexts = new Map();
async function verifyPaymentContext(ctx) {
  if (!ctx)
    throw Error(
      "Escrow is not verified and configured. No funds have been requested.",
    );
  const cacheKey =
    ctx.mode +
    ":" +
    ctx.address +
    (ctx.oracle?.address || "") +
    ctx.rpc +
    ctx.expectedCodeHash;
  if (
    ctx.mode !== "mainnet" &&
    Date.now() - (validatedContexts.get(cacheKey) || 0) < 60000
  )
    return;
  const read = (functionName) =>
    ctx.publicClient.readContract({
      address: ctx.address,
      abi: PAYMENT_ABI,
      functionName,
    });
  let chain, token, oracle, fee, bps, code;
  if (ctx.mode === "mainnet") {
    try {
      [chain, code] = await Promise.all([
        ctx.publicClient.getChainId(),
        ctx.publicClient.getBytecode({ address: ctx.address }),
      ]);
    } catch {
      throw Error(
        "Base Mainnet RPC did not return the chain ID and deployed bytecode.",
      );
    }
    if (chain !== ctx.chainId)
      throw Error("Mainnet RPC returned the wrong chain ID.");
    if (!code || code === "0x")
      throw Error(
        "No deployed bytecode found at the registered Mainnet escrow address.",
      );
    try {
      [token, oracle, fee, bps] = await Promise.all([
        read("TOKEN"),
        read("ORACLE"),
        read("FEE_RECIPIENT"),
        read("FEE_BPS"),
      ]);
    } catch {
      throw Error(
        "The Mainnet escrow configuration getters could not be read (RPC failure or incompatible deployed contract).",
      );
    }
    if (!sameWallet(token, ctx.token))
      throw Error(
        "The deployed escrow does not use the expected native Base USDC token.",
      );
    if (!sameWallet(fee, PLATFORM_FEE_WALLET) || bps !== BigInt(MATCH_FEE_BPS))
      throw Error("The deployed escrow fee wallet or fee rate does not match.");
    let declared, domain;
    try {
      [declared, domain] = await Promise.all([
        read("CHAIN_ID"),
        read("eip712Domain"),
      ]);
    } catch {
      throw Error(
        "The deployed escrow chain/domain getters could not be read.",
      );
    }
    if (
      declared !== BigInt(MAINNET_ID) ||
      domain[0] !== "0x0f" ||
      domain[1] !== "BlueKing" ||
      domain[2] !== "1" ||
      domain[3] !== BigInt(MAINNET_ID) ||
      !sameWallet(domain[4], ctx.address)
    )
      throw Error("Mainnet signature domain mismatch. Payments are blocked.");
    const verified = verifyRuntimeCode(code, MAINNET_REFERENCES, {
      escrow: ctx.address,
      token,
      oracle,
      chainId: MAINNET_ID,
    });
    if (
      ctx.expectedCodeHash &&
      verified.codeHash.toLowerCase() !== ctx.expectedCodeHash.toLowerCase()
    )
      throw Error("Mainnet runtime hash mismatch. Payments are blocked.");
    if (!ctx.oracle || !sameWallet(oracle, ctx.oracle.address))
      throw Error("Oracle signer mismatch. Payments are blocked.");
    ctx.onchainOracle = oracle;
    ctx.codeHash = verified.codeHash;
    ctx.profile = verified.profile;
    ctx.verified = true;
  } else {
    [chain, token, oracle, fee, bps] = await Promise.all([
      ctx.publicClient.getChainId(),
      read("TOKEN"),
      read("ORACLE"),
      read("FEE_RECIPIENT"),
      read("FEE_BPS"),
    ]);
    if (
      chain !== ctx.chainId ||
      !sameWallet(token, ctx.token) ||
      !sameWallet(fee, PLATFORM_FEE_WALLET) ||
      bps !== BigInt(MATCH_FEE_BPS)
    )
      throw Error("Escrow configuration mismatch. Payments are blocked.");
  }
  if (ctx.oracle && !sameWallet(oracle, ctx.oracle.address))
    throw Error("Oracle signer mismatch. Payments are blocked.");
  if (ctx.mode !== "mainnet") validatedContexts.set(cacheKey, Date.now());
}
async function mainnetConfig(env) {
  const ctx = paymentContext(env, "mainnet");
  if (!ctx)
    return {
      ...publicPaymentConfig(ctx, "mainnet"),
      enabled: false,
      reason: "Mainnet configuration invalid.",
    };
  try {
    await verifyPaymentContext(ctx);
    return publicPaymentConfig(ctx, "mainnet");
  } catch (e) {
    const known = [
      "Base Mainnet RPC did not return the chain ID and deployed bytecode.",
      "Mainnet RPC returned the wrong chain ID.",
      "No deployed bytecode found at the registered Mainnet escrow address.",
      "The Mainnet escrow configuration getters could not be read (RPC failure or incompatible deployed contract).",
      "The deployed escrow does not use the expected native Base USDC token.",
      "The deployed escrow fee wallet or fee rate does not match.",
      "The deployed escrow chain/domain getters could not be read.",
      "Mainnet signature domain mismatch. Payments are blocked.",
      "Deployed executable differs from the compiled BlueKing source. No transfer may be requested.",
      "Mainnet runtime hash mismatch. Payments are blocked.",
      "Oracle signer mismatch. Payments are blocked.",
      "Unexpected metadata trailer",
      "Runtime has an unsupported metadata trailer or does not exactly match a compiled no-CBOR reference.",
      "Invalid bytecode",
    ];
    const reason = known.includes(e?.message)
      ? e.message
      : "Mainnet on-chain verification is incomplete or mismatched.";
    return {
      ...publicPaymentConfig(ctx, "mainnet"),
      enabled: false,
      reason: reason + " No transfers are allowed.",
      rpcDiagnostic: ctx.rpcDiagnostic?.kind ? ctx.rpcDiagnostic : null,
      verified: false,
    };
  }
}
async function validateWallet(body, key, mode) {
  if (
    !isAddress(body.wallet || "") ||
    !Number.isSafeInteger(body.expires) ||
    typeof body.signature !== "string"
  )
    throw Error("Wallet ownership proof is required.");
  const expires = body.expires,
    now = Math.floor(Date.now() / 1000);
  if (expires <= now || expires > now + 600)
    throw Error("Wallet signature expired. Sign again.");
  const address = getAddress(body.wallet);
  if (
    !(await verifyMessage({
      address,
      message: walletProof(key, address, expires, mode),
      signature: body.signature,
    }))
  )
    throw Error("Wallet ownership signature is invalid.");
  return address;
}

export {
  PAYMENT_ALLOWED,
  JOIN_WINDOW,
  CONFIRMATIONS,
  paymentContext,
  publicPaymentConfig,
  verifyPaymentContext,
  mainnetConfig,
  validateWallet,
};
