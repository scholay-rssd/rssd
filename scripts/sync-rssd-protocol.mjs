// Copies the contract files Center runs into center/rssd/ and records their source hashes.
// With --check it writes nothing and reports copies that differ; see center-contract-copies.mjs.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {compareCopies,reportCopies,sha256} from './center-contract-copies.mjs';
const target=new URL('../center/rssd/',import.meta.url);
const COPIES=[
 ['contracts/rssd-v1.cjs','protocol.cjs'],
 ['contracts/rssd-publication.cjs','publication.cjs'],
 ['contracts/rssd-media.cjs','rssd-media.cjs'],
 ['contracts/rssd-record.cjs','rssd-record.cjs'],
 // Center decides a repeated topic with the same module the devices use.
 ['contracts/topic-repeat.mjs','topic-repeat.mjs'],
 // Center decides which persona writes a work with the same module the devices use.
 ['contracts/persona-voice.mjs','persona-voice.mjs'],
 // Center checks annotation answers with the same form and rules, and the two files they read.
 ['contracts/annotation-forms.mjs','annotation-forms.mjs'],
 ['contracts/annotation-forms.json','annotation-forms.json'],
 ['contracts/work-types.mjs','work-types.mjs'],
 ['contracts/writing-column-families.json','writing-column-families.json'],
 // Center checks an external-post record with the same rules the plug-in writes it by.
 ['contracts/external-posts.mjs','external-posts.mjs'],
 // The brand marks a post tag may carry, drawn by Center's pages from the same data as the plug-in.
 ['contracts/post-tag-icons.mjs','post-tag-icons.mjs'],
];
if(process.argv.includes('--check')){
 const recorded=JSON.parse(await readFile(new URL('protocol.source.json',target),'utf8').catch(e=>{if(e.code==='ENOENT')throw Error('center/rssd/protocol.source.json is missing; check out the center submodule first');throw e;})).files||{};
 if(!reportCopies(await compareCopies(COPIES,recorded),'node scripts/sync-rssd-protocol.mjs'))process.exit(1);
 console.log('Center protocol copies checked');
}else{
 await mkdir(target,{recursive:true});
 const files={};
 for(const [from,to] of COPIES){const bytes=await readFile(new URL('../'+from,import.meta.url));await writeFile(new URL(to,target),bytes);files[from]=sha256(bytes);}
 // Keep the imported filename so publication.cjs works in both repositories.
 await writeFile(new URL('rssd-v1.cjs',target),"module.exports=require('./protocol.cjs');\n");
 await writeFile(new URL('protocol.source.json',target),JSON.stringify({version:1,repository:'scholay-rssd/rssd',path:'contracts/rssd-v1.cjs',sha256:files['contracts/rssd-v1.cjs'],files,license:'MIT'},null,2)+'\n');
 console.log('RSSD protocol v1 synchronized with a source fingerprint');
}
