import assert from "node:assert/strict";
import test from "node:test";
import { keccak256, getAddress } from "viem";
import references from "./artifacts/MainnetRuntimeReference.json" with {type:"json"};
import {verifyRuntimeCode, expectedRuntime, executablePart} from "./src/domain/payments/mainnet-verification.js";

const parameters={
 escrow:getAddress("0xe39fa52ef23864eb891777f3341bfb819afe2fd4"),
 token:getAddress("0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"),
 oracle:getAddress("0x7b6802150d0e055eb1d68b36473053d6cb13c199"),
 chainId:8453,
};
const noMetadata=references.filter(ref=>ref.metadataMode==="none");
const metadata=references.filter(ref=>ref.metadataMode==="cbor");
test("individually compiled metadata-free and metadata-present profiles verify exact executables",()=>{
 assert.equal(noMetadata.length,10);
 assert.equal(metadata.length,10);
 for(const ref of references){
   const code=expectedRuntime(ref,parameters);
   assert.equal(verifyRuntimeCode(code,references,parameters).codeHash,keccak256(code));
 }
});
test("no-metadata runtime must equal the reference byte for byte",()=>{
 const ref=noMetadata[0],code=expectedRuntime(ref,parameters);
 const mutated=code.slice(0,20)+(code.slice(20,22)==="00"?"01":"00")+code.slice(22);
 for(const candidate of [mutated,code+"00",code.slice(0,-2)]){
   assert.throws(()=>verifyRuntimeCode(candidate,references,parameters),/unsupported metadata trailer|Deployed executable differs/);
 }
 assert.throws(()=>verifyRuntimeCode(code,references,{...parameters,oracle:parameters.token}),/unsupported metadata trailer|Deployed executable differs/);
});
test("metadata-bearing runtimes are checked against their executable, and malformed suffixes fail closed",()=>{
 const code=expectedRuntime(metadata[0],parameters);
 assert.ok(executablePart(code).endsWith("fe"));
 assert.throws(()=>verifyRuntimeCode(code.slice(0,-4)+"ffff",references,parameters),/unsupported metadata trailer/);
 const mutation=code.slice(0,20)+(code.slice(20,22)==="00"?"01":"00")+code.slice(22);
 assert.throws(()=>verifyRuntimeCode(mutation,references,parameters),/Deployed executable differs/);
});
test("empty or malformed runtime is never treated as a no-metadata compilation",()=>{
 for(const code of ["","0x","0x123","0xzz"]) assert.throws(()=>verifyRuntimeCode(code,references,parameters),/Invalid bytecode/);
});

import {readFileSync} from "node:fs";
test("supplied Base Mainnet deployed code matches independently compiled OZ 5.5.0",()=>{
 const runtime=readFileSync("fixtures/BlueKingMainnetDeploymentRuntime.hex","utf8").trim();
 const result=verifyRuntimeCode(runtime,references,parameters);
 assert.equal(result.codeHash,"0x0427cb8d7c4adeb13b7ee36901be82317de87f8e0efcb091abed146a83a8c96e");
 assert.match(result.profile,/OZ 5\.5\.0/);
 // A byte of the data section before metadata must not be ignored.
 const offset=executablePart(runtime).length;
 const full=runtime.slice(2);const i=offset-10;
 const modified="0x"+full.slice(0,i)+(full.slice(i,i+2)==="00"?"01":"00")+full.slice(i+2);
 assert.throws(()=>verifyRuntimeCode(modified,references,parameters),/Deployed executable differs/);
});
