// Fixed, two-way Base ETH / native Circle USDC swap policy.
export const SWAP_CHAIN_ID = 8453;
export const NATIVE_ETH = "0x0000000000000000000000000000000000000000";
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const UNIVERSAL_ROUTER = "0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40";
export const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
export const ETH_TO_USDC = "ETH_TO_USDC";
export const USDC_TO_ETH = "USDC_TO_ETH";
export const ROUTER_VERSION = "2.1.2";
export const SLIPPAGE_PERCENT = 0.5;
export const QUOTE_TTL_MS = 45_000;
// Uniswap currently uses a roughly 30-minute on-chain transaction deadline.
// This is independent of quote expiry and the short UI review window.
export const ROUTER_DEADLINE_SECONDS = 30 * 60;
export const ROUTER_DEADLINE_TOLERANCE_SECONDS = 30;
export const REVIEW_WINDOW_MS = 30_000;
export function routerDeadlineAllowed(
  deadline,
  now = Math.floor(Date.now() / 1000)
) {
  return (
    Number.isSafeInteger(deadline) &&
    deadline > now &&
    deadline <=
      now + ROUTER_DEADLINE_SECONDS + ROUTER_DEADLINE_TOLERANCE_SECONDS
  );
}
export const GAS_RESERVE = 150_000_000_000_000n; // 0.00015 ETH, not a fee.
export const sameAddress = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  /^0x[0-9a-f]{40}$/i.test(a) &&
  /^0x[0-9a-f]{40}$/i.test(b) &&
  a.toLowerCase() === b.toLowerCase();

export function uint(value) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,77})$/.test(value))
    throw new Error("Invalid unsigned integer.");
  const n = BigInt(value);
  if (n >= 2n ** 256n) throw new Error("Integer out of range.");
  return n;
}

export function pair(direction) {
  if (direction === ETH_TO_USDC)
    return {
      tokenIn: NATIVE_ETH,
      tokenOut: BASE_USDC,
      inSymbol: "ETH",
      outSymbol: "USDC",
      inDecimals: 18,
      outDecimals: 6,
      nativeInput: true,
    };
  if (direction === USDC_TO_ETH)
    return {
      tokenIn: BASE_USDC,
      tokenOut: NATIVE_ETH,
      inSymbol: "USDC",
      outSymbol: "ETH",
      inDecimals: 6,
      outDecimals: 18,
      nativeInput: false,
    };
  throw new Error("Unsupported swap direction.");
}
export function swapAmount(text, direction) {
  const { inDecimals: decimals, inSymbol } = pair(direction);
  const pattern = new RegExp(
    "^(?:0|[1-9][0-9]{0,17})(?:\\.[0-9]{1," + decimals + "})?$"
  );
  if (typeof text !== "string" || !pattern.test(text))
    throw new Error(
      "Enter a valid " +
        inSymbol +
        " amount with at most " +
        decimals +
        " decimal places."
    );
  const [whole, fraction = ""] = text.split(".");
  const units =
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, "0"));
  if (units <= 0n || (direction === USDC_TO_ETH && units >= 2n ** 160n))
    throw new Error("Invalid swap amount.");
  return units;
}
export const ethAmount = (text) => swapAmount(text, ETH_TO_USDC);

const PERMIT_TYPES = {
  PermitDetails: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint160" },
    { name: "expiration", type: "uint48" },
    { name: "nonce", type: "uint48" },
  ],
  PermitSingle: [
    { name: "details", type: "PermitDetails" },
    { name: "spender", type: "address" },
    { name: "sigDeadline", type: "uint256" },
  ],
};
const DOMAIN_TYPES = [
  { name: "name", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
];
const sameTypes = (a, b) =>
  Array.isArray(a) &&
  a.length === b.length &&
  a.every((x, i) => x?.name === b[i].name && x.type === b[i].type);
const asInt = (value) =>
  uint(
    typeof value === "number" && Number.isSafeInteger(value)
      ? String(value)
      : value
  );

// Validate both on server and immediately before the browser requests a signature.
// Sign the canonical PermitSingle schema only, never arbitrary API-supplied types.
export function permitTypedData(
  permit,
  amount,
  now = Math.floor(Date.now() / 1000)
) {
  const d = permit?.domain,
    t = permit?.types,
    v = permit?.values,
    details = v?.details;
  if (
    !d ||
    !t ||
    !v ||
    !details ||
    d.name !== "Permit2" ||
    Number(d.chainId) !== SWAP_CHAIN_ID ||
    !sameAddress(d.verifyingContract, PERMIT2) ||
    Object.keys(d).some(
      (k) => !["name", "chainId", "verifyingContract"].includes(k)
    ) ||
    Object.keys(t).some(
      (k) => !["PermitDetails", "PermitSingle", "EIP712Domain"].includes(k)
    ) ||
    !sameTypes(t.PermitDetails, PERMIT_TYPES.PermitDetails) ||
    !sameTypes(t.PermitSingle, PERMIT_TYPES.PermitSingle) ||
    (t.EIP712Domain && !sameTypes(t.EIP712Domain, DOMAIN_TYPES)) ||
    !sameAddress(details.token, BASE_USDC) ||
    !sameAddress(v.spender, UNIVERSAL_ROUTER) ||
    Object.keys(v).some(
      (k) => !["details", "spender", "sigDeadline"].includes(k)
    ) ||
    Object.keys(details).some(
      (k) => !["token", "amount", "expiration", "nonce"].includes(k)
    )
  )
    throw new Error("Unexpected Permit2 authorization.");
  const limited = asInt(details.amount),
    expiration = asInt(details.expiration),
    nonce = asInt(details.nonce),
    sigDeadline = asInt(v.sigDeadline);
  const time = BigInt(now);
  if (
    limited !== BigInt(amount) ||
    limited <= 0n ||
    limited >= 2n ** 160n ||
    nonce >= 2n ** 48n ||
    expiration >= 2n ** 48n ||
    expiration <= time ||
    expiration > time + 31n * 86400n ||
    sigDeadline <= time ||
    sigDeadline > time + 86400n
  )
    throw new Error(
      "Permit2 amount or deadline is outside the allowed bounds."
    );
  return {
    domain: {
      name: "Permit2",
      chainId: SWAP_CHAIN_ID,
      verifyingContract: PERMIT2,
    },
    primaryType: "PermitSingle",
    types: structuredClone(PERMIT_TYPES),
    message: {
      details: {
        token: BASE_USDC,
        amount: limited,
        expiration: Number(expiration),
        nonce: Number(nonce),
      },
      spender: UNIVERSAL_ROUTER,
      sigDeadline,
    },
  };
}

export function remainingForSwap(balance, estimatedFee = 0n) {
  // Reserve at least the floor and twice the latest fee estimate.
  const reserve =
    estimatedFee * 2n > GAS_RESERVE ? estimatedFee * 2n : GAS_RESERVE;
  return balance > reserve ? balance - reserve : 0n;
}
