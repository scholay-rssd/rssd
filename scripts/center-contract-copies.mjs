// Center carries byte copies of some contract files, each with a manifest entry recording the
// sha256 of the source it was copied from. Three things can be wrong with a copy:
//   edited  - it no longer matches its manifest entry: someone changed it in Center, and the next
//             sync would overwrite that change. Bring the change into contracts/ first.
//   stale   - it matches the source but the manifest entry does not: the manifest was not rewritten.
//   pending - it matches its manifest entry but the source has moved on: Center has not synced yet.
//             A file new to the list that Center has never had (no copy, no manifest entry) is
//             pending too.
// A contract change merges before Center syncs it, so pending is expected for a while and only
// warns. The other two fail.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const root=new URL('../',import.meta.url),center=new URL('../center/rssd/',import.meta.url);
export async function compareCopies(copies,recorded,{source=root,target=center}={}){
 const result={edited:[],stale:[],pending:[]};
 for(const [from,to] of copies){
  const want=await readFile(new URL(from,source));
  const have=await readFile(new URL(to,target)).catch(e=>{if(e.code==='ENOENT'&&!recorded[from])return null;if(e.code==='ENOENT')throw Error(`Center copy ${to} is missing; check out the center submodule first`);throw e;});
  if(!have){result.pending.push(to);continue;}
  const kept=sha256(have)===recorded[from];
  if(want.equals(have)){if(!kept)result.stale.push(to);}
  else result[kept?'pending':'edited'].push(to);
 }
 return result;
}
// Prints the findings and returns whether the check passes.
export function reportCopies({edited,stale,pending},sync,log=console){
 const warn=process.env.GITHUB_ACTIONS?'::warning::':'Warning: ';
 if(pending.length)log.log(`${warn}Center has not synced these contract files yet: ${pending.join(', ')}. Run ${sync} in a Center pull request.`);
 if(edited.length)log.error(`Edited in Center, not in contracts/: ${edited.join(', ')}. Move the change into contracts/, then run ${sync}.`);
 if(stale.length)log.error(`The Center manifest does not record these copies: ${stale.join(', ')}. Run ${sync} in a Center pull request.`);
 return !edited.length&&!stale.length;
}
