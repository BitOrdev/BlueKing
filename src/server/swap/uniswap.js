// Server-only Uniswap Trading API client. Never import this file in client code.
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  decodeFunctionData,
  getAddress,
  parseAbi,
  recoverTypedDataAddress,
} from "viem";
import {
  SWAP_CHAIN_ID,
  NATIVE_ETH,
  UNIVERSAL_ROUTER,
  ETH_TO_USDC,
  USDC_TO_ETH,
  pair,
  permitTypedData,
  ROUTER_VERSION,
  SLIPPAGE_PERCENT,
  QUOTE_TTL_MS,
  sameAddress,
  uint,
  ROUTER_DEADLINE_SECONDS,
  ROUTER_DEADLINE_TOLERANCE_SECONDS,
  routerDeadlineAllowed,
} from "../../domain/swap/policy.js";

const API = "https://trade-api.gateway.uniswap.org/v1";
const ABI = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
  "function execute(bytes commands, bytes[] inputs) payable",
]);
const MAX_BODY = 64 * 1024;
const calls = [];
export class SwapError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const fail = (message, status) => {
  throw new SwapError(message, status);
};

function credentials(env = process.env) {
  if (
    !env.UNISWAP_API_KEY ||
    !/^[0-9a-f]{64}$/i.test(env.BLUEKING_SWAP_QUOTE_SECRET || "")
  )
    fail("Swap service is not configured.", 503);
  if (env.UNISWAP_API_URL && env.UNISWAP_API_URL.replace(/\/$/, "") !== API)
    fail("Invalid Uniswap endpoint configuration.", 503);
  return {
    apiKey: env.UNISWAP_API_KEY,
    secret: Buffer.from(env.BLUEKING_SWAP_QUOTE_SECRET, "hex"),
  };
}
export function validateInput(body) {
  if (!body || typeof body !== "object") fail("Invalid swap request.");
  let address, amount, direction;
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(body.address || "")) throw new Error();
    address = getAddress(body.address.toLowerCase());
    amount = uint(body.amountWei);
    direction = body.direction ?? ETH_TO_USDC;
    pair(direction);
    if (direction === USDC_TO_ETH && amount >= 2n ** 160n) throw new Error();
    if (!amount || sameAddress(address, NATIVE_ETH)) throw new Error();
  } catch {
    fail("Invalid wallet, swap direction or amount.");
  }
  return { address, amountWei: amount.toString(), direction };
}
function rateLimit(now = Date.now()) {
  while (calls.length && calls[0] <= now - 60_000) calls.shift();
  if (calls.length >= 60) fail("Swap service is busy. Try again shortly.", 429);
  calls.push(now);
}
async function upstream(path, body, apiKey) {
  rateLimit();
  let res;
  try {
    res = await fetch(API + path, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-api-key": apiKey,
        "x-universal-router-version": ROUTER_VERSION,
      },
      body: JSON.stringify(body),
    });
  } catch {
    fail("Uniswap is temporarily unreachable.", 503);
  }
  if (!res.ok) {
    if (res.status === 429)
      fail("Uniswap rate limit reached. Try again shortly.", 429);
    if ([400, 404, 422].includes(res.status))
      fail(
        "No valid swap route or simulation failed. Try a different amount or refresh the quote.",
        422
      );
    if ([401, 403].includes(res.status))
      fail("Uniswap service access is not configured or available.", 503);
    fail("Uniswap returned an error. Try again later.", 502);
  }
  try {
    return await res.json();
  } catch {
    fail("Invalid Uniswap response.", 502);
  }
}

