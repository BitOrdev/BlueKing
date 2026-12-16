import fs from 'node:fs';
import path from 'node:path';
import solc from 'solc';
const files=['contracts/BlueKingEscrow.sol','contracts/TestUSDC.sol','contracts/BlueKingEscrowMainnet.sol'];
const input={language:'Solidity',sources:Object.fromEntries(files.map(f=>[f,{content:fs.readFileSync(f,'utf8')}])),settings:{optimizer:{enabled:true,runs:200},evmVersion:'shanghai',outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object','metadata']}}}};
const output=JSON.parse(solc.compile(JSON.stringify(input),{import:p=>{const f=path.resolve('node_modules',p);try{return {contents:fs.readFileSync(f,'utf8')}}catch{return {error:'Not found '+p}}}}));
for(const err of output.errors||[])console.log(err.formattedMessage);
if(output.errors?.some(x=>x.severity==='error'))process.exit(1);
fs.mkdirSync('artifacts',{recursive:true});
for(const f of files){const name=path.basename(f,'.sol'),c=output.contracts[f][name==='BlueKingEscrowMainnet'?'BlueKingEscrow':name];fs.writeFileSync('artifacts/'+name+'.json',JSON.stringify({contractName:name,compiler:solc.version(),abi:c.abi,bytecode:'0x'+c.evm.bytecode.object,deployedBytecode:'0x'+c.evm.deployedBytecode.object,metadata:JSON.parse(c.metadata)},null,2)+'\n');}
console.log('Compiled Solidity contracts for Shanghai-compatible EVM.');
