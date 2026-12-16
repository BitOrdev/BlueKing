import {PUBLIC_CONFIG} from './src/config/public.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import solc from 'solc';
import ganache from 'ganache';
import {createPublicClient,createWalletClient,http,getAddress,keccak256,parseUnits} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {base} from 'viem/chains';
import {localDb} from './scripts/local-db.mjs';
import app from './src/server/api.js';
import {expectedRuntime,verifyRuntimeCode} from './src/domain/payments/mainnet-verification.js';
const references=JSON.parse(fs.readFileSync('artifacts/MainnetRuntimeReference.json'));

// Local EVM only: compile the matching Mainnet variant and emulate its pinned address.
const file='contracts/BlueKingEscrow.sol';
const source=fs.readFileSync('contracts/BlueKingEscrowMainnet.sol','utf8');
const input={language:'Solidity',sources:{[file]:{content:source}},settings:{optimizer:{enabled:true,runs:200},evmVersion:'shanghai',outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}};
const output=JSON.parse(solc.compile(JSON.stringify(input),{import:p=>({contents:fs.readFileSync('node_modules/'+p,'utf8')})}));
assert.ok(!output.errors?.some(e=>e.severity==='error'),JSON.stringify(output.errors));
const compiled=output.contracts[file].BlueKingEscrow;
const mock=JSON.parse(fs.readFileSync('artifacts/TestUSDC.json'));
const token=getAddress('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
const escrow=PUBLIC_CONFIG.mainnet.escrow;
const fee=getAddress('0xdca349acb71144b738ff6f72c998bc461e5277b3');
const server=ganache.server({chain:{chainId:8453,hardfork:'shanghai'},wallet:{totalAccounts:4},logging:{quiet:true}});
await server.listen(0,'127.0.0.1');
try{
 const rpc='http://127.0.0.1:'+server.address().port,keys=Object.values(server.provider.getInitialAccounts()).map(x=>x.secretKey),[oracle,a,b,c]=keys.map(privateKeyToAccount);
 const reader=createPublicClient({chain:base,transport:http(rpc),pollingInterval:50});
 const wc=account=>createWalletClient({chain:base,transport:http(rpc),account});
 const confirm=async hash=>{const r=await reader.waitForTransactionReceipt({hash});assert.equal(r.status,'success');return r;};
 const write=async(account,address,abi,functionName,args)=>{const {request}=await reader.simulateContract({account,address,abi,functionName,args});return confirm(await wc(account).writeContract(request));};
 await reader.request({method:'evm_setAccountCode',params:[token,mock.deployedBytecode]});
 const temp=(await confirm(await wc(oracle).deployContract({abi:compiled.abi,bytecode:'0x'+compiled.evm.bytecode.object,args:[token,oracle.address]}))).contractAddress;
 const deployed=await reader.getBytecode({address:temp});assert.ok(verifyRuntimeCode(deployed,references,{escrow:temp,token,oracle:oracle.address}).codeHash);
 const reference=references.find(x=>x.profile.includes('shanghai optimizer 200')&&x.libraryVersion==='5.4.0'&&(x.metadataMode==='none')===process.argv.includes('--no-cbor'));
 const runtime=expectedRuntime(reference,{escrow,token,oracle:oracle.address});await reader.request({method:'evm_setAccountCode',params:[escrow,runtime]});
 for(const account of [a,b,c])await write(oracle,token,mock.abi,'mint',[account.address,parseUnits('10',6)]);
 const DB=localDb(),env={DB,BLUEKING_MAINNET_RPC_URL:rpc,BLUEKING_MAINNET_ORACLE_PRIVATE_KEY:keys[0],BLUEKING_MAINNET_VERIFIED_CODE_HASH:keccak256(runtime),BLUEKING_MAINNET_ENABLED:'true'};
 const ak=crypto.randomUUID(),bk=crypto.randomUUID(),ck=crypto.randomUUID();
 const call=async(path,key,body,e=env)=>{const r=await app.fetch(new Request('https://blueking.test'+path,{headers:{'X-Player-Key':key,'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})}),e);return {status:r.status,body:await r.json()};};
 const ok=async(...args)=>{const r=await call(...args);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
 const proof=async(account,key,mode='mainnet')=>{const expires=Math.floor(Date.now()/1000)+300;const message='BlueKing '+mode+' wallet binding\nChain ID: '+(mode==='mainnet'?8453:84532)+'\nSession: '+key+'\nWallet: '+account.address+'\nExpires: '+expires+'\nThis signature only proves wallet ownership. It does not approve a token transfer.';return {name:'Player',wallet:account.address,expires,signature:await account.signMessage({message}),size:2,entry:1,mode:'mainnet'};};
 const publicConfig=await call('/api/mainnet/config',ak);assert.equal(publicConfig.body.enabled,true);assert.equal(publicConfig.body.verified,true);
 assert.equal((await call('/api/mainnet/setup',ak,{wallets:[a.address,b.address],confirmOwned:true})).status,404);
 const first=await ok('/api/mainnet/config',ak);assert.equal(first.enabled,true);assert.equal(first.verified,true);
 // A separate anonymous player can see the verified config, but cannot reserve a seat without their wallet proof.
 assert.equal((await call('/api/mainnet/config',bk)).body.enabled,true);
 assert.equal((await call('/api/mainnet/match',ak,{name:'Player',size:2,entry:1,mode:'mainnet'})).status,401);
 assert.equal((await call('/api/mainnet/match',ak,await proof(a,bk))).status,401);
 // Exercise the original Site’s Sepolia signer reuse without accessing any production secret.
 const reused={...env,BLUEKING_MAINNET_ORACLE_PRIVATE_KEY:'',BLUEKING_MAINNET_REUSE_TESTNET_ORACLE:'true',BLUEKING_ORACLE_PRIVATE_KEY:keys[0]};
 const reusedConfig=await ok('/api/mainnet/config',ak,undefined,reused);assert.equal(reusedConfig.enabled,true);assert.equal(reusedConfig.oracle,oracle.address);
 const wrongSigner=(await call('/api/mainnet/config',ak,undefined,{...reused,BLUEKING_ORACLE_PRIVATE_KEY:keys[3]})).body;assert.equal(wrongSigner.enabled,false);assert.equal(wrongSigner.verified,false);assert.equal(wrongSigner.codeHash,null);
 assert.equal((await call('/api/mainnet/config',ak,undefined,{...reused,BLUEKING_MAINNET_REUSE_TESTNET_ORACLE:'false'})).body.enabled,false);
 // A dead primary endpoint must fall back to the working local RPC.
 const fallbackConfig=await ok('/api/mainnet/config',ak,undefined,{...env,BLUEKING_MAINNET_RPC_URL:'http://localhost:1',BLUEKING_MAINNET_RPC_FALLBACKS:rpc});assert.equal(fallbackConfig.verified,true);assert.equal(fallbackConfig.enabled,true);assert.equal(fallbackConfig.rpcProvider,'127.0.0.1');
 const noPin=await ok('/api/mainnet/config',ak,undefined,{...env,BLUEKING_MAINNET_VERIFIED_CODE_HASH:''});assert.equal(noPin.verified,true);assert.equal(noPin.codeHash,keccak256(runtime));
 const config=await ok('/api/mainnet/config',ak);assert.equal(config.enabled,true);assert.equal(config.verified,true);assert.equal(config.chainId,8453);assert.equal(config.escrow,escrow);assert.equal(config.token,token);assert.equal(config.oracle,oracle.address);assert.equal(config.feeWallet,fee);
 for(const blocked of [{...env,BLUEKING_MAINNET_ENABLED:'false'},{...env,BLUEKING_MAINNET_VERIFIED_CODE_HASH:'0x'+'1'.repeat(64)},{...env,BLUEKING_MAINNET_ORACLE_PRIVATE_KEY:''}]){
   const blockedConfig=(await call('/api/mainnet/config',ak,undefined,blocked)).body;assert.equal(blockedConfig.enabled,false);if(blocked.BLUEKING_MAINNET_VERIFIED_CODE_HASH!==env.BLUEKING_MAINNET_VERIFIED_CODE_HASH){assert.equal(blockedConfig.verified,false);assert.equal(blockedConfig.codeHash,null);}
   assert.ok([403,503].includes((await call('/api/mainnet/match',ak,await proof(a,ak),blocked)).status));
 }
 assert.equal((await call('/api/mainnet/match',ak,await proof(a,ak,'testnet'))).status,401);
 assert.equal((await call('/api/mainnet/match',ak,{...(await proof(a,ak)),entry:3})).status,400);
 assert.equal((await call('/api/mainnet/match',ak,{...(await proof(a,ak)),size:3})).status,400);
 const one=await ok('/api/mainnet/match',ak,await proof(a,ak),reused),two=await ok('/api/mainnet/match',bk,await proof(b,bk),reused);
 assert.equal(one.id,two.id);assert.equal(one.payment.verified,true);assert.equal(one.payment.codeHash,keccak256(runtime));assert.equal(two.payment.codeHash,keccak256(runtime));assert.equal(one.payment.mode,'mainnet');assert.equal(one.payment.chainId,8453);
 assert.equal((await call('/api/match',ck,{code:one.id,size:2,name:'Free'})).status,409);
 const path='/api/room/'+one.id;assert.equal((await call(path,ck,undefined,reused)).status,403);assert.equal((await call(path,ck,{action:'authorize_deposit',version:two.version},reused)).status,403);assert.equal((await call(path,ak,{action:'authorize_deposit',version:two.version},{...reused,BLUEKING_MAINNET_ENABLED:'false'})).status,503);assert.equal((await call(path,ak,{action:'roll',version:two.version})).status,409);
 for(const [account,key] of [[a,ak],[b,bk]]){
   await write(account,token,mock.abi,'approve',[escrow,1000000n]);
   const live=await ok(path,key,undefined,reused);assert.equal(live.payment.verified,true);assert.equal(live.payment.codeHash,keccak256(runtime));assert.equal(live.game.phase,'waiting');
   const auth=await ok(path,key,{action:'authorize_deposit',version:live.version},reused);assert.equal(auth.payment.verified,true);assert.equal(auth.payment.codeHash,live.payment.codeHash);
   await write(account,escrow,compiled.abi,'joinMatch',[auth.payment.matchId,2,1000000n,BigInt(auth.payment.joinDeadline),auth.payment.joinSignature]);
   await reader.request({method:'evm_mine',params:[]});
 }
 const full=await ok(path,ak,undefined,reused);assert.equal(full.game.phase,'playing');assert.equal(full.payment.funded.length,2);
 const finished=await ok(path,bk,{action:'leave',version:full.version},reused);assert.equal(finished.payment.status,'awaiting_settlement');
 const nonce=await reader.getTransactionCount({address:oracle.address});
 assert.equal((await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[escrow]})),2000000n);
 await write(b,escrow,compiled.abi,'settleMatch',[finished.payment.matchId,finished.payment.winner,finished.payment.resultSignature]);
 await reader.request({method:'evm_mine',params:[]});assert.equal((await ok(path,ak,undefined,reused)).payment.status,'settled');assert.equal(await reader.getTransactionCount({address:oracle.address}),nonce);
 assert.equal(await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[fee]}),100000n);
 assert.equal(await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[a.address]}),10900000n);
 assert.equal((await ok('/api/leaderboard?mode=mainnet',ak)).me.points,8);assert.equal((await ok('/api/leaderboard?mode=testnet',ak)).players.length,0);
 // Matchmaking offers the same contract-supported configurations as Testnet.
 const four=await ok('/api/mainnet/match',ck,{...(await proof(c,ck)),size:4,entry:5,private:true},reused);
 assert.equal(four.game.size,4);assert.equal(four.payment.entry,5);assert.equal(four.game.phase,'waiting');
 console.log('Mainnet simulated chain passed: public admission with wallet/session proofs and room isolation, exact bytecode, shared server oracle, funding lock, Testnet-style matchmaking, manual settlement, 95/5 distribution and isolated standings.');
}finally{await server.close();}