export function validateQuote(response, intent) {
  const q = response?.quote;
  const market = pair(intent.direction ?? ETH_TO_USDC);
  if (
    response?.routing !== "CLASSIC" ||
    !q ||
    response.permitTransaction ||
    (market.nativeInput &&
      (response.permitData || response.isTokenApprovalApplicable === true)) ||
    (!market.nativeInput && response.isTokenApprovalApplicable === false) ||
    (Array.isArray(q.txFailureReasons) && q.txFailureReasons.length) ||
    q.txFailureReason ||
    response.txFailureReason ||
    (Array.isArray(response.txFailureReasons) &&
      response.txFailureReasons.length)
  )
    fail("No supported Base swap route.", 422);
  if (
    Number(q.chainId) !== SWAP_CHAIN_ID ||
    q.tradeType !== "EXACT_INPUT" ||
    !sameAddress(q.swapper, intent.address) ||
    !sameAddress(q.input?.token, market.tokenIn) ||
    q.input?.amount !== intent.amountWei ||
    !sameAddress(q.output?.token, market.tokenOut) ||
    (q.output?.recipient != null &&
      !sameAddress(q.output.recipient, intent.address)) ||
    Number(q.slippage ?? q.slippageTolerance) !== SLIPPAGE_PERCENT
  )
    fail("Uniswap quote did not match the requested trade.", 502);
  if (Number(q.portionBips || 0) !== 0 || Number(q.portionAmount || 0) !== 0)
    fail("Unexpected integrator fee in quote.", 502);
  if (
    !Array.isArray(q.route) ||
    !q.route.length ||
    q.route.some(
      (path) =>
        !Array.isArray(path) ||
        !path.length ||
        path.some(
          (pool) =>
            !["v2-pool", "v3-pool"].includes(pool.type) ||
            Number(pool.tokenIn?.chainId) !== SWAP_CHAIN_ID ||
            Number(pool.tokenOut?.chainId) !== SWAP_CHAIN_ID
        )
    )
  )
    fail("Unsupported liquidity route.", 502);
  const outputs = q.aggregatedOutputs;
  if (
    outputs != null &&
    (!Array.isArray(outputs) ||
      outputs.some(
        (o) =>
          !sameAddress(o.token, market.tokenOut) ||
          !sameAddress(o.recipient, intent.address) ||
          Number(o.fee || 0) !== 0
      ))
  )
    fail("Unexpected quote recipient or fee.", 502);
  if (response.permitData) {
    try {
      permitTypedData(response.permitData, intent.amountWei);
    } catch {
      fail("Unsafe or invalid Permit2 request.", 502);
    }
  }
  let expected, minimum, fee;
  try {
    expected = uint(q.output.amount);
    // When an exact on-chain minimum is supplied, show it. Otherwise the
    // displayed value is a conservative slippage estimate, not an assertion
    // that the router encoded an identical minimum.
    const exactMinimum =
      q.output.minimumAmount ??
      (outputs?.length === 1 ? outputs[0].minAmount : undefined);
    minimum =
      exactMinimum != null ? uint(exactMinimum) : (expected * 995n) / 1000n;
    fee = uint(response.swapGasFee ?? q.gasFee);
    if (
      !expected ||
      !minimum ||
      minimum > expected ||
      minimum < (expected * 995n) / 1000n ||
      !fee
    )
      throw new Error();
    return {
      expectedWei: expected.toString(),
      minimumWei: minimum.toString(),
      minimumIsEstimated: exactMinimum == null,
      gasWei: fee.toString(),
    };
  } catch {
    fail("Uniswap returned unusable output or fee information.", 502);
  }
}

export function issueTicket(
  intent,
  quote,
  secret,
  now = Date.now(),
  permitData = null
) {
  const payload = Buffer.from(
    JSON.stringify({ intent, quote, permitData, expiresAt: now + QUOTE_TTL_MS })
  ).toString("base64url");
  const signature = createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return { ticket: payload + "." + signature, expiresAt: now + QUOTE_TTL_MS };
}
export function verifyTicket(ticket, intent, secret, now = Date.now()) {
  if (
    typeof ticket !== "string" ||
    ticket.length > MAX_BODY ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(ticket)
  )
    fail("Invalid quote. Refresh and try again.", 409);
  const [payload, signature] = ticket.split(".");
  const expected = createHmac("sha256", secret).update(payload).digest();
  const received = Buffer.from(signature, "base64url");
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  )
    fail("Invalid quote. Refresh and try again.", 409);
  let value;
  try {
    value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    fail("Invalid quote.", 409);
  }
  if (
    !Number.isSafeInteger(value.expiresAt) ||
    now >= value.expiresAt ||
    value.expiresAt > now + QUOTE_TTL_MS ||
    !sameAddress(value.intent?.address, intent.address) ||
    value.intent?.amountWei !== intent.amountWei ||
    value.intent?.direction !== intent.direction
  )
    fail("Quote expired or wallet/amount changed. Refresh and try again.", 409);
  return { quote: value.quote, permitData: value.permitData };
}

