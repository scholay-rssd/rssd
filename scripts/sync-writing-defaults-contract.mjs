// Copies the writing defaults contract into center/rssd/ and records its source hash.
// With --check it writes nothing and reports a copy that differs; see center-contract-copies.mjs.
import {readFile,writeFile} from 'node:fs/promises';
import {compareCopies,reportCopies,sha256} from './center-contract-copies.mjs';
const from='contracts/writing-defaults-v1.cjs',to='writing-defaults-v1.cjs';
const manifest=new URL('../center/rssd/writing-defaults.source.json',import.meta.url);
if(process.argv.includes('--check')){
 const recorded=JSON.parse(await readFile(manifest,'utf8').catch(e=>{if(e.code==='ENOENT')throw Error('center/rssd/writing-defaults.source.json is missing; check out the center submodule first');throw e;}));
 if(!reportCopies(await compareCopies([[from,to]],{[from]:recorded.sha256}),'node scripts/sync-writing-defaults-contract.mjs'))process.exit(1);
 console.log('Center writing defaults copy checked');
}else{
 const bytes=await readFile(new URL('../'+from,import.meta.url));
 await writeFile(new URL('../center/rssd/'+to,import.meta.url),bytes);
 await writeFile(manifest,JSON.stringify({repository:'scholay-rssd/rssd',path:from,sha256:sha256(bytes),license:'MIT'},null,2)+'\n');
}
