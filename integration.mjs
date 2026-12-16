import {PUBLIC_CONFIG} from './src/config/public.js';
import {localDb} from './scripts/local-db.mjs';import app from './src/server/api.js';import assert from 'node:assert/strict';const DB=localDb();
const a=crypto.randomUUID(),b=crypto.randomUUID(),c=crypto.randomUUID(),d=crypto.randomUUID();
async function get(path,key,body){const r=await app.fetch(new Request('https://base-ludo.test'+path,{headers:{'X-Player-Key':key,'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})}),{DB,BLUEKING_MAINNET_RPC_URL:'http://127.0.0.1:1'});return [r.status,await r.json()];}
// Unavailable Mainnet must not create free/testnet rooms or request funds.
const [mainnetConfigStatus,mainnetConfig]=await get('/api/mainnet/config',a);
assert.equal(mainnetConfigStatus,200);assert.equal(mainnetConfig.enabled,false);assert.equal(mainnetConfig.mode,"mainnet");assert.equal(mainnetConfig.chainId,8453);assert.equal(mainnetConfig.escrow,PUBLIC_CONFIG.mainnet.escrow);assert.equal(mainnetConfig.token,"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
for(const body of [{name:'Alice',size:2},{name:'Alice',size:2,mode:'mainnet',private:true},{name:'Alice',size:2,mode:'mainnet',code:'TESTROOM01'}]){
  assert.equal((await get('/api/mainnet/match',a,body))[0],503);
}
assert.equal((await get('/api/match',a,{name:'Alice',size:2,mode:'mainnet'}))[0],409);
assert.equal((await get('/api/match',a,{name:'Alice',size:2,mode:'testnet'}))[0],409);
assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM rooms').bind().first()).n,0);
let [status,one]=await get('/api/match',a,{name:'Alice',size:2,mode:'free'});assert.equal(status,200);assert.equal(one.game.phase,'waiting');assert.equal(one.game.players[0].key,undefined);
let [s2,two]=await get('/api/match',b,{name:'Bob',size:2});assert.equal(s2,200);assert.equal(two.id,one.id);assert.equal(two.game.phase,'playing');
let [s3,r3]=await get('/api/room/'+one.id,a);assert.equal(r3.game.players.length,2);assert.equal(r3.me,0);assert.equal((await get('/api/room/'+one.id,b,{action:'roll',version:r3.version}))[0],409);
let [s4,r4]=await get('/api/room/'+one.id,a,{action:'roll',version:r3.version});assert.equal(s4,200);assert.ok(r4.game.die>=1&&r4.game.die<=6);assert.equal(r4.version,r3.version+1);
assert.equal((await get('/api/room/'+one.id,c))[0],403);
const [s5,r5]=await get('/api/room/'+one.id,b,{action:'leave',version:r4.version});assert.equal(s5,200);assert.equal(r5.left,true);
const [s6,r6]=await get('/api/room/'+one.id,a);assert.equal(r6.game.winner,'red');
const [s7,privateRoom]=await get('/api/match',c,{size:4,name:'C',private:true});assert.equal(s7,200);
const [s8,publicRoom]=await get('/api/match',d,{size:4,name:'D'});assert.notEqual(publicRoom.id,privateRoom.id);
const [s9,joined]=await get('/api/match',d,{name:'D',code:privateRoom.id});assert.equal(s9,200);assert.equal(joined.id,privateRoom.id);assert.equal(joined.game.players.length,2);
console.log('Integration passed: auto matching, room authorization, server dice, version locking, forfeit, and private room joining.');

// Free wins and private free rooms must never contribute to paid rankings.
const [rankStatus,firstRank]=await get('/api/leaderboard',a);
assert.equal(rankStatus,200);assert.deepEqual(firstRank.players,[]);assert.equal(firstRank.me,null);assert.equal(firstRank.scope,'paid');
assert.equal(firstRank.pointsPerUSDC,100);assert.equal(firstRank.pointsBasis,"platform_fee");assert.equal(firstRank.platformFeeBps,500);assert.equal(firstRank.winnerSharePercent,80);assert.equal(firstRank.loserSharePercent,20);
await get('/api/room/'+one.id,a);
assert.equal((await get('/api/leaderboard',a))[1].players.length,0);
// Use realistic persisted room fixtures to exercise wallet deduplication and eligibility.
const wA='0x'+'a'.repeat(40),wB='0x'+'b'.repeat(40);
const state=(key1,name,full=true)=>({phase:'finished',winner:'red',players:[{key:key1,name,color:'red',wallet:wA,funded:true,forfeit:false},{key:d,name:'D',color:'yellow',wallet:wB,funded:full,forfeit:false}],payment:{entry:1,settleDeadline:Date.now()/1000+300,funded:full?[wA,wB]:[wA],status:'awaiting_settlement'}});
const seed=async(id,game,status='paid_finished',updated=Date.now())=>DB.prepare('INSERT INTO rooms (id,size,private,status,version,updated,state) VALUES (?,?,?,?,?,?,?)').bind(id,game.players.length,0,status,1,updated,JSON.stringify(game)).run();
await seed('PAIDTEST01',state(c,'C',false));
assert.deepEqual((await get('/api/leaderboard',c))[1].players,[]);
await seed('PAIDTEST02',state(c,'C'));
await seed('PAIDTEST03',state(crypto.randomUUID(),'C New'), 'paid_finished', Date.now()+1);
const [,paidRank]=await get('/api/leaderboard',c);assert.equal(paidRank.me.points,16);assert.equal(paidRank.me.name,'C New');assert.equal(paidRank.me.matches,2);assert.equal(paidRank.me.rank,1);
const [,loser]=await get('/api/leaderboard',d);assert.equal(loser.me.points,4);assert.equal(loser.me.matches,2);assert.equal(loser.me.losses,2);assert.equal(loser.me.wins,0);assert.equal(loser.me.volume,2);
const [,newSession]=await get('/api/leaderboard?wallet='+wA,crypto.randomUUID());assert.equal(newSession.me.points,16);
assert.equal((await get('/api/leaderboard',crypto.randomUUID()))[1].me,null);
assert.ok(!JSON.stringify(paidRank).includes(c));assert.ok(!JSON.stringify(paidRank).includes(wA));
// A higher-volume paid loss/win can outweigh several small wins. Confirm ranking uses points.
const high=state(c,'C New');high.payment.entry=10;high.winner='yellow';await seed('PAIDTEST04',high);
const [,highRank]=await get('/api/leaderboard',d);assert.equal(highRank.me.points,84);assert.equal(highRank.me.rank,1);assert.equal(highRank.me.wins,1);assert.equal(highRank.me.losses,2);assert.equal(highRank.me.volume,12);
const [,mixed]=await get('/api/leaderboard',c);assert.equal(mixed.me.points,36);assert.equal(mixed.me.rank,2);assert.equal(mixed.me.wins,2);assert.equal(mixed.me.losses,1);
// Four-player 20-point fee pool: 16 for winner, 2/1/1 for losers.
const ws=['c','d','e','f'].map(ch=>'0x'+ch.repeat(40)),ks=ws.map(()=>crypto.randomUUID());
const four={phase:'finished',winner:'blue',players:ws.map((wallet,i)=>({wallet,key:ks[i],name:'Four '+i,color:['red','blue','yellow','green'][i],funded:true,forfeit:false})),payment:{entry:1,settleDeadline:Date.now()/1000+300,funded:ws,status:'settled'}};
await seed('PAIDTEST05',four);
let awarded=0;for(let i=0;i<4;i++){const r=(await get('/api/leaderboard',ks[i]))[1].me;assert.equal(r.points,[2,16,1,1][i]);awarded+=r.points;assert.equal(r.volume,1);}
assert.equal(awarded,20);assert.equal((await get('/api/testnet/recovery',c))[0],404);

console.log('Leaderboard passed: fully funded paid matches, fee-based 80/20 allocation, four-player rounding, cumulative wins/losses and volume, rank by points, wallet identity across sessions, removed recovery route.');

assert.equal((await get('/api/testnet/deployment',a))[0],404);
