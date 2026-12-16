import fs from 'node:fs';
import solc from 'solc';
const file='contracts/BlueKingEscrow.sol';
const source=fs.readFileSync('contracts/BlueKingEscrowMainnet.sol','utf8');
const references=[];
for(const library of [{version:'5.4.0',directory:'contracts'},{version:'5.5.0',directory:'contracts-mainnet'}])for(const appendCBOR of [true,false])for(const evmVersion of library.version==='5.5.0'?['cancun','prague']:['shanghai','cancun','prague'])for(const enabled of [true,false]){
 const input={language:'Solidity',sources:{[file]:{content:source}},settings:{optimizer:{enabled,runs:200},evmVersion,metadata:{appendCBOR},outputSelection:{'*':{'*':['evm.deployedBytecode.object','evm.deployedBytecode.immutableReferences'],'':['ast']}}}};
 const o=JSON.parse(solc.compile(JSON.stringify(input),{import:p=>({contents:fs.readFileSync('node_modules/'+p.replace(/^@openzeppelin\/contracts\//,'@openzeppelin/'+library.directory+'/'),'utf8')})}));
 if(o.errors?.some(e=>e.severity==='error'))throw Error(JSON.stringify(o.errors));
 const c=o.contracts[file].BlueKingEscrow.evm.deployedBytecode,ids=new Set(Object.keys(c.immutableReferences)),names={};
 function walk(x){if(!x||typeof x!=='object')return;if(x.id&&ids.has(String(x.id)))names[x.id]=x.name;for(const v of Object.values(x))walk(v);}
 for(const v of Object.values(o.sources))walk(v.ast);
 const refs={};for(const [id,positions] of Object.entries(c.immutableReferences)){if(!names[id])throw Error('Unknown immutable');refs[names[id]]=positions;}
 references.push({profile:solc.version()+' '+evmVersion+' optimizer '+(enabled?'200':'off')+(appendCBOR?'':' (no CBOR metadata)')+' OZ '+library.version,libraryVersion:library.version,metadataMode:appendCBOR?'cbor':'none',bytecode:'0x'+c.object,refs});
}
fs.writeFileSync('artifacts/MainnetRuntimeReference.json',JSON.stringify(references,null,2)+'\n');
console.log('Compiled '+references.length+' Mainnet executable reference profiles.');