// The pinned router supports either regular execute overload. Never accept arbitrary
// router methods, mismatched addresses/chain/value, or an expired transaction.
export function validateTransaction(
  tx,
  intent,
  deadline,
  now = Math.floor(Date.now() / 1000)
) {
  const reject = (code) =>
    fail(
      "Uniswap transaction did not pass safety checks (" +
        code +
        "). No transaction sent.",
      502
    );
  if (!tx || typeof tx !== "object") reject("MISSING_TRANSACTION");
  if (
    tx.chainId !== SWAP_CHAIN_ID &&
    tx.chainId !== String(SWAP_CHAIN_ID) &&
    !(
      typeof tx.chainId === "string" &&
      /^0x[0-9a-f]+$/i.test(tx.chainId) &&
      BigInt(tx.chainId) === BigInt(SWAP_CHAIN_ID)
    )
  )
    reject("CHAIN_ID");
  if (!sameAddress(tx.from, intent.address)) reject("SENDER");
  if (!sameAddress(tx.to, UNIVERSAL_ROUTER)) reject("ROUTER");
  // Accept unsigned integers supplied as decimal/hex strings or exact, safe
  // nonnegative JSON numbers. Missing or imprecise values always fail closed.
  let value;
  try {
    if (
      typeof tx.value === "number" &&
      Number.isSafeInteger(tx.value) &&
      tx.value >= 0
    )
      value = BigInt(tx.value);
    else if (
      typeof tx.value === "string" &&
      /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(tx.value)
    )
      value = BigInt(tx.value);
    else throw new Error();
  } catch {
    reject("VALUE_FORMAT");
  }
  const expectedValue = pair(intent.direction ?? ETH_TO_USDC).nativeInput
    ? BigInt(intent.amountWei)
    : 0n;
  if (value !== expectedValue) reject("VALUE_MISMATCH");
  if (
    typeof tx.data !== "string" ||
    tx.data.length > 2 + 2 * MAX_BODY ||
    !/^0x(?:[a-f0-9]{2}){4,}$/i.test(tx.data)
  )
    reject("CALLDATA_FORMAT");

  let decoded;
  try {
    decoded = decodeFunctionData({ abi: ABI, data: tx.data });
  } catch {
    reject("EXECUTE_SELECTOR");
  }
  if (
    decoded.functionName !== "execute" ||
    ![2, 3].includes(decoded.args?.length)
  )
    reject("EXECUTE_SELECTOR");
  const [commands, inputs, upstreamDeadline] = decoded.args;
  if (
    typeof commands !== "string" ||
    commands === "0x" ||
    !Array.isArray(inputs) ||
    (commands.length - 2) / 2 !== inputs.length
  )
    reject("COMMAND_COUNT");
  // The Trading API may append metadata beyond the ABI-encoded parameters.
  // A decode -> encode round trip is not a byte-for-byte integrity test:
  // it discards trailing data. Do not reject or rewrite an authenticated
  // upstream transaction merely because the encoding differs from viem's.
  // The same original bytes are simulated by the API and then estimated
  // again using a Base RPC before the connected wallet may broadcast.
  if (
    !Number.isSafeInteger(deadline) ||
    deadline <= now ||
    deadline > now + ROUTER_DEADLINE_SECONDS
  )
    reject("REQUEST_DEADLINE");
  // Preserve the original on-chain deadline. Never fabricate/extend the
  // deadline or rewrite the router's selector, parameters, or metadata.
  // The shared tolerance accommodates API processing and clock differences.
  if (typeof upstreamDeadline !== "bigint") reject("MISSING_ONCHAIN_DEADLINE");
  if (upstreamDeadline <= BigInt(now)) reject("EXPIRED_DEADLINE");
  if (
    upstreamDeadline > BigInt(deadline + ROUTER_DEADLINE_TOLERANCE_SECONDS) ||
    !routerDeadlineAllowed(Number(upstreamDeadline), now)
  )
    reject(
      "DEADLINE_TOO_LONG; API deadline exceeds requested deadline by " +
        (upstreamDeadline - BigInt(deadline)).toString() +
        " seconds"
    );
  if (upstreamDeadline <= BigInt(now + 10)) reject("DEADLINE_TOO_SHORT");
  return {
    to: getAddress(tx.to.toLowerCase()),
    from: intent.address,
    chainId: SWAP_CHAIN_ID,
    data: tx.data,
    value: value.toString(),
    deadline: Number(upstreamDeadline),
  };
}

