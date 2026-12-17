import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { readPublicConfig } from "./src/config/public-schema.js";
import { PUBLIC_CONFIG } from "./src/config/public.js";
import nextConfig from "./next.config.mjs";

test("native Next public config uses explicit NEXT_PUBLIC_ references with no custom injection", () => {
  assert.deepEqual(PUBLIC_CONFIG, readPublicConfig(process.env));
  assert.equal(nextConfig.env, undefined);
  const source = readFileSync("src/config/public.js", "utf8");
  const example = readFileSync(".env.example", "utf8");
  const publicNames = Array.from(example.matchAll(/^(NEXT_PUBLIC_BLUEKING_[A-Z_]+)=/gm), (match) => match[1]);
  assert.equal(publicNames.length, 18);
  for (const key of publicNames) {
    assert.ok(source.includes(`process.env.${key}`), key);
  }
  assert.doesNotMatch(source, /process\.env\[/);
  assert.doesNotMatch(source, /BLUEKING_BUILD_PUBLIC_CONFIG/);
});

test("public configuration excludes private RPC endpoints, and signing secrets", () => {
  const privateValue = "PRIVATE_SENTINEL_NEVER_IN_CLIENT";
  const config = readPublicConfig({
    ...process.env,
    BLUEKING_ORACLE_PRIVATE_KEY: privateValue,
    BLUEKING_MAINNET_ORACLE_PRIVATE_KEY: privateValue,
    BLUEKING_TESTNET_RPC_URL: privateValue,
    BLUEKING_MAINNET_RPC_URL: privateValue,
  });
  assert.equal(JSON.stringify(config).includes(privateValue), false);
  assert.deepEqual(config, PUBLIC_CONFIG);
});

test("configuration rejects incorrect contract and ranking constants", () => {
  for (const [key, value] of Object.entries({
    NEXT_PUBLIC_BLUEKING_MAINNET_CHAIN_ID: "1",
    NEXT_PUBLIC_BLUEKING_FEE_BPS: "100",
    NEXT_PUBLIC_BLUEKING_JOIN_WINDOW_SECONDS: "1801",
    NEXT_PUBLIC_BLUEKING_ENTRY_USDC: "1,5,25,100",
    NEXT_PUBLIC_BLUEKING_WINNER_SHARE_PERCENT: "90",
    NEXT_PUBLIC_BLUEKING_POINTS_PER_FEE_USDC: "10",
  })) {
    assert.throws(() => readPublicConfig({...process.env, [key]:value}), /must match/);
  }
});

test("public wallet RPCs reject credentials and validate allowed overrides", () => {
  const key = "NEXT_PUBLIC_BLUEKING_MAINNET_WALLET_RPC";
  for (const value of [
    "https://user:pass@example.org",
    "https://example.org/?secret=key",
    "http://example.org",
  ]) {
    assert.throws(() => readPublicConfig({...process.env, [key]:value}), /credential-free HTTPS/);
  }
  const config = readPublicConfig({...process.env, [key]:"https://example.org/"});
  assert.equal(config.mainnet.rpcUrl, "https://example.org");
});

test("missing public value reports the exact NEXT_PUBLIC_ variable", () => {
  assert.throws(
    () => readPublicConfig({...process.env, NEXT_PUBLIC_BLUEKING_TESTNET_ESCROW: undefined}),
    /Missing NEXT_PUBLIC_BLUEKING_TESTNET_ESCROW/,
  );
});
