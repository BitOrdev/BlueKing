import { parseAbi } from "viem";
const PAYMENT_ABI = parseAbi([
  "function TOKEN() view returns (address)",
  "function CHAIN_ID() view returns (uint256)",
  "function eip712Domain() view returns (bytes1 fields,string name,string version,uint256 chainId,address verifyingContract,bytes32 salt,uint256[] extensions)",
  "function ORACLE() view returns (address)",
  "function FEE_RECIPIENT() view returns (address)",
  "function FEE_BPS() view returns (uint256)",
  "function getMatch(bytes32 matchId) view returns (uint8 state,uint8 size,uint96 entry,uint64 joinDeadline,uint64 settleDeadline,address winner,address[] participants)",
  "function deposited(bytes32 matchId,address player) view returns (bool)",
  "function refunded(bytes32 matchId,address player) view returns (bool)",
  "function joinMatch(bytes32 matchId,uint8 size,uint96 entry,uint64 joinDeadline,bytes signature)",
  "function settleMatch(bytes32 matchId,address winner,bytes signature)",
  "function refund(bytes32 matchId)",
]);
const TOKEN_ABI = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner,address spender) view returns (uint256)",
  "function approve(address spender,uint256 amount) returns (bool)",
]);

export { PAYMENT_ABI, TOKEN_ABI };
