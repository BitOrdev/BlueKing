import fs from 'node:fs';
import assert from 'node:assert/strict';
import ganache from 'ganache';
import {createPublicClient,createWalletClient,http,getAddress,parseUnits} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {baseSepolia} from 'viem/chains';
import {localDb} from './scripts/local-db.mjs';
import app from './src/server/api.js';
const artifact=JSON.parse(fs.readFileSync('artifacts/BlueKingEscrow.json'));
const mock=JSON.parse(fs.readFileSync('artifacts/TestUSDC.json'));
const token=getAddress('0x036CbD53842c5426634e7929541eC2318f3dCF7e');
const fee=getAddress('0xdca349acb71144b738ff6f72c998bc461e5277b3');
const server=ganache.server({chain:{chainId:84532,hardfork:'shanghai'},wallet:{totalAccounts:5},logging:{quiet:true}});
await server.listen(0,'127.0.0.1');
try{
 const rpc='http://127.0.0.1:'+server.address().port;
 const keys=Object.values(server.provider.getInitialAccounts()).map(x=>x.secretKey),accounts=keys.map(privateKeyToAccount);
 const [oracle,a,b,c]=accounts;
 const reader=createPublicClient({chain:baseSepolia,transport:http(rpc),pollingInterval:50});
 const wc=account=>createWalletClient({chain:baseSepolia,transport:http(rpc),account});
 const confirm=async hash=>{const r=await reader.waitForTransactionReceipt({hash});assert.equal(r.status,'success');return r;};
 const write=async (account,address,abi,functionName,args)=>{const {request}=await reader.simulateContract({account,address,abi,functionName,args});return confirm(await wc(account).writeContract(request));};
 // Install ERC20 mock runtime at the official test USDC address in the LOCAL EVM.
 // Never touches Circle's real Base Sepolia contract.
 await reader.request({method:'evm_setAccountCode',params:[token,mock.deployedBytecode]});
 const escrow=(await confirm(await wc(oracle).deployContract({abi:artifact.abi,bytecode:artifact.bytecode,args:[token,oracle.address]}))).contractAddress;
 for(const x of [a,b,c])await write(oracle,token,mock.abi,'mint',[x.address,parseUnits('50',6)]);
 const DB=localDb(),env={DB,BLUEKING_TESTNET_RPC_URL:rpc,BLUEKING_TESTNET_ESCROW:escrow,BLUEKING_ORACLE_PRIVATE_KEY:keys[0],BLUEKING_AUTO_RELAY:'true'};
 const ak=crypto.randomUUID(),bk=crypto.randomUUID(),ck=crypto.randomUUID();
 const call=async(path,key,body)=>{const r=await app.fetch(new Request('https://blueking.test'+path,{headers:{'X-Player-Key':key,'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})}),env);return {status:r.status,body:await r.json()};};
 const ok=async(...args)=>{const r=await call(...args);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
 const proof=async(account,key,name,signer=account)=>{const expires=Math.floor(Date.now()/1000)+300;const message='BlueKing testnet wallet binding\nChain ID: 84532\nSession: '+key+'\nWallet: '+account.address+'\nExpires: '+expires+'\nThis signature only proves wallet ownership. It does not approve a token transfer.';return {name,wallet:account.address,expires,signature:await signer.signMessage({message}),size:2,entry:1};};
 const config=await ok('/api/testnet/config',ak);assert.equal(config.enabled,true);assert.equal(config.feeWallet,fee);assert.equal(config.autoRelay,false,"legacy relay setting must be ignored");
 // Even a wallet-authenticated payload cannot route a real-money or free match to testnet.
 for(const mode of ['mainnet','free']){
   const rejected=await call('/api/testnet/match',ck,{...(await proof(c,ck,'Charlie')),mode,private:true});
   assert.equal(rejected.status,409);
 }
 const bad=await call('/api/testnet/match',ck,await proof(a,ck,'Bad',c));assert.equal(bad.status,401);
 // A never-authorized seat can leave immediately, even if escrow RPC/config is unavailable.
 const early=await ok('/api/testnet/match',ck,{...(await proof(c,ck,'Charlie')),private:true});
 assert.equal(early.payment.canLeave,true);assert.equal(early.payment.admissionIssued,false);assert.equal(early.payment.joinSignature,undefined);
 const exitResponse=await app.fetch(new Request('https://blueking.test/api/room/'+early.id,{method:'POST',headers:{'X-Player-Key':ck,'Content-Type':'application/json'},body:JSON.stringify({action:'leave_unfunded',version:early.version})}),{DB});
 assert.equal(exitResponse.status,200);assert.deepEqual(await exitResponse.json(),{left:true,retired:false});
 assert.equal((await call('/api/room/'+early.id,ck,{action:'authorize_deposit',version:early.version})).status,403);
 const rebook=await ok('/api/testnet/match',ck,{...(await proof(c,ck,'Charlie')),private:true});assert.notEqual(rebook.id,early.id);
 assert.equal((await ok('/api/room/'+rebook.id,ck,{action:'leave_unfunded',version:rebook.version})).left,true);
 const one=await ok('/api/testnet/match',ak,await proof(a,ak,'Alice'));
 const two=await ok('/api/testnet/match',bk,await proof(b,bk,'Bob'));
 assert.equal(one.id,two.id);assert.equal(two.game.phase,'waiting');assert.equal(two.game.players.length,2);assert.equal(two.payment.funded.length,0);assert.equal(one.payment.joinSignature,undefined);assert.equal(one.payment.canDeposit,true);assert.equal(one.payment.admissionIssued,false);
 assert.equal((await call('/api/match',ck,{code:one.id,name:'Guest'})).status,409);
 const roomPath='/api/room/'+one.id;
 assert.equal((await call(roomPath,ck)).status,403);
 assert.equal((await call(roomPath,ak,{action:'roll',version:two.version})).status,409);
 assert.equal((await call(roomPath,ak,{action:'move',pawn:0,version:two.version})).status,409);
 assert.equal((await ok('/api/leaderboard',ak)).players.length,0);
 // Approving USDC is not a transfer, and cannot unlock the board.
 await write(a,token,mock.abi,'approve',[escrow,1000000n]);await reader.request({method:'evm_mine',params:[]});
 const approved=await ok(roomPath,ak);assert.equal(approved.game.phase,'waiting');assert.equal(approved.payment.funded.length,0);
 assert.equal((await call(roomPath,ak,{action:'roll',version:approved.version})).status,409);
 const authorize=async(seat,key)=>{const auth=await ok('/api/room/'+seat.id,key,{action:'authorize_deposit',version:seat.version});assert.ok(auth.payment.joinSignature);assert.equal(auth.payment.admissionIssued,true);return auth;};
 const deposit=async(p,key,seat)=>{await write(p,token,mock.abi,'approve',[escrow,1000000n]);const auth=await authorize(seat,key);await write(p,escrow,artifact.abi,'joinMatch',[auth.payment.matchId,2,1000000n,BigInt(auth.payment.joinDeadline),auth.payment.joinSignature]);await reader.request({method:'evm_mine',params:[]});};
 await deposit(a,ak,one);const fundedOne=await ok(roomPath,ak);
 assert.equal(fundedOne.game.phase,'waiting');assert.equal(fundedOne.payment.funded.length,1);
 assert.equal((await call(roomPath,ak,{action:'roll',version:fundedOne.version})).status,409);
 assert.equal((await call(roomPath,bk,{action:'move',pawn:0,version:fundedOne.version})).status,409);
 assert.equal((await ok('/api/leaderboard',ak)).players.length,0);
 assert.equal((await call(roomPath,ak,{action:'leave_unfunded',version:fundedOne.version})).status,409);
 // Unfunded guest leaves without affecting another player's deposited entry.
 assert.equal((await ok(roomPath,bk,{action:'leave_unfunded',version:fundedOne.version})).left,true);
 const remaining=await ok(roomPath,ak);assert.equal(remaining.game.phase,'waiting');assert.equal(remaining.payment.funded.length,1);assert.equal(remaining.game.players.length,1);
 const back=await ok('/api/testnet/match',bk,{...(await proof(b,bk,'Bob')),code:one.id});assert.equal(back.id,one.id);assert.equal(back.payment.joinSignature,undefined);
 await deposit(b,bk,back);
 const full=await ok(roomPath,ak);assert.equal(full.game.phase,'playing');assert.equal(full.payment.funded.length,2);assert.equal(full.payment.status,'funded');
 const feeBefore=await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[fee]});
 const prizeBefore=await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[a.address]});
 // Even with the legacy auto-relay environment flag enabled, finishing,
 // polling, and refreshing a room must never broadcast a settlement transaction.
 const nonceBefore=await reader.getTransactionCount({address:oracle.address});
 const final=await ok(roomPath,bk,{action:'leave',version:full.version});
 assert.equal(final.game.phase,'finished');assert.equal(final.game.winner,'red');
 assert.equal(final.payment.status,'awaiting_settlement');assert.equal(final.payment.winner,a.address);
 assert.ok(final.payment.resultSignature);assert.equal(final.payment.canSettle,true);assert.equal(final.payment.txHash,null);
 const winnerView=await ok(roomPath,ak);
 const loserView=await ok(roomPath,bk,{action:'payment_sync',version:final.version});
 for(const view of [winnerView,loserView]){assert.equal(view.payment.status,'awaiting_settlement');assert.equal(view.payment.canSettle,true);assert.equal(view.payment.winner,a.address);assert.ok(view.payment.resultSignature);assert.equal(view.payment.txHash,null);}
 await reader.request({method:'evm_mine',params:[]});await reader.request({method:'evm_mine',params:[]});
 const pending=await ok(roomPath,ak);assert.equal(pending.payment.status,'awaiting_settlement');
 assert.equal(await reader.getTransactionCount({address:oracle.address}),nonceBefore);
 assert.equal(await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[fee]}),feeBefore);
 assert.equal(await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[a.address]}),prizeBefore);
 assert.equal(await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[escrow]}),2000000n);
 // Simulate the explicit wallet confirmation: the loser submits the verified result.
 // The loser cannot change the winner and no oracle-sent gas transaction is used.
 await assert.rejects(reader.simulateContract({account:b,address:escrow,abi:artifact.abi,functionName:'settleMatch',args:[loserView.payment.matchId,b.address,loserView.payment.resultSignature]}));
 await write(b,escrow,artifact.abi,'settleMatch',[loserView.payment.matchId,loserView.payment.winner,loserView.payment.resultSignature]);
 await reader.request({method:'evm_mine',params:[]});
 const settled=await ok(roomPath,ak);assert.equal(settled.payment.status,'settled');assert.equal(settled.payment.canSettle,false);
 const settledLoser=await ok(roomPath,bk);assert.equal(settledLoser.payment.status,'settled');assert.equal(settledLoser.payment.canSettle,false);
 assert.equal(await reader.getTransactionCount({address:oracle.address}),nonceBefore);
 await assert.rejects(reader.simulateContract({account:a,address:escrow,abi:artifact.abi,functionName:'settleMatch',args:[winnerView.payment.matchId,winnerView.payment.winner,winnerView.payment.resultSignature]}));
 const ranks=await ok('/api/leaderboard',ak);assert.equal(ranks.me.points,8);assert.equal(ranks.me.wins,1);assert.equal(ranks.me.matches,1);
 assert.equal((await ok('/api/leaderboard',bk)).me.points,2);
 assert.equal((await ok('/api/leaderboard?wallet='+a.address,crypto.randomUUID())).me.points,8);
 assert.equal(await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[fee]})-feeBefore,100000n);
 assert.equal(await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[a.address]})-prizeBefore,1900000n);
 // A room with an outstanding signed authorization is retired, not recycled.
 const partial=await ok('/api/testnet/match',ak,{...(await proof(a,ak,'Alice')),private:true});
 const guest=await ok('/api/testnet/match',bk,{...(await proof(b,bk,'Bob')),code:partial.id});
 await deposit(a,ak,partial);const oldAuth=await authorize(guest,bk);
 const left=await ok('/api/room/'+partial.id,bk,{action:'leave_unfunded',version:oldAuth.version});assert.deepEqual(left,{left:true,retired:true});
 const closed=await ok('/api/room/'+partial.id,ak);assert.equal(closed.game.phase,'cancelled');assert.equal(closed.payment.status,'closed');assert.equal(closed.payment.funded.length,1);assert.equal(closed.payment.canDeposit,false);
 assert.equal((await call('/api/room/'+partial.id,bk,{action:'authorize_deposit',version:closed.version})).status,409);
 assert.equal((await call('/api/testnet/recovery',ak)).status,404);
 const next=await ok('/api/testnet/match',bk,{...(await proof(b,bk,'Bob')),private:true});assert.notEqual(next.id,partial.id);
 assert.equal((await ok('/api/room/'+next.id,bk,{action:'leave_unfunded',version:next.version})).left,true);
 // A room where nobody transfers tokens expires and never starts.
 const expiredSeat=await ok('/api/testnet/match',ck,{...(await proof(c,ck,'Charlie')),private:true});
 assert.equal(expiredSeat.game.phase,'waiting');assert.equal(expiredSeat.payment.funded.length,0);
 await reader.request({method:'evm_increaseTime',params:[901]});await reader.request({method:'evm_mine',params:[]});await reader.request({method:'evm_mine',params:[]});
 const expired=await ok('/api/room/'+expiredSeat.id,ck);assert.equal(expired.game.phase,'cancelled');assert.equal(expired.payment.status,'refundable');
 assert.equal((await call('/api/room/'+expiredSeat.id,ck,{action:'roll',version:expired.version})).status,409);
 assert.equal((await ok('/api/leaderboard',ck)).me,null);
 const refundable=await ok('/api/room/'+partial.id,ak);assert.equal(refundable.payment.status,'refundable');assert.equal(refundable.payment.refundClaimed,false);
 const refundBefore=await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[a.address]});
 const refundFeeBefore=await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[fee]});
 await write(a,escrow,artifact.abi,'refund',[refundable.payment.matchId]);await reader.request({method:'evm_mine',params:[]});
 const refunded=await ok('/api/room/'+partial.id,ak,{action:'payment_sync',version:refundable.version});assert.equal(refunded.payment.refundClaimed,true);
 assert.equal(await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[a.address]})-refundBefore,1000000n);
 assert.equal(await reader.readContract({address:token,abi:mock.abi,functionName:'balanceOf',args:[fee]})-refundFeeBefore,0n);
 const reuse=await ok('/api/testnet/match',ak,{...(await proof(a,ak,'Alice')),private:true,entry:refunded.payment.entry,size:refunded.game.size});assert.notEqual(reuse.id,partial.id);assert.equal(reuse.game.phase,'waiting');assert.equal(reuse.payment.entry,refunded.payment.entry);assert.equal(reuse.payment.funded.length,0);
 assert.equal((await ok('/api/leaderboard',ak)).me.points,8);
 console.log('Payment integration passed: unpaid exits, no signing on reservation, funded seat retention, retirement of issued admissions, removed recovery route, full no-fee refunds and fresh room reservation; funding locks, paid-only scoring, signed wallet ownership, actual local EVM deposits, funded kickoff and manual-only settlement: zero automatic transactions despite legacy flag, loser wallet submits once, both views confirm, exact 1.90/0.10 tUSDC distribution.');
}finally{await server.close();}
