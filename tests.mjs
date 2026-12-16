import {readFileSync} from 'node:fs';
import test from 'node:test';import assert from 'node:assert/strict';
import {createGame,makePlayer,roll,move,legal,autoMove,forfeit,ROUTE,pawnCoord} from './src/domain/game/engine.js';
const setup=()=>createGame([makePlayer('a','A','red'),makePlayer('b','B','yellow')]);
test('track is unique and correct length',()=>{assert.equal(ROUTE.length,52);assert.equal(new Set(ROUTE.map(String)).size,52);assert.deepEqual(pawnCoord('red',56,0),[7,6]);});
test('six opens yard and grants extra roll',()=>{const g=setup();roll(g,6);assert.deepEqual(legal(g),[0,1,2,3]);move(g,0);assert.equal(g.players[0].pawns[0],0);assert.equal(g.turn,0);});
test('non-six in yard advances turn',()=>{const g=setup();roll(g,4);assert.equal(g.turn,1);assert.equal(g.stage,'roll');});
test('capture sends opponent home',()=>{const g=setup();g.players[0].pawns[0]=29;g.players[1].pawns[0]=4;roll(g,1);move(g,0);assert.equal(g.players[1].pawns[0],-1);assert.equal(g.turn,0);});
test('safe squares prevent capture',()=>{const g=setup();g.players[0].pawns[0]=25;g.players[1].pawns[0]=0;roll(g,1);move(g,0);assert.equal(g.players[1].pawns[0],0);});
test('exact roll and first winner',()=>{const g=setup();g.players[0].pawns=[56,56,56,54];roll(g,4);assert.equal(g.turn,1);g.turn=0;roll(g,2);move(g,3);assert.equal(g.phase,'finished');assert.equal(g.winner,'red');});
test('forfeit awards remaining player',()=>{const g=setup();forfeit(g,0);assert.equal(g.winner,'yellow');});
test('auto play can finish a game',()=>{const g=setup();for(let i=0;i<10000&&g.phase==='playing';i++)autoMove(g);assert.equal(g.phase,'finished');});

import {planPawnMotion,captureArc,settlementPresentation} from './src/features/game/pawn-motion.js';
const routeIndex=(c,v)=>(['red','blue','yellow','green'].indexOf(c)*13+v)%52;
const point=(c,v,i=0)=>{const [r,col]=pawnCoord(c,v,i);return {r,c:col,v}};
const change=(color,from,to,forfeited=false)=>({color,from:point(color,from),to:point(color,to),present:true,forfeited});
test('capture waits for the attacker to land and returns on a curved path',()=>{
  const moves=planPawnMotion([change('yellow',4,-1),change('red',29,30)],routeIndex);
  assert.equal(moves[0].kind,'advance');assert.equal(moves[1].kind,'capture');assert.equal(moves[1].delay,moves[0].duration);
  assert.deepEqual(captureArc(moves[1].from,moves[1].to,0),{r:moves[1].from.r,c:moves[1].from.c});
  assert.deepEqual(captureArc(moves[1].from,moves[1].to,1),{r:moves[1].to.r,c:moves[1].to.c});
  const m=captureArc(moves[1].from,moves[1].to,.5);assert.ok(m.r>=0&&m.r<=15&&m.c>=0&&m.c<=15);
});
test('a single completed pawn celebrates, but a stack shift and forfeit do not',()=>{
  const home=planPawnMotion([change('red',55,56)],routeIndex)[0];assert.equal(home.celebrate,true);
  assert.equal(planPawnMotion([change('red',56,56)],routeIndex)[0].celebrate,undefined);
  assert.equal(planPawnMotion([change('red',29,-1,true)],routeIndex)[0].kind,'instant');
});
test('both result sides use the same settlement state; no settlement on unranked games',()=>{
  assert.equal(settlementPresentation(null,'finished'),null);
  assert.equal(settlementPresentation({status:'funded'},'playing'),null);
  const pending=settlementPresentation({status:'awaiting_settlement',canSettle:true,resultSignature:'0xabc'},'finished');assert.equal(pending.canSubmit,true);assert.equal(pending.label,'Manual settlement required');assert.match(pending.detail,/confirm it in their wallet/);
  assert.equal(settlementPresentation({status:'awaiting_settlement',canSettle:false},'finished').canSubmit,false);
  assert.equal(settlementPresentation({status:'settled'},'finished').state,'settled');
  assert.equal(settlementPresentation({status:'refundable'},'finished').canSubmit,false);
});

