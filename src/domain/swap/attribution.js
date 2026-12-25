// Append canonical Base ERC-8021 attribution at the wallet boundary.
// The Uniswap-supplied calldata is retained in full, without re-encoding.
import { Attribution } from "ox/erc8021";
import { concat } from "viem";

const rawCode = /^[A-Za-z0-9_-]{1,255}$/;

export function withSwapBuilderCode(transaction, builderCode) {
  const code = builderCode?.trim();
  if (!code) return { ...transaction };
  if (!rawCode.test(code))
    throw new Error(
      "Invalid Base Builder Code. Set the raw Builder Code in NEXT_PUBLIC_BLUEKING_BUILDER_CODE."
    );

  const data = transaction.data;
  if (typeof data !== "string" || !/^0x(?:[a-f0-9]{2})+$/i.test(data))
    throw new Error("Invalid transaction calldata. No transaction sent.");

  let codes = [code];
  if (data.toLowerCase().endsWith(Attribution.ercSuffix.slice(2))) {
    // The indexer reads the last suffix. Preserve canonical existing codes
    // in the final suffix and keep every original calldata byte intact.
    let existing;
    try {
      existing = Attribution.fromData(data.toLowerCase());
    } catch {
      throw new Error(
        "Invalid existing transaction attribution. No transaction sent."
      );
    }
    if (existing?.id !== 0 || !Array.isArray(existing.codes))
      throw new Error(
        "Unsupported existing attribution schema. No transaction sent."
      );
    if (existing.codes.includes(code)) return { ...transaction };
    codes = [...new Set([...existing.codes, code])];
    if (
      codes.some((value) => !rawCode.test(value)) ||
      codes.join(",").length > 255
    )
      throw new Error(
        "Existing transaction attribution cannot be safely combined. No transaction sent."
      );
  }

  return {
    ...transaction,
    dataSuffix: Attribution.toDataSuffix({ codes }),
  };
}

// Viem applies dataSuffix when broadcasting. RPC estimates must include
// exactly those same appended bytes, not the shorter upstream calldata.
export function swapGasEstimateRequest(transaction) {
  const { dataSuffix, ...request } = transaction;
  return dataSuffix
    ? { ...request, data: concat([request.data, dataSuffix]) }
    : request;
}
