import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,stat,symlink,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {linkUnchanged} from '../receiver/build.mjs';

async function site(t){
 const base=await mkdtemp(join(tmpdir(),'rssd-link-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const old=join(base,'releases','admin-old'),stage=join(base,'releases','.building-new');
 const put=async(root,path,text)=>{await mkdir(join(root,path,'..'),{recursive:true});await writeFile(join(root,path),text);await chmod(join(root,path),0o644);};
 for(const [path,text] of [['index.html','home'],['release.json','{}'],['article-media/a.png','picture'],['news/one/index.html','one'],['news/two/index.html','two v1'],['feed.xml','feed']])await put(old,path,text);
 for(const [path,text] of [['index.html','home'],['release.json','{}'],['article-media/a.png','picture'],['news/one/index.html','one'],['news/two/index.html','two v2'],['news/three/index.html','three'],['feed.xml','feed']])await put(stage,path,text);
 await symlink(old,join(base,'current'));
 return {base,old,stage,current:join(base,'current'),put};
}
const same=async(a,b)=>(await stat(a)).ino===(await stat(b)).ino;

test('a file the live release already has, byte for byte, becomes a link to it',async t=>{
 const f=await site(t);
 const shared=await linkUnchanged(f.stage,{base:f.base,current:f.current});
 assert.deepEqual(shared,{files:3,bytes:'picture'.length+'one'.length+'feed'.length});
 for(const path of ['article-media/a.png','news/one/index.html','feed.xml'])assert(await same(join(f.stage,path),join(f.old,path)),path);
 // Changed and new files keep their own copies, and so do the two files activation checks by inode.
 for(const path of ['news/two/index.html','news/three/index.html','index.html','release.json'])assert.equal((await stat(join(f.stage,path))).nlink,1,path);
 // The live release is not written.
 assert.equal(await readFile(join(f.old,'news/two/index.html'),'utf8'),'two v1');
 assert.equal(await readFile(join(f.stage,'news/two/index.html'),'utf8'),'two v2');
});

test('nothing is linked to a file of another mode, a link, or a release outside the site',async t=>{
 const f=await site(t);
 await chmod(join(f.old,'feed.xml'),0o600);
 await rm(join(f.old,'news/one/index.html'));await symlink(join(f.old,'article-media/a.png'),join(f.old,'news/one/index.html'));
 assert.deepEqual(await linkUnchanged(f.stage,{base:f.base,current:f.current}),{files:1,bytes:'picture'.length});
 // A current link that leaves this site's releases is not followed.
 const g=await site(t),elsewhere=await mkdtemp(join(tmpdir(),'rssd-elsewhere-'));t.after(()=>rm(elsewhere,{recursive:true,force:true}));
 await g.put(elsewhere,'feed.xml','feed');await rm(g.current);await symlink(elsewhere,g.current);
 assert.deepEqual(await linkUnchanged(g.stage,{base:g.base,current:g.current}),{files:0,bytes:0});
 // The first release of a site has nothing to share.
 const h=await site(t);await rm(h.current);
 assert.deepEqual(await linkUnchanged(h.stage,{base:h.base,current:h.current}),{files:0,bytes:0});
});
