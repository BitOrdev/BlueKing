import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ganache from 'ganache';
import {createPublicClient,createWalletClient,custom, getAddress, keccak256,toHex,parseUnits} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {baseSepolia} from 'viem/chains';
const escrowArtifact=JSON.parse(fs.readFileSync('artifacts/BlueKingEscrow.json'));
const tokenArtifact=JSON.parse(fs.readFileSync('artifacts/TestUSDC.json'));
const feeWallet=getAddress('0xdca349acb71144b738ff6f72c998bc461e5277b3');
const joinTypes={Join:[{name:'matchId',type:'bytes32'},{name:'player',type:'address'},{name:'size',type:'uint8'},{name:'entry',type:'uint96'},{name:'joinDeadline',type:'uint64'}]};
const resultTypes={Result:[{name:'matchId',type:'bytes32'},{name:'winner',type:'address'}]};
const provider=ganache.provider({chain:{chainId:84532,hardfork:'shanghai'},wallet:{totalAccounts:7},logging:{quiet:true}});
const accounts=Object.values(provider.getInitialAccounts()).map(a=>privateKeyToAccount(a.secretKey));
const oracle=accounts[0],players=accounts.slice(1,5),outsider=accounts[5];
const reader=createPublicClient({chain:baseSepolia,transport:custom(provider),pollingInterval:50});
const wc=a=>createWalletClient({account:a,chain:baseSepolia,transport:custom(provider)});
const confirm=async hash=>{const x=await reader.waitForTransactionReceipt({hash});assert.equal(x.status,'success');return x;};
let token,escrow;
const erc=(name,args)=>reader.readContract({address:token,abi:tokenArtifact.abi,functionName:name,args});
const read=(name,args=[])=>reader.readContract({address:escrow,abi:escrowArtifact.abi,functionName:name,args});
async function write(account,address,abi,functionName,args){
  const {request}=await reader.simulateContract({account,address,abi,functionName,args});
  return confirm(await wc(account).writeContract(request));
}
const domain=()=>({name:'BlueKing',version:'1',chainId:84532,verifyingContract:escrow});
let serial=0;const id=()=>keccak256(toHex('match-'+(++serial)));
const stake=n=>parseUnits(String(n),6);
const timestamp=async()=>Number((await reader.getBlock()).timestamp);
async function startFixture(){
 token=(await confirm(await wc(oracle).deployContract({abi:tokenArtifact.abi,bytecode:tokenArtifact.bytecode}))).contractAddress;
 escrow=(await confirm(await wc(oracle).deployContract({abi:escrowArtifact.abi,bytecode:escrowArtifact.bytecode,args:[token,oracle.address]}))).contractAddress;
 for(const p of [...players,outsider])await write(oracle,token,tokenArtifact.abi,'mint',[p.address,stake(1000)]);
}
const permit=(matchId,player,size,entry,joinDeadline,signer=oracle)=>signer.signTypedData({domain:domain(),types:joinTypes,primaryType:'Join',message:{matchId,player:player.address,size,entry,joinDeadline:BigInt(joinDeadline)}});
const result=(matchId,winner,signer=oracle)=>signer.signTypedData({domain:domain(),types:resultTypes,primaryType:'Result',message:{matchId,winner}});
async function fund(matchId,player,size,entry,dl){
 await write(player,token,tokenArtifact.abi,'approve',[escrow,entry]);
 const s=await permit(matchId,player,size,entry,dl);
 await write(player,escrow,escrowArtifact.abi,'joinMatch',[matchId,size,entry,BigInt(dl),s]);
}
async function moveTime(secs){await provider.request({method:'evm_increaseTime',params:[secs]});await provider.request({method:'evm_mine',params:[]});}
test('BlueKing Solidity escrow: deployed to local EVM with Base Sepolia chain ID',async t=>{
 await startFixture();
 await t.test('immutable fee, token, trusted signer and exact configured 5%',async()=>{
  assert.equal(await read('FEE_BPS'),500n);assert.equal(await read('FEE_RECIPIENT'),feeWallet);
  assert.equal(await read('TOKEN'),getAddress(token));assert.equal(await read('ORACLE'),oracle.address);
 });
 await t.test('2-player $1: unauthorized admission, duplicate deposits, early/outside/forged results rejected; exact 95/5 payout',async()=>{
  const m=id(),entry=stake(1),dl=await timestamp()+900;
  await write(players[0],token,tokenArtifact.abi,'approve',[escrow,entry]);
  const bad=await permit(m,players[0],2,entry,dl,outsider);
  await assert.rejects(write(players[0],escrow,escrowArtifact.abi,'joinMatch',[m,2,entry,BigInt(dl),bad]));
  await fund(m,players[0],2,entry,dl);
  assert.equal((await read('getMatch',[m]))[0],1);
  const good=await permit(m,players[0],2,entry,dl);
  await assert.rejects(write(players[0],escrow,escrowArtifact.abi,'joinMatch',[m,2,entry,BigInt(dl),good]));
  const won=await result(m,players[0].address);
  await assert.rejects(write(players[0],escrow,escrowArtifact.abi,'settleMatch',[m,players[0].address,won]));
  await assert.rejects(write(players[0],escrow,escrowArtifact.abi,'refund',[m]));
  await fund(m,players[1],2,entry,dl);
  assert.equal((await read('getMatch',[m]))[0],2);
  await assert.rejects(write(outsider,escrow,escrowArtifact.abi,'settleMatch',[m,outsider.address,await result(m,outsider.address)]));
  await assert.rejects(write(outsider,escrow,escrowArtifact.abi,'settleMatch',[m,players[0].address,await result(m,players[0].address,outsider)]));
  const before=await erc('balanceOf',[players[0].address]),feeBefore=await erc('balanceOf',[feeWallet]);
  await write(outsider,escrow,escrowArtifact.abi,'settleMatch',[m,players[0].address,won]);
  assert.equal(await erc('balanceOf',[players[0].address])-before,1900000n);
  assert.equal(await erc('balanceOf',[feeWallet])-feeBefore,100000n);
  assert.equal((await read('getMatch',[m]))[0],3);
  await assert.rejects(write(outsider,escrow,escrowArtifact.abi,'settleMatch',[m,players[0].address,won]));
  await assert.rejects(write(players[0],escrow,escrowArtifact.abi,'refund',[m]));
 });
 for(const denomination of [5,10,100])await t.test('4-player '+denomination+' tUSDC: exact 95% + 5% split',async()=>{
  const m=id(),entry=stake(denomination),dl=await timestamp()+900;
  for(const p of players)await fund(m,p,4,entry,dl);
  const before=await erc('balanceOf',[players[2].address]),feeBefore=await erc('balanceOf',[feeWallet]);
  await write(oracle,escrow,escrowArtifact.abi,'settleMatch',[m,players[2].address,await result(m,players[2].address)]);
  assert.equal(await erc('balanceOf',[players[2].address])-before,entry*4n*95n/100n);
  assert.equal(await erc('balanceOf',[feeWallet])-feeBefore,entry*4n*5n/100n);
 });
 await t.test('one funded seat: expiry permits full refund, no platform fee, no duplicate refunds',async()=>{
  const m=id(),entry=stake(5),dl=await timestamp()+60;
  const balance=await erc('balanceOf',[players[0].address]),feeBefore=await erc('balanceOf',[feeWallet]);
  await fund(m,players[0],2,entry,dl);await moveTime(61);
  await write(players[0],escrow,escrowArtifact.abi,'refund',[m]);
  assert.equal(await erc('balanceOf',[players[0].address]),balance);
  assert.equal(await erc('balanceOf',[feeWallet]),feeBefore);
  await assert.rejects(write(players[0],escrow,escrowArtifact.abi,'refund',[m]));
 });
 await t.test('fully-funded match: no settlement after deadline, all participants reclaim full deposits',async()=>{
  const m=id(),entry=stake(10),dl=await timestamp()+900;
  const balance=await erc('balanceOf',[players[1].address]),feeBefore=await erc('balanceOf',[feeWallet]);
  await fund(m,players[0],2,entry,dl);await fund(m,players[1],2,entry,dl);
  await moveTime(86401);
  await assert.rejects(write(outsider,escrow,escrowArtifact.abi,'settleMatch',[m,players[0].address,await result(m,players[0].address)]));
  await write(players[0],escrow,escrowArtifact.abi,'refund',[m]);await write(players[1],escrow,escrowArtifact.abi,'refund',[m]);
  assert.equal(await erc('balanceOf',[players[1].address]),balance);
  assert.equal(await erc('balanceOf',[feeWallet]),feeBefore);
  assert.equal(await erc('balanceOf',[escrow]),0n);
 });
});
test.after(()=>provider.disconnect());
