import assert from "node:assert/strict";
import test from "node:test";
import { keccak256 } from "viem";
import { bindMainnetApprovalProof, verifyMainnetApprovalBytecode } from "./src/features/payments/mainnet-approval-verification.js";

const runtime = "0x6001600055";
const payment = { verified: true, codeHash: keccak256(runtime), escrow: "0x0000000000000000000000000000000000000001" };
const chainId = 8453;
const reader = (code, chain = chainId) => ({
  getBytecode: async ({address, blockTag}) => {
    assert.equal(address, payment.escrow);
    assert.equal(blockTag, "latest");
    return code;
  },
  getChainId: async () => chain,
});
const run = (walletReader, fallbackReader, p = payment, timeoutMs = 20) =>
  verifyMainnetApprovalBytecode({walletReader, fallbackReader, payment:p, chainId, timeoutMs});

test("matching wallet RPC bytecode authorizes verification without fallback", async () => {
  const fallback = {getChainId:async()=>{assert.fail("must not use fallback")}};
  assert.deepEqual(await run(reader(runtime), fallback), {source:"wallet",codeHash:payment.codeHash});
});
test("missing or empty wallet bytecode can use an independently matching Base RPC", async () => {
  for (const code of [undefined, null, "", "0x"]) {
    assert.equal((await run(reader(code),reader(runtime))).source, "public RPC");
  }
});
test("a wallet timeout or unsupported call falls back to a verified Base RPC", async () => {
  assert.equal((await run({getBytecode:()=>new Promise(()=>{})},reader(runtime),payment,5)).source,"public RPC");
  assert.equal((await run({getBytecode:async()=>{throw Error("unsupported")}},reader(runtime))).source,"public RPC");
});
test("nonempty mismatched wallet bytecode is never overridden by a fallback", async () => {
  const fallback={getChainId:async()=>{assert.fail("unsafe fallback")}};
  await assert.rejects(run(reader("0x6002"),fallback), /hash mismatch \(wallet\)/);
});
test("missing or unverified server runtime hash always blocks approval", async () => {
  for (const p of [{...payment,codeHash:null},{...payment,verified:false},{...payment,codeHash:"0x12"}]) {
    await assert.rejects(run(reader(runtime),reader(runtime),p), /Server-verified/);
  }
});
test("wrong chain, mismatched or unavailable fallback bytecode all fail closed", async () => {
  await assert.rejects(run(reader("0x"),reader(runtime,84532)), /could not verify/);
  await assert.rejects(run(reader("0x"),reader("0x6002")), /hash mismatch \(public RPC\)/);
  await assert.rejects(run(reader("0x"),reader("0x")), /empty or invalid/);
});
test("malformed wallet bytecode is blocked instead of triggering fallback", async () => {
  await assert.rejects(run(reader("0x123"),reader(runtime)),/empty or invalid/);
});

const verifiedConfig = {
  ...payment,
  enabled:true,
  mode:"mainnet",
  chainId:8453,
  token:"0x0000000000000000000000000000000000000002",
  oracle:"0x0000000000000000000000000000000000000003",
  feeWallet:"0x0000000000000000000000000000000000000004",
  feeBps:500,
};
const staleRoom = {...verifiedConfig,matchId:"example",codeHash:null,verified:false};
test("missing room proof can be restored only from matching independently verified server config",async()=>{
  const restored=bindMainnetApprovalProof(staleRoom,verifiedConfig,{forDeposit:true});
  assert.equal(restored.matchId,staleRoom.matchId);
  assert.equal(restored.codeHash,payment.codeHash);
  assert.equal((await run(reader(runtime),null,restored)).codeHash,payment.codeHash);
});
test("unverified server is blocked with diagnostic reason",()=>{
  assert.throws(()=>bindMainnetApprovalProof(staleRoom,{...verifiedConfig,verified:false,reason:"RPC unreachable"},{forDeposit:true}),/RPC unreachable/);
});
test("room and verified config must match network, escrow, signer, token and fee",()=>{
  for(const config of [
    {...verifiedConfig,chainId:84532},
    {...verifiedConfig,escrow:verifiedConfig.token},
    {...verifiedConfig,token:verifiedConfig.escrow},
    {...verifiedConfig,oracle:verifiedConfig.token},
    {...verifiedConfig,feeWallet:verifiedConfig.token},
    {...verifiedConfig,feeBps:100}
  ])assert.throws(()=>bindMainnetApprovalProof(staleRoom,config,{forDeposit:true}),/configuration differ/);
});
test("conflicting or malformed room hash cannot be replaced",()=>{
  for(const codeHash of ["0x"+"a".repeat(64),"0x123"]) assert.throws(()=>bindMainnetApprovalProof({...staleRoom,codeHash},verifiedConfig),/hashes differ/);
});
test("paused admission blocks approval but verified previously funded matches can settle",()=>{
  assert.throws(()=>bindMainnetApprovalProof(staleRoom,{...verifiedConfig,enabled:false},{forDeposit:true}),/paused/);
  assert.equal(bindMainnetApprovalProof(staleRoom,{...verifiedConfig,enabled:false},{forDeposit:false}).verified,true);
});
