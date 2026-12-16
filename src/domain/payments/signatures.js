import { getAddress } from "viem";
import { paymentNetwork } from "./networks.js";
const JOIN_TYPES = {
  Join: [
    { name: "matchId", type: "bytes32" },
    { name: "player", type: "address" },
    { name: "size", type: "uint8" },
    { name: "entry", type: "uint96" },
    { name: "joinDeadline", type: "uint64" },
  ],
};
const RESULT_TYPES = {
  Result: [
    { name: "matchId", type: "bytes32" },
    { name: "winner", type: "address" },
  ],
};
const domainFor = (address, mode = "testnet") => ({
  name: "BlueKing",
  version: "1",
  chainId: paymentNetwork(mode).chainId,
  verifyingContract: address,
});
const units = (entry) => BigInt(entry) * 1000000n;
const walletProof = (key, address, expires, mode = "testnet") =>
  "BlueKing " +
  mode +
  " wallet binding\nChain ID: " +
  paymentNetwork(mode).chainId +
  "\nSession: " +
  key +
  "\nWallet: " +
  getAddress(address) +
  "\nExpires: " +
  expires +
  "\nThis signature only proves wallet ownership. It does not approve a token transfer.";
const sameWallet = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.toLowerCase() === b.toLowerCase();

export { JOIN_TYPES, RESULT_TYPES, domainFor, units, walletProof, sameWallet };