import {isSettledMatch,createSettlementReturn} from './src/features/payments/settlement-return.js';
test('only a confirmed settled paid match triggers the lobby return',()=>{
  for(const status of ['funding','funded','awaiting_settlement','closed','refundable'])assert.equal(isSettledMatch({id:'A',payment:{status,txHash:'0x123'}},{phase:'finished'}),false);
  assert.equal(isSettledMatch({id:'A',payment:{status:'settled'}},{phase:'finished'}),true);
  assert.equal(isSettledMatch({id:'A',payment:{status:'settled'}},{phase:'playing'}),false);
  assert.equal(isSettledMatch({id:'A'},{phase:'finished'}),false);
});
function fakeLobbyReturn(state){
  let notices=0,returns=[],next=0;const jobs=new Map();
  const controller=createSettlementReturn({read:()=>state,onNotice:()=>notices++,onReturn:id=>returns.push(id),setTimer:(fn,ms)=>{const id=++next;jobs.set(id,{fn,ms});return id;},clearTimer:id=>jobs.delete(id)});
  const fire=()=>{const [id,job]=jobs.entries().next().value;jobs.delete(id);job.fn();};
  return {controller,jobs,fire,returns,notices:()=>notices};
}
test('both winner and loser independently return once settlement is confirmed',()=>{
  for(const won of [true,false]){
    const state={id:'match',settled:false,busy:false,motionRemaining:0,won},t=fakeLobbyReturn(state);
    t.controller.update();assert.equal(t.jobs.size,0);
    state.settled=true;state.motionRemaining=450;t.controller.update();t.controller.update();
    assert.equal(t.notices(),1);assert.equal(t.jobs.size,1);assert.equal([...t.jobs.values()][0].ms,2650);
    state.motionRemaining=0;t.fire();assert.deepEqual(t.returns,['match']);assert.equal(t.jobs.size,0);
  }
});
test('settlement return waits for wallet confirmation and cannot discard a replacement room',()=>{
  const state={id:'A',settled:true,busy:true,motionRemaining:0},t=fakeLobbyReturn(state);
  t.controller.update();assert.equal(t.jobs.size,0);
  state.busy=false;t.controller.update();assert.equal(t.jobs.size,1);
  state.busy=true;t.fire();assert.equal(t.returns.length,0);
  state.busy=false;t.controller.update();assert.equal(t.notices(),1);
  state.id='B';state.settled=false;t.fire();assert.equal(t.returns.length,0);
  state.settled=true;t.controller.update();t.controller.cancel();assert.equal(t.jobs.size,0);
});

import {modeState} from './src/domain/game/modes.js';
test('three distinct modes have explicit routes and no Mainnet fallback',()=>{
  for(const testnetEnabled of [true,false]){
    const mainnet=modeState('mainnet',testnetEnabled),testnet=modeState('testnet',testnetEnabled),free=modeState('free',testnetEnabled);
    assert.equal(mainnet.available,false);assert.equal(mainnet.route,null);assert.equal(mainnet.practice,false);
    assert.equal(testnet.available,testnetEnabled);assert.equal(testnet.route,'/api/testnet/match');assert.equal(testnet.requiresWallet,true);assert.equal(testnet.practice,false);
    assert.equal(free.available,true);assert.equal(free.route,'/api/match');assert.equal(free.requiresWallet,false);assert.equal(free.practice,true);
  }
  assert.equal(modeState('unknown',true),null);
});

import {networkForMode,ensureWalletNetwork,networkRequestError} from './src/features/wallet/network.js';
function mockNetwork({initial='0x1',known=true,addSwitches=false,decline=false,ignoreSwitch=false}={}){
  const requests=[];
  let chainId=initial,hasChain=known;
  const p={requests,async request({method,params}){
    requests.push({method,params});
    if(method==='eth_chainId')return chainId;
    if(method==='wallet_switchEthereumChain'){
      if(decline)throw Object.assign(new Error('Rejected'),{code:4001});
      if(!hasChain)throw Object.assign(new Error('Unknown chain'),{code:4902});
      if(!ignoreSwitch)chainId=params[0].chainId;
      return null;
    }
    if(method==='wallet_addEthereumChain'){hasChain=true;if(addSwitches)chainId=params[0].chainId;return null;}
    throw Error('Unexpected wallet method: '+method);
  }};
  return p;
}
test('Base Mainnet and Sepolia request only the verified chain switch',async()=>{
  for(const [mode,chain] of [['mainnet','0x2105'],['testnet','0x14a34']]){
    const p=mockNetwork(),result=await ensureWalletNetwork(p,mode);
    assert.deepEqual(result,{chainId:chain,changed:true});
    assert.deepEqual(p.requests.map(r=>r.method),['eth_chainId','wallet_switchEthereumChain','eth_chainId']);
    assert.deepEqual(p.requests[1].params,[{chainId:chain}]);
  }
});
test('unknown network falls back to add, switches only if necessary, and verifies',async()=>{
  for(const mode of ['mainnet','testnet'])for(const addSwitches of [true,false]){
    const p=mockNetwork({known:false,addSwitches}),target=networkForMode(mode),result=await ensureWalletNetwork(p,mode);
    assert.equal(result.chainId,target.chainId);
    const add=p.requests.find(r=>r.method==='wallet_addEthereumChain');
    assert.deepEqual(add.params,[{chainId:target.chainId,chainName:target.chainName,nativeCurrency:{name:'Ether',symbol:'ETH',decimals:18},rpcUrls:[target.rpcUrl],blockExplorerUrls:[target.explorer]}]);
    assert.equal(p.requests.filter(r=>r.method==='wallet_switchEthereumChain').length,addSwitches?1:2);
  }
});
test('rejected switch does not trigger an add or report success; unconfirmed chain fails closed',async()=>{
  const p=mockNetwork({decline:true});
  await assert.rejects(ensureWalletNetwork(p,'testnet'),e=>networkRequestError(e)==='Network request declined in your wallet.');
  assert.deepEqual(p.requests.map(r=>r.method),['eth_chainId','wallet_switchEthereumChain']);
  await assert.rejects(ensureWalletNetwork(mockNetwork({ignoreSwitch:true}),'mainnet'),/did not confirm Base Mainnet/);
});
test('Free Play is wallet-independent and an already-selected chain needs no prompt',async()=>{
  const p=mockNetwork({initial:'0x14a34'});
  assert.deepEqual(await ensureWalletNetwork(p,'free'),{chainId:null,changed:false});
  assert.equal(p.requests.length,0);
  assert.deepEqual(await ensureWalletNetwork(p,'testnet'),{chainId:'0x14a34',changed:false});
  assert.deepEqual(p.requests.map(r=>r.method),['eth_chainId']);
});
