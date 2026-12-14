import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {attachDisplayImages,displayName,DISPLAY_WIDTH,DISPLAY_MAX_HEIGHT} from '../web/engine/display-images.mjs';
import {digest} from '../admin/model.mjs';
import {byteHash} from '../web/engine/theme-homepage.mjs';
import {renderArticle} from '../web/engine/article-math.mjs';
import {articleBodyOnPage} from '../scripts/website-article-readback.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function noisy(width,height){
  const raw=Buffer.alloc(width*height*3);for(let i=0;i<raw.length;i++)raw[i]=(i*2654435761>>>13)&255;
  return sharp(raw,{raw:{width,height,channels:3}}).png({compressionLevel:0}).toBuffer();
}

test('oversized images get a display copy; originals, links and feeds keep the original',async t=>{
  const root=await mkdtemp(join(tmpdir(),'display-images-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const target=join(root,'release');await mkdir(join(target,'article-media'),{recursive:true});
  const big=await noisy(2400,1200),small=await sharp({create:{width:300,height:200,channels:3,background:'#fff'}}).png().toBuffer();
  const bigName=sha(big)+'.png',smallName=sha(small)+'.png';
  await writeFile(join(target,'article-media',bigName),big);await writeFile(join(target,'article-media',smallName),small);
  const markdown=`A complete article.\n\n![Original chart](/article-media/${bigName})`;
  const html=`<div class="article-body">${renderArticle(markdown)}</div><img src="/article-media/${bigName}" alt=""><a href="/article-media/${bigName}">原图</a><img src="https://example.org/article-media/${bigName}"><img alt="s" src="/article-media/${smallName}">`;
  await writeFile(join(target,'index.html'),html);await writeFile(join(target,'feed.xml'),`<img src="/article-media/${bigName}">`);
  const manifest={hashes:{'index.html':digest(html),'feed.xml':'x',['article-media/'+bigName]:digest(big)},byteHashes:{['article-media/'+bigName]:byteHash(big)}};

  await attachDisplayImages({target,manifest});
  const copy=displayName(sha(big)),page=await readFile(join(target,'index.html'),'utf8'),derived=await readFile(join(target,'article-media',copy));
  assert.equal((await sharp(derived).metadata()).width,DISPLAY_WIDTH);
  assert.equal((await sharp(derived).metadata()).format,'webp');
  assert.ok(derived.length<big.length*0.8);
  assert.deepEqual(await readFile(join(target,'article-media',bigName)),big,'registered original is unchanged');
  assert.match(page,new RegExp(`<img src="/article-media/${copy}"`));
  assert.match(page,new RegExp(`<img src="https://example.org/article-media/${copy}"`));
  assert.match(page,new RegExp(`href="/article-media/${bigName}"`),'links keep the original');
  assert.match(page,new RegExp(`src="/article-media/${smallName}"`),'small images are left alone');
  assert.match(await readFile(join(target,'feed.xml'),'utf8'),new RegExp(bigName),'feeds keep the original');
  assert.equal(articleBodyOnPage(page,markdown),true,'the built display copy verifies against the registered original');
  assert.equal(articleBodyOnPage(page.replace(copy,displayName('0'.repeat(64))),markdown),false,'another original hash is rejected');
  assert.equal(articleBodyOnPage(page.replace('Original chart','Another chart'),markdown),false,'alt changes are rejected');
  assert.equal(manifest.hashes['index.html'],digest(page));
  assert.equal(manifest.byteHashes['article-media/'+copy],byteHash(derived));

  // A later build reuses the previous release's copy instead of encoding again.
  const next=join(root,'next');await mkdir(join(next,'article-media'),{recursive:true});
  await writeFile(join(next,'article-media',bigName),big);await writeFile(join(next,'index.html'),html);
  const encoder=()=>{throw Error('must not encode again');};
  await attachDisplayImages({target:next,manifest:{hashes:{'index.html':digest(html)},byteHashes:{}},previousRoot:target,encoder});
  assert.deepEqual(await readFile(join(next,'article-media',copy)),derived);
});

// A long screenshot once failed a whole site build: WebP cannot store more than 16383 pixels a side.
test('a very long picture gets a display copy within the WebP height limit',async t=>{
  const root=await mkdtemp(join(tmpdir(),'display-images-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const target=join(root,'release');await mkdir(join(target,'article-media'),{recursive:true});
  const long=await noisy(30,17000),name=sha(long)+'.png';
  await writeFile(join(target,'article-media',name),long);
  const html=`<img src="/article-media/${name}" alt="long">`;await writeFile(join(target,'index.html'),html);
  const manifest={hashes:{'index.html':digest(html)},byteHashes:{}};
  await attachDisplayImages({target,manifest});
  const copy=displayName(sha(long)),meta=await sharp(await readFile(join(target,'article-media',copy))).metadata();
  assert.equal(meta.height,DISPLAY_MAX_HEIGHT);
  assert.equal(meta.width,Math.round(30*DISPLAY_MAX_HEIGHT/17000),'proportions are kept');
  assert.match(await readFile(join(target,'index.html'),'utf8'),new RegExp(`src="/article-media/${copy}"`));
  assert.deepEqual(await readFile(join(target,'article-media',name)),long,'the original is unchanged');
});

test('a picture the encoder cannot handle keeps its original and does not fail the build',async t=>{
  const root=await mkdtemp(join(tmpdir(),'display-images-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const target=join(root,'release');await mkdir(join(target,'article-media'),{recursive:true});
  const refused=await noisy(1000,400),fine=await noisy(1000,401),refusedName=sha(refused)+'.png',fineName=sha(fine)+'.png';
  await writeFile(join(target,'article-media',refusedName),refused);await writeFile(join(target,'article-media',fineName),fine);
  const html=`<img src="/article-media/${refusedName}" alt="a"><img src="/article-media/${fineName}" alt="b">`;await writeFile(join(target,'index.html'),html);
  const manifest={hashes:{'index.html':digest(html)},byteHashes:{}};
  const encoder=(bytes,options)=>{if(bytes.equals(refused))throw Error('Input image exceeds pixel limit');return sharp(bytes,options);};
  const warn=console.warn,warnings=[];console.warn=message=>warnings.push(message);t.after(()=>{console.warn=warn;});
  await attachDisplayImages({target,manifest,encoder});
  const page=await readFile(join(target,'index.html'),'utf8');
  assert.match(page,new RegExp(`src="/article-media/${refusedName}"`),'the page keeps the original');
  assert.match(page,new RegExp(`src="/article-media/${displayName(sha(fine))}"`),'other pictures still get their copies');
  await assert.rejects(readFile(join(target,'article-media',displayName(sha(refused)))),{code:'ENOENT'});
  assert.equal(manifest.hashes['article-media/'+displayName(sha(refused))],undefined);
  assert.equal(warnings.length,1);assert.match(warnings[0],new RegExp(refusedName));
});

test('stated image proportions follow the real picture; the stated width is kept',async t=>{
  const root=await mkdtemp(join(tmpdir(),'display-images-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const target=join(root,'release');await mkdir(join(target,'article-media'),{recursive:true});
  const wide=await sharp({create:{width:300,height:200,channels:3,background:'#fff'}}).png().toBuffer(),name=sha(wide)+'.png';
  await writeFile(join(target,'article-media',name),wide);
  const html=`<img src="/article-media/${name}" width="640" height="400" alt="a"><img alt="b" height="10" src="/article-media/${name}" width="15"><img src="/article-media/${name}" alt="c"><img src="/other.png" width="640" height="400">`;
  await writeFile(join(target,'index.html'),html);
  const manifest={hashes:{'index.html':digest(html)},byteHashes:{}};
  await attachDisplayImages({target,manifest});
  const page=await readFile(join(target,'index.html'),'utf8');
  assert.match(page,/<img src="\/article-media\/[a-f0-9]{64}\.png" width="640" height="427" alt="a">/,'height follows 3:2');
  assert.match(page,/<img alt="b" height="10" src="[^"]+" width="15">/,'already proportional within a pixel');
  assert.match(page,/<img src="\/article-media\/[a-f0-9]{64}\.png" alt="c">/,'no attributes are added');
  assert.match(page,/<img src="\/other.png" width="640" height="400">/,'other pictures are untouched');
  assert.equal(manifest.hashes['index.html'],digest(page));
});
