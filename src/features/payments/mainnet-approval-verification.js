import { isAddress, keccak256 } from "viem";

const HASH = /^0x[0-9a-fA-F]{64}$/;
const RUNTIME = /^0x(?:[0-9a-fA-F]{2})+$/;

const sameAddress = (a, b) =>
  typeof a === "string" && typeof b === "string" &&
  isAddress(a, { strict: false }) && isAddress(b, { strict: false }) &&
  a.toLowerCase() === b.toLowerCase();

export function hasVerifiedMainnetHash(payment) {
  return payment?.verified === true && typeof payment.codeHash === "string" &&
    HASH.test(payment.codeHash);
}

// The verification in /api/mainnet/config is independent of room JSON.
// If a stale/older room payload omits the verification fields, use a fresh
// successful server proof only for the identical escrow and signer. This
// never authorizes a server-unverified runtime or overwrites conflicting hashes.
export function bindMainnetApprovalProof(payment, config, { forDeposit = false } = {}) {
  if (hasVerifiedMainnetHash(payment)) {
    if (forDeposit && payment.enabled !== true) {
      throw Error("Mainnet admission is paused. No payment will be sent.");
    }
    return payment;
  }
  if (!hasVerifiedMainnetHash(config)) {
    const detail = typeof config?.reason === "string" && config.reason.trim()
      ? config.reason : "The running server did not report a verified runtime hash.";
    throw Error("Mainnet server escrow verification unavailable: " + detail +
      " No payment will be sent.");
  }
  if (
    payment?.mode !== "mainnet" || config.mode !== "mainnet" ||
    payment.chainId !== config.chainId ||
    !sameAddress(payment.escrow, config.escrow) ||
    !sameAddress(payment.token, config.token) ||
    !sameAddress(payment.oracle, config.oracle) ||
    !sameAddress(payment.feeWallet, config.feeWallet) ||
    payment.feeBps !== config.feeBps
  ) {
    throw Error("Mainnet room and verified server configuration differ. No payment will be sent.");
  }
  if (payment.codeHash != null && payment.codeHash !== "" &&
      (typeof payment.codeHash !== "string" || !HASH.test(payment.codeHash) ||
        payment.codeHash.toLowerCase() !== config.codeHash.toLowerCase())) {
    throw Error("Mainnet room and verified server bytecode hashes differ. No payment will be sent.");
  }
  if (forDeposit && (config.enabled !== true || payment.enabled !== true)) {
    throw Error("Mainnet admission is paused. No payment will be sent.");
  }
  return { ...payment, verified: true, codeHash: config.codeHash };
}

async function bounded(read, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(read),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("Bytecode read timed out")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyMainnetApprovalBytecode(
  { walletReader, fallbackReader, payment, chainId, timeoutMs = 8000 },
) {
  if (!hasVerifiedMainnetHash(payment)) {
    throw Error("Server-verified Mainnet bytecode hash is missing. Refresh the match; no payment will be sent.");
  }
  const address = payment.escrow;
  const read = (reader) => bounded(
    () => reader.getBytecode({ address, blockTag: "latest" }),
    timeoutMs,
  );
  let code;
  try {
    code = await read(walletReader);
  } catch {
    // Some wallet RPCs do not implement eth_getCode, or time out.
  }
  let source = "wallet";
  if (code === undefined || code === null || code === "0x" || code === "") {
    source = "public RPC";
    if (!fallbackReader) {
      throw Error("Wallet RPC did not return Mainnet escrow bytecode. No payment will be sent.");
    }
    try {
      if (await bounded(() => fallbackReader.getChainId(), timeoutMs) !== chainId) {
        throw Error("Wrong chain");
      }
      code = await read(fallbackReader);
    } catch {
      throw Error("Wallet and configured Base RPC could not verify Mainnet escrow bytecode. No payment will be sent.");
    }
  }
  if (!RUNTIME.test(code || "")) {
    throw Error("Mainnet " + source + " returned empty or invalid escrow bytecode. No payment will be sent.");
  }
  const actual = keccak256(code).toLowerCase();
  const expected = payment.codeHash.toLowerCase();
  // Do not use the fallback to override a real mismatch from the wallet.
  if (actual !== expected) {
    throw Error("Mainnet escrow bytecode hash mismatch (" + source + "). Expected " +
      expected.slice(0, 10) + "…, received " + actual.slice(0, 10) +
      "…. No payment will be sent.");
  }
  return { codeHash: actual, source };
}
