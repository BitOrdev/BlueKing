import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import fs from 'node:fs';
const file='.env.testnet.local';
if(fs.existsSync(file))throw Error(file+' already exists. Do not rotate a signer for an existing escrow.');
const privateKey=generatePrivateKey();
const oracle=privateKeyToAccount(privateKey);
fs.writeFileSync(file,'BLUEKING_ORACLE_PRIVATE_KEY='+privateKey+'\n',{mode:0o600,flag:'wx'});
console.log('TESTNET-ONLY oracle public address: '+oracle.address);
console.log('Private key stored locally in '+file+' (excluded from Git). Never share it or use it on mainnet.');
