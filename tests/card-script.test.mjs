import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCardScript,checkCardScript,cardScriptReady,readingWeight,CARD_TYPES,CARD_LIMITS} from '../contracts/card-script.mjs';

const work={id:'draft-1',locale:'zh-CN',hash:'h1',media:['a.webp'],
 markdown:'两部电影各找 10 个人打分，平均差 1 分。平均 8.7 分，标准差 0.82；平均 7.7 分，标准差 0.95。t(18) = 2.52，p = 0.022。p 值只回答“差异是不是凑巧”。d≈1.13，g≈1.08。'};
const site={name:'研究方法',origin:'https://metho.scholay.com'};
const front=(extra='')=>`---\nrssd-cards: 1\nrssd-id: draft-1\nrssd-locale: zh-CN\nsource-hash: h1\ndestination: xiaohongshu\ntitle: 差 1 分，算大吗？\ncaption: 两部电影平均差 1 分。\ntags: [效应量, 统计]\nwriter-agent: Claude Code\nwriter-model: Opus 5.5\ncard-skill: rssd-cards-base 2026.11.16.1\n${extra}---\n`;
const cover='::: cover\n# 差 1 分，算大吗？\n效应量为什么要打个折\n![两团点，一高一低](../article-media/a.webp)\n:::\n';
const numbers='::: numbers\n# 平均差了 1 分\n- 电影一 | 平均 8.7 分，标准差 0.82\n- 电影二 | 平均 7.7 分，标准差 0.95\n> p 值只回答“差异是不是凑巧”。\n:::\n';
const point='::: point\n# 换成标准差\nd 约为 1.13，打折后 1.08。\n:::\n';
const closing='::: closing\n# 别只看档位\n完整原文：研究方法 · metho.scholay.com\n:::\n';
const good=front()+cover+numbers+point+closing;

test('a script parses into typed cards with titles, lines, items, a note and a picture',()=>{
 const s=parseCardScript(good);
 assert.deepEqual(s.problems,[]);assert.equal(s.meta['rssd-id'],'draft-1');assert.deepEqual(s.meta.tags,['效应量','统计']);
 assert.deepEqual(s.cards.map(c=>c.type),['cover','numbers','point','closing']);
 assert.deepEqual(s.cards[1].items[0],{label:'电影一',text:'平均 8.7 分，标准差 0.82'});
 assert.equal(s.cards[1].note,'p 值只回答“差异是不是凑巧”。');assert.deepEqual(s.cards[0].image,{alt:'两团点，一高一低',src:'../article-media/a.webp'});
 assert.deepEqual(checkCardScript(s,{work,site}),[]);assert.equal(cardScriptReady([]),true);
});

test('malformed scripts say where they break',()=>{
 const s=parseCardScript('no front matter\n::: point\n# a\n::: list\n:::\ntext\n:::\n');
 const codes=s.problems.map(p=>p.code);
 for(const code of ['front_matter','unclosed_card','outside_card','stray_close'])assert.ok(codes.includes(code),code);
});

test('every rule a program can check is enforced, with the card it concerns',()=>{
 const codes=(text,opts={work,site})=>checkCardScript(parseCardScript(text),opts).map(p=>p.code+(p.card?'@'+p.card:''));
 assert.ok(codes(front()+cover+point+closing).includes('card_count'));
 assert.ok(codes(front()+numbers+cover+point+closing).includes('first_card'));
 assert.ok(codes(front()+cover+numbers+closing+point).includes('last_card'));
 // Faithfulness: numbers and pictures only from the work; quotes as written.
 assert.ok(codes(good.replace('1.13','1.31')).includes('number_not_in_work@3'));
 // A number is matched whole, as written: "0.16, 2.06" holds 2.06 but not 2.0 or 16; 1.1 is not part of 1.13.
 const interval={...work,markdown:work.markdown+' 95% 置信区间 [0.16, 2.06]。'};
 assert.ok(!codes(good.replace('打折后 1.08。','打折后 1.08，区间 [0.16, 2.06]。'),{work:interval,site}).some(c=>c.startsWith('number_not_in_work')));
 for(const wrong of ['2.0','16','1.1'])assert.ok(codes(good.replace('打折后 1.08。','打折后 1.08，'+wrong+'。'),{work:interval,site}).includes('number_not_in_work@3'),wrong);
 assert.ok(codes(good.replace('a.webp','b.webp')).includes('image_not_in_work@1'));
 assert.ok(codes(good.replace('../article-media/a.webp','https://example.org/x.png')).includes('image_source@1'));
 assert.ok(codes(good.replace('“差异是不是凑巧”','“差异是不是偶然”')).includes('quote_not_in_work@2'));
 // Few words: per-card budget, title length, item counts.
 assert.ok(codes(good.replace('d 约为 1.13，打折后 1.08。','d 约为 1.13，打折后 1.08。'+'这是一段很长的解释文字'.repeat(8))).includes('too_many_words@3'));
 assert.ok(codes(good.replace('# 换成标准差','# 这是一个非常非常非常长的卡片标题啊')).includes('title_length@3'));
 assert.ok(codes(good.replace('- 电影二 | 平均 7.7 分，标准差 0.95\n','')).includes('items@2'));
 assert.ok(codes(good.replace('- 电影一 | ','- ')).includes('item_label@2'));
 assert.ok(codes(good.replace('::: point','::: poster')).includes('card_type@3'));
 // Identity and platform.
 assert.ok(codes(good.replace('完整原文：研究方法 · metho.scholay.com','完整原文见网站')).includes('brand_line@4'));
 assert.ok(codes(good.replace('title: 差 1 分，算大吗？','title: '+'很长'.repeat(11))).includes('field_title'));
 assert.ok(codes(good.replace('rssd-id: draft-1','rssd-id: draft-2')).includes('work_identity'));
 // Who wrote the cards is required, like a work's writing record.
 for(const [field,code] of [['writer-agent: Claude Code\n','writer_writer_agent'],['writer-model: Opus 5.5\n','writer_writer_model'],['card-skill: rssd-cards-base 2026.11.16.1\n','writer_card_skill']])assert.ok(codes(good.replace(field,'')).includes(code),code);
 assert.ok(codes(good.replace('rssd-locale: zh-CN','rssd-locale: en')).includes('locale'));
 const stale=checkCardScript(parseCardScript(good),{work:{...work,hash:'h2'},site});
 assert.deepEqual(stale.map(p=>[p.code,p.severity]),[['out_of_date','warning']]);assert.equal(cardScriptReady(stale),true);
});

test('the budgets are the designed ones: 4–9 cards, few words per card',()=>{
 assert.deepEqual([CARD_LIMITS.minCards,CARD_LIMITS.maxCards],[4,9]);
 assert.equal(CARD_TYPES.cover.budget,40);for(const t of ['point','numbers','list','closing'])assert.equal(CARD_TYPES[t].budget,80);
 assert.equal(readingWeight('平均 8.7 分 Cohen d'),6,'3 Han characters + 8.7, Cohen, d');
});
