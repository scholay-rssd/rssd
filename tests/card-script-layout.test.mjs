import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve,extname,sep} from 'node:path';
import {createRequire} from 'node:module';
import {parseCardScript,CARD_TYPES} from '../contracts/card-script.mjs';
import {exportTemplate} from '../web/themes/export/registry.mjs';

// Every card type drawn in a real browser: one page each, nothing spills past the footer, figures are set,
// and the closing card carries the brand line. Needs RSSD_BROWSER_EXECUTABLE, as the other browser tests.
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYZkAAAAASUVORK5CYII=';
const script=`---
rssd-cards: 1
rssd-id: x
---
::: cover
# 差 1 分，算大吗？
效应量为什么要打个折
![两团点](../article-media/a.png)
:::
::: point
# 一个观点
p 值回答不了差多少才算大。
:::
::: numbers
# 两部电影
- 电影一 | 平均 8.7 分，标准差 0.82，10 人
- 电影二 | 平均 7.7 分，标准差 0.95，10 人
> 差了 1 分。
:::
::: steps
# 三步
- 单位 | 合并标准差 ≈ 0.887
- d | (8.7 − 7.7) ÷ 0.887 ≈ 1.13
:::
::: compare
# 两种 d
- dₛ | 1.13
- dz | 约 1.50
:::
::: figure
# 一张图
![尺子](../article-media/a.png)
点距相同、尺子不同。
:::
::: list
# 写清楚
- 均值
- 标准差
- 每组人数
:::
::: closing
# 别只看档位
界线是随意的。
完整原文：研究方法 · metho.scholay.com
:::
`;

test('every card type is drawn on one card that it fits, in the column\'s colours',{skip:!process.env.RSSD_BROWSER_EXECUTABLE,timeout:60000},async t=>{
 const parsed=parseCardScript(script);assert.deepEqual(parsed.problems,[]);
 assert.deepEqual(parsed.cards.map(c=>c.type).sort(),Object.keys(CARD_TYPES).sort(),'the sample covers every type');
 const dir=resolve(import.meta.dirname,'../web/engine/browser-export');
 const server=createServer(async(req,res)=>{try{const name=new URL(req.url,'http://localhost').pathname;if(name==='/'){res.writeHead(200,{'content-type':'text/html;charset=utf-8'});res.end('<!doctype html><meta charset="utf-8"><title>cards</title>');return;}const path=resolve(dir,'.'+name);if(!path.startsWith(dir+sep)||extname(path)!=='.mjs')throw Error('path');res.writeHead(200,{'content-type':'text/javascript'});res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const {chromium}=createRequire(new URL('../desktop/runtime/package.json',import.meta.url))('playwright-core');
 const browser=await chromium.launch({executablePath:process.env.RSSD_BROWSER_EXECUTABLE,headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const template=exportTemplate({siteId:'metho',sectionId:'statistics',format:'pages'});
 const r=await page.evaluate(async({cards,template,png})=>{
  const {cardScriptPages,cardScriptStyles,overflowingCards}=await import('./card-script-layout.mjs');
  const {rasterPage}=await import('./raster.mjs');
  const css=cardScriptStyles(template),style=document.createElement('style');style.textContent=css;document.head.append(style);
  const pages=cardScriptPages(document,{cards},{site:{name:'研究方法',origin:'https://metho.scholay.com'},sectionName:'统计之美',images:new Map([['../article-media/a.png',png]])});
  for(const p of pages)document.body.append(p);await document.fonts.ready;
  const blob=await rasterPage(pages[0],css,{scale:1.5}),bitmap=await createImageBitmap(blob);
  return {count:pages.length,sizes:pages.map(p=>[p.offsetWidth,p.offsetHeight]),overflow:overflowingCards(pages),
   heroes:[...pages[2].querySelectorAll('.rc-hero')].map(n=>n.firstChild.textContent),tileLabels:[...pages[2].querySelectorAll('.rc-tile .rc-label')].map(n=>n.textContent),
   results:[...pages[3].querySelectorAll('.rc-result')].map(n=>n.textContent),accent:getComputedStyle(pages[3].querySelector('.rc-result')).color,
   coverLines:pages[0].querySelector('.rc-title').innerHTML,
   brand:pages.at(-1).querySelector('.rc-brand')?.textContent,headers:pages.map(p=>p.querySelector('.rc-no').textContent),png:[bitmap.width,bitmap.height]};
 },{cards:parsed.cards,template,png:PNG});
 assert.equal(r.count,8);assert.ok(r.sizes.every(([w,h])=>w===720&&h===960),JSON.stringify(r.sizes));
 assert.deepEqual(r.overflow,[],'no card spills past its footer');
 assert.deepEqual(r.heroes,['8.7','7.7'],'two stats become tiles led by their figure');
 assert.deepEqual(r.tileLabels,['电影一 · 平均','电影二 · 平均'],'the words before the figure join the label, nothing is dropped');
 assert.deepEqual(r.results,['0.887','1.13'],'an equation\'s result is set large');
 assert.equal(r.accent,'rgb(54, 91, 130)','results take the column accent (#365b82)');
 assert.equal(r.coverLines,'差 1 分，<br>算大吗？','a two-part cover title breaks after its comma');
 assert.equal(r.brand,'完整原文：研究方法 · metho.scholay.com');assert.equal(r.headers[7],'08 / 08');
 assert.deepEqual(r.png,[1080,1440],'saved at 1080×1440');
});

test('a numbers item is shown by what it is: formula, percent, stat or words',async()=>{
 const {itemKind}=await import('../web/engine/browser-export/card-script-layout.mjs');
 assert.equal(itemKind('(8.7 − 7.7) ÷ 0.887 ≈ 1.13'),'formula');assert.equal(itemKind('t(18) = 2.52，p = 0.022'),'formula');assert.equal(itemKind('1 − 3 / (4N − 9)'),'formula');
 assert.equal(itemKind('0.903，缩小 9.7%'),'percent');assert.equal(itemKind('平均 8.7 分，标准差 0.82，10 人'),'stat');assert.equal(itemKind('只用对照组的标准差'),'text');
});
