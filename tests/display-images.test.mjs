import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {attachDisplayImages,displayName,thumbName,articleBodyRanges,THUMB_WIDTH,DISPLAY_WIDTH,DISPLAY_MAX_HEIGHT} from '../web/engine/display-images.mjs';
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

// A list page showed a 1080-pixel original in a card 150 pixels wide.
test('small slots outside the article body show a 640-pixel cover copy; bodies keep their sources',async t=>{
  const root=await mkdtemp(join(tmpdir(),'display-images-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const target=join(root,'release');await mkdir(join(target,'article-media'),{recursive:true});
  const cover=await noisy(1080,720),tiny=await sharp({create:{width:300,height:200,channels:3,background:'#fff'}}).png().toBuffer();
  const coverName=sha(cover)+'.png',tinyName=sha(tiny)+'.png',thumb=thumbName(sha(cover)),display=displayName(sha(cover));
  await writeFile(join(target,'article-media',coverName),cover);await writeFile(join(target,'article-media',tinyName),tiny);
  const card=`<a class="feed-cover" href="/news/a/"><img src="/article-media/${coverName}" alt="" width="640" height="427" loading="lazy"></a>`;
  const body=`<div class="article-body"><div class="figure"><img src="/article-media/${coverName}" alt="in body" width="640" height="427"></div><p>text</p></div>`;
  const html=card+body+`<img src="/article-media/${coverName}" alt="after body" width="160" height="107"><img src="/article-media/${coverName}" alt="wide slot" width="720" height="480"><img src="/article-media/${coverName}" alt="no width"><img src="/article-media/${tinyName}" alt="small" width="160" height="107">`;
  await writeFile(join(target,'index.html'),html);
  const feed={version:1,records:[{route:'/news/a/',cover:{src:`/article-media/${coverName}`,ratio:1.5}},{route:'/news/b/',cover:{src:`https://example.org/article-media/${coverName}`}},{route:'/news/c/',cover:{src:'/other.png'}}]};
  await writeFile(join(target,'content-feed-index.json'),JSON.stringify(feed));
  const manifest={hashes:{'index.html':digest(html),'content-feed-index.json':digest(JSON.stringify(feed))},byteHashes:{}};

  await attachDisplayImages({target,manifest});
  const page=await readFile(join(target,'index.html'),'utf8'),copy=await readFile(join(target,'article-media',thumb));
  const meta=await sharp(copy).metadata();
  assert.equal(meta.width,THUMB_WIDTH);assert.equal(meta.format,'webp');assert.ok(copy.length<cover.length*0.8);
  assert.match(page,new RegExp(`<a class="feed-cover" href="/news/a/"><img src="/article-media/${thumb}"`),'the card shows the cover copy');
  assert.match(page,new RegExp(`<img src="/article-media/${display}" alt="in body"`),'the article body keeps the display copy publishers check');
  assert.match(page,new RegExp(`<img src="/article-media/${thumb}" alt="after body"`),'a small slot after the body gets the copy');
  assert.match(page,new RegExp(`<img src="/article-media/${display}" alt="wide slot"`),'a slot wider than the copy keeps the display copy');
  assert.match(page,new RegExp(`<img src="/article-media/${display}" alt="no width"`),'a slot of unknown width keeps the display copy');
  assert.match(page,new RegExp(`<img src="/article-media/${tinyName}" alt="small"`),'a small original needs no copy');
  await assert.rejects(readFile(join(target,'article-media',thumbName(sha(tiny)))),{code:'ENOENT'});
  assert.deepEqual(await readFile(join(target,'article-media',coverName)),cover,'the original is unchanged');
  const index=await readFile(join(target,'content-feed-index.json'),'utf8');
  assert.deepEqual(JSON.parse(index).records.map(r=>r.cover.src),[`/article-media/${thumb}`,`https://example.org/article-media/${thumb}`,'/other.png']);
  assert.equal(manifest.hashes['content-feed-index.json'],digest(index));
  assert.equal(manifest.hashes['index.html'],digest(page));
  assert.equal(manifest.byteHashes['article-media/'+thumb],byteHash(copy));

  // The next build takes the copy from the previous release.
  const next=join(root,'next');await mkdir(join(next,'article-media'),{recursive:true});
  await writeFile(join(next,'article-media',coverName),cover);await writeFile(join(next,'index.html'),card);
  await attachDisplayImages({target:next,manifest:{hashes:{'index.html':digest(card)},byteHashes:{}},previousRoot:target,encoder:()=>{throw Error('must not encode again');}});
  assert.deepEqual(await readFile(join(next,'article-media',thumb)),copy);
  assert.match(await readFile(join(next,'index.html'),'utf8'),new RegExp(thumb));
});

test('a build encodes at most its budget of new cover copies; the rest keep their usual source for now',async t=>{
  const root=await mkdtemp(join(tmpdir(),'display-images-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const target=join(root,'release');await mkdir(join(target,'article-media'),{recursive:true});
  const names=[];
  for(const height of [700,701,702]){const bytes=await noisy(1000,height),name=sha(bytes)+'.png';names.push(name);await writeFile(join(target,'article-media',name),bytes);}
  const html=names.map(name=>`<img src="/article-media/${name}" width="320" height="224">`).join('');
  await writeFile(join(target,'index.html'),html);
  await attachDisplayImages({target,manifest:{hashes:{'index.html':digest(html)},byteHashes:{}},thumbBudget:2});
  const page=await readFile(join(target,'index.html'),'utf8');
  assert.equal((page.match(/\.w640q78\.webp"/g)||[]).length,2);
  assert.equal((page.match(/\.w1600q82\.webp"/g)||[]).length,1);
});

test('article body ranges follow nested divs',()=>{
  const html='<p>a</p><div class="article-body"><div>x</div><img></div><img><div class="article-body article-endnotes"><div><div></div></div></div>';
  const ranges=articleBodyRanges(html);
  assert.equal(ranges.length,2);
  assert.ok(html.indexOf('<img>')>ranges[0][0]&&html.indexOf('<img>')<ranges[0][1]);
  const second=html.indexOf('<img>',html.indexOf('<img>')+1);
  assert.ok(ranges.every(([s,e])=>second<s||second>=e));
});
