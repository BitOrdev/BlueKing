import { getAddress } from "viem";

// Only these values may be shared with a browser. Server RPCs, signing keys,
// and all other runtime variables are deliberately excluded.
export function readPublicConfig(environment) {
  const val = (key) => {
    const value = environment[key];
    if (!value) throw new Error("Missing " + key);
    return value;
  };
  const addr = (key) => getAddress(val(key).toLowerCase());
  const integer = (key) => {
    const value = Number(val(key));
    if (!Number.isSafeInteger(value) || value <= 0)
      throw new Error("Invalid " + key);
    return value;
  };
  const url = (key) => {
    const value = new URL(val(key));
    if (value.protocol !== "https:" || value.username || value.password || value.search || value.hash)
      throw new Error("Public endpoint must be a credential-free HTTPS URL: " + key);
    return value.href.replace(/\/$/, "");
  };
  const config = {
    testnet: {
      chainId: integer("NEXT_PUBLIC_BLUEKING_TESTNET_CHAIN_ID"),
      escrow: addr("NEXT_PUBLIC_BLUEKING_TESTNET_ESCROW"),
      token: addr("NEXT_PUBLIC_BLUEKING_TESTNET_TOKEN"),
      rpcUrl: url("NEXT_PUBLIC_BLUEKING_TESTNET_WALLET_RPC"),
      explorer: url("NEXT_PUBLIC_BLUEKING_TESTNET_EXPLORER"),
    },
    mainnet: {
      chainId: integer("NEXT_PUBLIC_BLUEKING_MAINNET_CHAIN_ID"),
      escrow: addr("NEXT_PUBLIC_BLUEKING_MAINNET_ESCROW"),
      token: addr("NEXT_PUBLIC_BLUEKING_MAINNET_TOKEN"),
      rpcUrl: url("NEXT_PUBLIC_BLUEKING_MAINNET_WALLET_RPC"),
      explorer: url("NEXT_PUBLIC_BLUEKING_MAINNET_EXPLORER"),
    },
    feeRecipient: addr("NEXT_PUBLIC_BLUEKING_FEE_RECIPIENT"),
    feeBps: integer("NEXT_PUBLIC_BLUEKING_FEE_BPS"),
    entryAmounts: val("NEXT_PUBLIC_BLUEKING_ENTRY_USDC").split(",").map(Number),
    joinWindow: integer("NEXT_PUBLIC_BLUEKING_JOIN_WINDOW_SECONDS"),
    confirmations: integer("NEXT_PUBLIC_BLUEKING_CONFIRMATIONS"),
    pointsPerFeeUSDC: integer("NEXT_PUBLIC_BLUEKING_POINTS_PER_FEE_USDC"),
    winnerShare: integer("NEXT_PUBLIC_BLUEKING_WINNER_SHARE_PERCENT"),
    builderCode: environment.NEXT_PUBLIC_BLUEKING_BUILDER_CODE?.trim() || "",
  };
  // Keep the existing deployed contract and leaderboard invariants.

  if (
    config.mainnet.chainId !== 8453 ||
    config.testnet.chainId !== 84532 ||
    config.feeBps !== 500 ||
    config.feeRecipient.toLowerCase() !==
      "0xf29fec963c4f7e0f5b2c8defa90bea3bae983d93" ||
    JSON.stringify(config.entryAmounts) !== "[1,5,10,100]" ||
    config.joinWindow > 1800 ||
    config.pointsPerFeeUSDC !== 100 ||
    config.winnerShare !== 80
  ) {
    throw new Error(
      "Configuration must match deployed escrow constants and existing leaderboard rules."
    );
  }

  return config;
}