export async function getQuote(body) {
  const intent = validateInput(body);
  const { apiKey, secret } = credentials();
  const market = pair(intent.direction);
  const response = await upstream(
    "/quote",
    {
      type: "EXACT_INPUT",
      amount: intent.amountWei,
      tokenInChainId: SWAP_CHAIN_ID,
      tokenOutChainId: SWAP_CHAIN_ID,
      tokenIn: market.tokenIn,
      tokenOut: market.tokenOut,
      swapper: intent.address,
      ...(!market.nativeInput ? { permitAmount: "EXACT" } : {}),
      protocols: ["V2", "V3"],
      slippageTolerance: SLIPPAGE_PERCENT,
    },
    apiKey
  );
  const summary = validateQuote(response, intent);
  return {
    ...summary,
    ...issueTicket(
      intent,
      response.quote,
      secret,
      Date.now(),
      response.permitData ?? null
    ),
    ...intent,
    permitData: response.permitData ?? null,
    chainId: SWAP_CHAIN_ID,
    slippage: SLIPPAGE_PERCENT,
  };
}

export async function executeQuote(body) {
  const intent = validateInput(body);
  const { apiKey, secret } = credentials();
  const { quote, permitData } = verifyTicket(body.ticket, intent, secret);
  let authorization = {};
  if (permitData) {
    try {
      if (
        intent.direction !== USDC_TO_ETH ||
        typeof body.signature !== "string" ||
        !/^0x[0-9a-f]{130}$/i.test(body.signature)
      )
        throw new Error();
      const typed = permitTypedData(permitData, intent.amountWei);
      const signer = await recoverTypedDataAddress({
        ...typed,
        signature: body.signature,
      });
      if (!sameAddress(signer, intent.address)) throw new Error();
      authorization = { permitData, signature: body.signature };
    } catch {
      fail("Invalid Permit2 signature. Refresh the quote and sign again.", 409);
    }
  } else if (body.signature != null) fail("Unexpected signature.", 400);
  // Only a server-authenticated quote is forwarded, never user-supplied calldata.
  const deadline = Math.floor(Date.now() / 1000) + ROUTER_DEADLINE_SECONDS;
  const result = await upstream(
    "/swap",
    {
      quote,
      ...authorization,
      deadline,
      simulateTransaction: true,
      refreshGasPrice: true,
      safetyMode: "SAFE",
    },
    apiKey
  );
  const { deadline: finalDeadline, ...tx } = validateTransaction(
    result?.swap,
    intent,
    deadline
  );
  let gasWei;
  try {
    gasWei = uint(result.gasFee).toString();
    if (gasWei === "0") throw new Error();
  } catch {
    fail("Unable to verify transaction fees.", 502);
  }
  return { transaction: tx, deadline: finalDeadline, gasWei };
}

async function readBody(request) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.startsWith("application/json")) fail("Expected JSON.", 415);
  if (request.headers.get("sec-fetch-site") === "cross-site")
    fail("Cross-origin request denied.", 403);
  if (Number(request.headers.get("content-length") || 0) > MAX_BODY)
    fail("Request too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) fail("Missing request body.");
  const decoder = new TextDecoder();
  let bytes = 0,
    text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BODY) {
      await reader.cancel();
      fail("Request too large.", 413);
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    return JSON.parse(text);
  } catch {
    fail("Invalid JSON.");
  }
}
export async function swapRoute(request, handler) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const body = await readBody(request);
    return Response.json(await handler(body), { headers });
  } catch (error) {
    if (error instanceof SwapError)
      return Response.json(
        { error: error.message },
        { status: error.status, headers }
      );
    // Do not log or disclose upstream credentials, quote tickets, or response bodies.
    return Response.json(
      { error: "Swap service unavailable." },
      { status: 500, headers }
    );
  }
}
