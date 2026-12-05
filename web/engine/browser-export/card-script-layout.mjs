// Draws a card script (contracts/card-script.mjs) as cards: one layout per card type, in a site's card theme.
// A card is a 720×960 page (saved at 1080×1440 by raster.mjs). Colours come from the column's own page
// template, so every column keeps its identity; the theme decides type, rhythm and how numbers are shown.
// The script carries only words and structure: a layout may enlarge, chart or reorder what the script says
// within a card, never add or change words. Browser module: give it a document; no network.

const FONTS={serif:'"Songti SC","Noto Serif CJK SC","Source Han Serif SC",Georgia,serif',sans:'"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif',mono:'"SF Mono",Menlo,"IBM Plex Mono",monospace',figure:'"Iowan Old Style","Songti SC",Georgia,serif'};

/** Card themes by site. A theme arranges; colours are the column's. Sites without one use `lab`. */
export const CARD_THEMES=Object.freeze({
 // Lab: a colour-block cover, numbers as the visuals (stat tiles, equations with their result, bars).
 lab:Object.freeze({titleFamily:'serif',bodyFamily:'sans'}),
});
export const SITE_CARD_THEMES=Object.freeze({metho:'lab'});

/** The stylesheet for a site's cards, from the column template's colours. */
export function cardScriptStyles(template,{theme='lab'}={}){
 const t=template||{},c={ink:t.ink||'#203b3c',paper:t.paper||'#f5f4ef',accent:t.accent||'#365b82',muted:t.muted||'#637169'},th=CARD_THEMES[theme]||CARD_THEMES.lab;
 const title=FONTS[th.titleFamily],body=FONTS[th.bodyFamily],fig=FONTS.figure;
 return `
*{box-sizing:border-box}html,body{margin:0;padding:0;color-scheme:light}
.rc-card{position:relative;width:720px;height:960px;overflow:hidden;background:${c.paper};color:${c.ink};font-family:${body};display:flex;flex-direction:column;padding:44px 52px 38px}
.rc-head{display:flex;justify-content:space-between;align-items:center;font:600 14px/1.4 ${body};letter-spacing:3px;color:${c.accent}}
.rc-head .rc-no{font:500 14px/1.4 ${FONTS.mono};letter-spacing:1px;color:${c.muted}}
.rc-title{font-family:${title};font-weight:700;font-size:54px;line-height:1.2;letter-spacing:1px;margin:38px 0 0;color:${c.ink}}
.rc-rule{width:64px;height:6px;background:${c.accent};margin-top:22px;flex:none}
.rc-body{flex:1;display:flex;flex-direction:column;justify-content:center;gap:30px;padding:24px 0 20px;min-height:0}
.rc-lede{font-size:27px;line-height:1.6;margin:26px 0 0;color:${c.ink}}
.rc-text{font-size:28px;line-height:1.6;margin:0}
.rc-note{margin:0;padding:4px 0 4px 22px;border-left:6px solid ${c.accent};font-family:${title};font-weight:700;font-size:30px;line-height:1.5;color:${c.ink}}
.rc-foot{display:flex;justify-content:space-between;align-items:center;font:500 13px/1.4 ${FONTS.mono};color:${c.muted};letter-spacing:1px}
.rc-foot .rc-mark{display:inline-block;width:28px;height:6px;background:${c.accent}}
.rc-num{color:${c.accent};font-family:${fig};font-weight:700}

/* Cover: a colour block with the title, the work's picture below. */
.rc-card[data-type="cover"]{padding:0}
.rc-card[data-type="cover"] .rc-block{background:${c.accent};color:${c.paper};padding:44px 52px 46px;display:flex;flex-direction:column}
.rc-card[data-type="cover"] .rc-head,.rc-card[data-type="cover"] .rc-head .rc-no{color:${c.paper}cc}
.rc-card[data-type="cover"] .rc-title{color:${c.paper};font-size:84px;line-height:1.12;margin-top:64px}
.rc-card[data-type="cover"] .rc-sub{font-size:26px;line-height:1.55;color:${c.paper}e6;margin:26px 0 0;max-width:560px}
.rc-card[data-type="cover"] .rc-rule{background:${c.paper};margin-top:30px}
.rc-card[data-type="cover"] .rc-body{padding:26px 52px 10px;justify-content:center}
.rc-card[data-type="cover"] .rc-foot{padding:0 52px 38px}
.rc-figure{margin:0;flex:1;min-height:0;display:flex;align-items:center;justify-content:center}
.rc-figure img{max-width:100%;max-height:100%;object-fit:contain;display:block;border-radius:6px}

/* Stat tiles: the figure is the visual. */
.rc-tiles{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.rc-tile{padding:26px 24px 24px;background:#fff;border:1px solid ${c.ink}1a;display:flex;flex-direction:column;gap:6px}
.rc-tile:first-child{background:${c.ink};color:${c.paper};border-color:${c.ink}}
.rc-tile .rc-label{font-size:19px;letter-spacing:3px;color:${c.accent};font-weight:600}
.rc-tile:first-child .rc-label{color:${c.paper}b3}
.rc-tile .rc-hero{font-family:${fig};font-weight:700;font-size:104px;line-height:1;letter-spacing:-2px;margin-top:6px}
.rc-tile .rc-hero small{font-family:${body};font-weight:500;font-size:28px;letter-spacing:0;margin-left:6px}
.rc-tile .rc-meta{font-size:21px;line-height:1.5;opacity:.82}

/* Equations: the line as written, its result large. */
.rc-eqs{display:flex;flex-direction:column}
.rc-eq{display:grid;grid-template-columns:140px 1fr;gap:18px;align-items:baseline;padding:26px 0;border-top:1px solid ${c.ink}26}
.rc-eq:last-child{border-bottom:1px solid ${c.ink}26}
.rc-eq .rc-label{font-size:20px;line-height:1.4;color:${c.muted};font-weight:600}
.rc-eq .rc-formula{font-family:${fig};font-size:32px;line-height:1.4}
.rc-eq .rc-result{display:inline-block;font-family:${fig};font-weight:700;font-size:62px;line-height:1;color:${c.accent};margin-left:4px;vertical-align:-4px}

/* Bars: a row of percentages, scaled to the largest. */
.rc-bars{display:flex;flex-direction:column;gap:18px}
.rc-bar{display:grid;grid-template-columns:96px 1fr 120px;gap:16px;align-items:center}
.rc-bar .rc-label{font-size:22px;font-weight:600}
.rc-bar .rc-track{height:34px;background:${c.ink}12;position:relative}
.rc-bar .rc-fill{position:absolute;left:0;top:0;bottom:0;background:${c.accent}}
.rc-bar .rc-pct{font-family:${fig};font-weight:700;font-size:40px;color:${c.accent};text-align:right;line-height:1}
.rc-bar .rc-rest{grid-column:2 / 4;font-size:18px;color:${c.muted};margin-top:-10px;letter-spacing:1px}

/* Steps: big numbers down the side. */
.rc-steps{display:flex;flex-direction:column;gap:26px}
.rc-step{display:grid;grid-template-columns:84px 1fr;gap:16px;align-items:start}
.rc-step .rc-index{font-family:${fig};font-weight:700;font-size:60px;line-height:.9;color:${c.accent}}
.rc-step .rc-step-label{display:block;font-family:${title};font-weight:700;font-size:30px;margin-bottom:6px}
.rc-step .rc-step-text{font-family:${fig};font-size:25px;line-height:1.45}
.rc-step .rc-result{font-family:${fig};font-weight:700;font-size:42px;color:${c.accent};white-space:nowrap}

.rc-card[data-type="point"] .rc-text{font-family:${title};font-weight:700;font-size:44px;line-height:1.45}

.rc-compare{display:grid;grid-template-columns:1fr 1fr;gap:16px;flex:1;max-height:520px}
.rc-side{padding:30px 26px;border:1px solid ${c.ink}26;background:#fff;display:flex;flex-direction:column;gap:16px}
.rc-side:last-child{background:${c.ink};color:${c.paper};border-color:${c.ink}}
.rc-side .rc-label{font-size:20px;letter-spacing:3px;color:${c.accent};font-weight:600}
.rc-side:last-child .rc-label{color:${c.paper}b3}
.rc-side .rc-side-text{font-family:${title};font-weight:700;font-size:38px;line-height:1.35}

.rc-list{display:flex;flex-direction:column;gap:14px;margin:0;padding:0;list-style:none}
.rc-list li{background:#fff;border-left:8px solid ${c.accent};padding:22px 26px;font-size:28px;line-height:1.5}
.rc-list .rc-item-label{display:block;font-family:${fig};font-weight:700;font-size:34px;color:${c.accent};margin-bottom:4px}

.rc-card[data-type="figure"] .rc-figure{flex:0 1 auto;margin:0 -52px}
.rc-card[data-type="figure"] .rc-figure img{border-radius:0;width:100%;max-height:560px}
.rc-card[data-type="figure"] .rc-caption{font-family:${title};font-weight:700;font-size:34px;line-height:1.5}
.rc-caption{font-size:24px;line-height:1.55;color:${c.ink};margin:0;padding-left:20px;border-left:6px solid ${c.accent}}

/* Closing: dark, a statement and the address. */
.rc-card[data-type="closing"]{background:${c.ink};color:${c.paper}}
.rc-card[data-type="closing"] .rc-head{color:${c.paper}b3}.rc-card[data-type="closing"] .rc-head .rc-no{color:${c.paper}99}
.rc-card[data-type="closing"] .rc-title{color:${c.paper};font-size:62px}
.rc-card[data-type="closing"] .rc-rule{background:${c.paper}}
.rc-card[data-type="closing"] .rc-text{font-size:30px;color:${c.paper}e6}
.rc-card[data-type="closing"] .rc-note{color:${c.paper};border-color:${c.paper};font-size:32px}
.rc-card[data-type="closing"] .rc-note .rc-num{color:${c.paper}}
.rc-card[data-type="closing"] .rc-brand{margin:0;padding:22px 0 0;border-top:1px solid ${c.paper}40;font-size:24px;letter-spacing:1px;color:${c.paper}}
.rc-card[data-type="closing"] .rc-foot{color:${c.paper}99}.rc-card[data-type="closing"] .rc-foot .rc-mark{background:${c.paper}}
`;}

