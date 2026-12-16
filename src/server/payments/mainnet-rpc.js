import { custom } from "viem";

// Only the server-configured endpoints supply payment evidence. Select a
// healthy endpoint per verification context, with a short preference cache
// (never a cache of financial state); use that one endpoint for all its reads.
const READ_METHODS = new Set([
  "eth_chainId",
  "eth_getCode",
  "eth_call",
  "eth_blockNumber",
  "eth_getBlockByNumber",
]);
const endpointPreference = new Map();
const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "configured endpoint";
  }
};
function networkDetail(e) {
  const message = String(e?.message || "");
  if (
    /(?:network|external|outbound|fetch).*(?:denied|prohibited|disallowed|not allowed|disabled|blocked)|(?:denied|prohibited|disallowed|blocked).*(?:network|external|outbound|fetch)/i.test(
      message,
    )
  )
    return "network access denied";
  if (/certificate|\btls\b|\bssl\b/i.test(message)) return "TLS error";
  if (/\bdns\b|ENOTFOUND|resolve host/i.test(message)) return "DNS error";
  if (/ECONNREFUSED|connection refused/i.test(message))
    return "connection refused";
  if (/fetch failed|failed to fetch/i.test(message)) return "fetch failed";
  return e?.name === "TypeError" ? "TypeError" : "request failed";
}
export function mainnetReadTransport(
  url,
  diagnostic,
  { fallbacks = "", escrow } = {},
) {
  const urls = [
    ...new Set([
      url,
      ...String(fallbacks)
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    ]),
  ].slice(0, 3);
  const key = urls.join("|");
  let nextId = 0,
    selection;
  const rpc = async (endpoint, method, params = []) => {
    const fail = (kind, detail) => {
      const error = Error("Mainnet RPC " + kind);
      error.rpcDiagnostic = {
        endpoint: hostOf(endpoint),
        method,
        kind,
        ...(detail === undefined ? {} : { detail }),
      };
      throw error;
    };
    if (!READ_METHODS.has(method)) return fail("unsupported read method");
    const id = ++nextId,
      controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 8000);
    try {
      let res;
      try {
        res = await globalThis.fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
          signal: controller.signal,
          redirect: "error",
        });
      } catch (e) {
        return fail(
          controller.signal.aborted ? "timeout" : "network error",
          networkDetail(e),
        );
      }
      if (!res.ok) return fail("HTTP error", res.status);
      let payload;
      try {
        const raw = await res.text();
        if (raw.length > 512000) return fail("oversized response");
        payload = JSON.parse(raw);
      } catch (e) {
        if (e?.rpcDiagnostic) throw e;
        return fail(
          controller.signal.aborted ? "timeout" : "invalid JSON response",
        );
      }
      if (payload?.jsonrpc !== "2.0" || payload.id !== id)
        return fail("invalid JSON-RPC response");
      if (payload.error)
        return fail(
          "JSON-RPC error",
          Number.isInteger(payload.error.code) ? payload.error.code : undefined,
        );
      if (!Object.prototype.hasOwnProperty.call(payload, "result"))
        return fail("missing JSON-RPC result");
      return payload.result;
    } finally {
      clearTimeout(timer);
    }
  };
  const probe = async (endpoint) => {
    const chain = await rpc(endpoint, "eth_chainId");
    if (chain !== "0x2105") {
      const e = Error("Wrong chain");
      e.rpcDiagnostic = {
        endpoint: hostOf(endpoint),
        method: "eth_chainId",
        kind: "wrong chain",
      };
      throw e;
    }
    const code = await rpc(endpoint, "eth_getCode", [escrow, "latest"]);
    if (
      typeof code !== "string" ||
      !/^0x[0-9a-fA-F]+$/.test(code) ||
      code.length < 4 ||
      code.length % 2
    ) {
      const e = Error("No bytecode");
      e.rpcDiagnostic = {
        endpoint: hostOf(endpoint),
        method: "eth_getCode",
        kind: "invalid or empty bytecode",
      };
      throw e;
    }
    return { endpoint, chain, code };
  };
  const select = async () => {
    const failures = [];
    const tryProbe = async (endpoint) => {
      try {
        return await probe(endpoint);
      } catch (e) {
        failures.push(
          e.rpcDiagnostic || {
            endpoint: hostOf(endpoint),
            kind: "unavailable",
          },
        );
        throw e;
      }
    };
    const preferred = endpointPreference.get(key);
    if (
      preferred &&
      preferred.expires > Date.now() &&
      urls.includes(preferred.endpoint)
    ) {
      try {
        return await tryProbe(preferred.endpoint);
      } catch {
        endpointPreference.delete(key);
      }
    }
    try {
      const candidates = urls.filter(
        (x) => !failures.some((f) => f.endpoint === hostOf(x)),
      );
      if (!candidates.length) throw Error("No usable endpoint");
      const choice = await Promise.any(candidates.map(tryProbe));
      if (endpointPreference.size >= 12) endpointPreference.clear();
      endpointPreference.set(key, {
        endpoint: choice.endpoint,
        expires: Date.now() + 30000,
      });
      return choice;
    } catch {
      Object.assign(diagnostic, {
        method: "eth_chainId / eth_getCode",
        kind: "all configured RPC endpoints unavailable",
        attempts: failures,
      });
      throw Error("No verified RPC endpoint returned chain and escrow code");
    }
  };
  return custom(
    {
      async request({ method, params }) {
        if (!READ_METHODS.has(method))
          throw Error("Unsupported server read method");
        const chosen = await (selection ??= select());
        diagnostic.provider = hostOf(chosen.endpoint);
        try {
          if (method === "eth_chainId") return chosen.chain;
          if (
            method === "eth_getCode" &&
            String(params?.[0]).toLowerCase() === escrow?.toLowerCase() &&
            params?.[1] === "latest"
          )
            return chosen.code;
          return await rpc(chosen.endpoint, method, params ?? []);
        } catch (e) {
          endpointPreference.delete(key);
          Object.assign(
            diagnostic,
            e.rpcDiagnostic || { method, kind: "read failed" },
          );
          throw e;
        }
      },
    },
    { retryCount: 0 },
  );
}