const two=n=>String(n).padStart(2,'0');
const NUMBER=/\d+(?:[.,]\d+)*%?/g;
function el(doc,tag,cls,text){const e=doc.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
// Numbers inside a text are set as figures in the accent colour.
function figures(doc,text){
 const frag=doc.createDocumentFragment();let last=0;
 for(const m of String(text).matchAll(NUMBER)){if(m.index>last)frag.append(text.slice(last,m.index));frag.append(el(doc,'span','rc-num',m[0]));last=m.index+m[0].length;}
 if(last<text.length)frag.append(text.slice(last));return frag;
}
/** How a numbers item is best shown: 'formula' (has an operator), 'percent', 'stat' (a figure in words) or 'text'. */
export function itemKind(text){
 const s=String(text);
 if(/[=≈×÷√]|\s[−-]\s|\d\s*\/\s*[\d(]/.test(s))return 'formula';
 if(/\d%/.test(s))return 'percent';
 if(/\d/.test(s))return 'stat';
 return 'text';
}
// "平均 8.7 分，标准差 0.82，10 人" → hero 8.7, unit 分, meta "平均 · 标准差 0.82，10 人".
function statParts(text){
 const s=String(text),m=s.match(/\d+(?:[.,]\d+)*%?/);if(!m)return null;
 const before=s.slice(0,m.index).trim(),after=s.slice(m.index+m[0].length),cut=after.search(/[，,；;。]/);
 const unit=(cut<0?after:after.slice(0,cut)).trim(),rest=cut<0?'':after.slice(cut+1).trim();
 return {before,hero:m[0],unit:unit.length<=3?unit:'',meta:[unit.length>3?unit:'',rest].filter(Boolean).join(' · ')};
}
// The result of an equation: what follows its last ≈ or =.
function equation(doc,text,cls='rc-formula'){
 const s=String(text),i=Math.max(s.lastIndexOf('≈'),s.lastIndexOf('='));
 const box=el(doc,'div',cls);
 if(i<0){box.append(s);return box;}
 const after=s.slice(i+1),m=after.match(/^\s*(\d+(?:[.,]\d+)*%?)(.*)$/);
 if(!m){box.append(s);return box;}
 box.append(s.slice(0,i+1)+' ',el(doc,'span','rc-result',m[1]));if(m[2])box.append(m[2]);return box;
}

function numbersBody(doc,card,body){
 const kinds=card.items.map(i=>itemKind(i.text));
 if(card.items.length>=3&&kinds.every(k=>k==='percent')){
  const pcts=card.items.map(i=>parseFloat((String(i.text).match(/(\d+(?:\.\d+)?)%/)||[])[1])||0),max=Math.max(...pcts)||1;
  const bars=el(doc,'div','rc-bars');
  card.items.forEach((item,n)=>{
   const row=el(doc,'div','rc-bar'),track=el(doc,'div','rc-track'),fill=el(doc,'div','rc-fill');fill.style.width=(pcts[n]/max*100).toFixed(1)+'%';track.append(fill);
   const pct=String(item.text).match(/\d+(?:\.\d+)?%/)[0],rest=String(item.text).split(/[，,]/).filter(p=>!p.includes(pct)).join('，').trim();
   row.append(el(doc,'div','rc-label',item.label),track,el(doc,'div','rc-pct',pct));if(rest)row.append(el(doc,'div','rc-rest',rest));
   bars.append(row);
  });
  body.append(bars);return;
 }
 const stats=card.items.filter((_,n)=>kinds[n]==='stat');
 if(stats.length>=2&&stats.length<=4){
  const tiles=el(doc,'div','rc-tiles');
  for(const item of stats){const p=statParts(item.text),tile=el(doc,'div','rc-tile'),hero=el(doc,'div','rc-hero',p.hero);if(p.unit)hero.append(el(doc,'small','',p.unit));tile.append(el(doc,'div','rc-label',[item.label,p.before].filter(Boolean).join(' · ')),hero);if(p.meta)tile.append(el(doc,'div','rc-meta',p.meta));tiles.append(tile);}
  body.append(tiles);
 }
 const rest=card.items.filter((_,n)=>!(stats.length>=2&&stats.length<=4&&kinds[n]==='stat'));
 if(rest.length){const eqs=el(doc,'div','rc-eqs');for(const item of rest){const row=el(doc,'div','rc-eq');row.append(el(doc,'div','rc-label',item.label));row.append(itemKind(item.text)==='formula'?equation(doc,item.text):(()=>{const v=el(doc,'div','rc-formula');v.append(figures(doc,item.text));return v;})());eqs.append(row);}body.append(eqs);}
}

/**
 * Builds one page per card. `site` is {name, origin}; `sectionName` the column name; `images` maps a card
 * picture's src to a loadable URL (data URL). Returns the pages, not attached.
 */
export function cardScriptPages(doc,script,{site,sectionName='',images=new Map()}={}){
 const total=script.cards.length,host=String(site?.origin||'').replace(/^https?:\/\//,'').replace(/\/$/,'');
 return script.cards.map((card,i)=>{
  const page=el(doc,'article','rc-card');page.dataset.type=card.type;
  const head=el(doc,'header','rc-head');head.append(el(doc,'span','',[site?.name,sectionName].filter(Boolean).join(' · ')),el(doc,'span','rc-no',two(i+1)+' / '+two(total)));
  const body=el(doc,'div','rc-body');
  const picture=()=>{if(!card.image)return null;const f=el(doc,'figure','rc-figure'),img=doc.createElement('img');img.src=images.get(card.image.src)||card.image.src;img.alt=card.image.alt;f.append(img);return f;};
  if(card.type==='cover'){
   const block=el(doc,'div','rc-block'),h=el(doc,'h1','rc-title'),cut=card.title.search(/[，：]/);if(cut>0&&cut<card.title.length-1){h.append(card.title.slice(0,cut+1),doc.createElement('br'),card.title.slice(cut+1));}else h.textContent=card.title;block.append(head,h);
   if(card.text[0])block.append(el(doc,'p','rc-sub',card.text[0]));block.append(el(doc,'div','rc-rule'));page.append(block);
   const f=picture();if(f)body.append(f);
  }else{
   page.append(head,el(doc,'h1','rc-title',card.title),el(doc,'div','rc-rule'));
   if(['numbers','steps','compare'].includes(card.type))for(const t of card.text)page.append(el(doc,'p','rc-lede',t));
   switch(card.type){
    case 'numbers':numbersBody(doc,card,body);break;
    case 'steps':{
     const steps=el(doc,'div','rc-steps');
     card.items.forEach((item,n)=>{const s=el(doc,'div','rc-step'),txt=el(doc,'div');if(item.label)txt.append(el(doc,'span','rc-step-label',item.label));txt.append(itemKind(item.text)==='formula'?equation(doc,item.text,'rc-step-text'):el(doc,'div','rc-step-text',item.text));s.append(el(doc,'div','rc-index',two(n+1)),txt);steps.append(s);});
     body.append(steps);break;}
    case 'compare':{
     const cmp=el(doc,'div','rc-compare');
     for(const item of card.items){const side=el(doc,'div','rc-side'),txt=el(doc,'p','rc-side-text');txt.append(figures(doc,item.text));side.append(el(doc,'p','rc-label',item.label),txt);cmp.append(side);}
     body.append(cmp);break;}
    case 'figure':{const f=picture();if(f)body.append(f);for(const t of card.text)body.append(el(doc,'p','rc-caption',t));break;}
    case 'list':{
     const ul=el(doc,'ul','rc-list');for(const item of card.items){const li=el(doc,'li');if(item.label)li.append(el(doc,'span','rc-item-label',item.label));li.append(item.text);ul.append(li);}
     body.append(ul);for(const t of card.text)body.append(el(doc,'p','rc-note',t));break;}
    case 'closing':{
     const brand=card.text.find(t=>site?.name&&t.includes(site.name)&&host&&t.includes(host));
     for(const t of card.text)if(t!==brand)body.append(el(doc,'p','rc-text',t));
     if(card.items.length){const eqs=el(doc,'div','rc-eqs');for(const item of card.items){const row=el(doc,'div','rc-eq');row.append(el(doc,'div','rc-label',item.label),el(doc,'div','rc-formula',item.text));eqs.append(row);}body.append(eqs);}
     if(card.note){const n=el(doc,'p','rc-note');n.append(figures(doc,card.note));body.append(n);}
     if(brand)body.append(el(doc,'p','rc-brand',brand));
     break;}
    default:for(const t of card.text)body.append(el(doc,'p','rc-text',t));
   }
   if(card.note&&card.type!=='closing'){const n=el(doc,'p','rc-note');n.append(card.note);body.append(n);}
  }
  page.append(body);
  const foot=el(doc,'footer','rc-foot');foot.append(el(doc,'span','',host),el(doc,'span','rc-mark'));page.append(foot);
  return page;
 });
}

/** Cards whose content does not fit, after the pages are attached and styled. */
export function overflowingCards(pages){return pages.map((p,i)=>{const foot=p.querySelector('.rc-foot').getBoundingClientRect().top;return p.scrollHeight>p.clientHeight+1||[...p.querySelectorAll('.rc-body > *')].some(c=>c.getBoundingClientRect().bottom>foot+1)?i+1:0;}).filter(Boolean);}
