import test from 'node:test';
import assert from 'node:assert/strict';
import {buildWritingDefaultsCatalog,resolveWritingDefaults} from '../contracts/writing-defaults.mjs';
import contract from '../contracts/writing-defaults-v1.cjs';
const source={repository:'scholay-rssd/rssd',commit:'a'.repeat(40),files:[{path:'contracts/writing-defaults.mjs',sha256:'b'.repeat(64)}]};
export const fixtureCatalog=()=>buildWritingDefaultsCatalog({source});
test('the canonical catalog covers every active column without enabling four retired columns',()=>{
 const c=fixtureCatalog();assert.equal(c.workspaces.length,16);assert.equal(c.workspaces.reduce((n,w)=>n+w.sections.length,0),67);
 assert.throws(()=>resolveWritingDefaults(c,'scholay-help','tutorials'),/没有启用/);
 for(const w of c.workspaces)for(const s of w.sections){const d=resolveWritingDefaults(c,w.workspaceId,s.id);assert.equal(d.mode,s.mode);assert.equal(d.images.minimum,d.familyId==='animal'?3:1);assert.equal(d.delivery.captions,true);assert.equal(d.skills.length,3);assert.equal(d.references.length,1);assert.ok(d.requiredElements.length>=3);}
 assert.throws(()=>resolveWritingDefaults(c,'academic','resources'),/没有启用/);
 assert.throws(()=>resolveWritingDefaults(c,'academic'),/没有启用/);
 assert.equal(resolveWritingDefaults(c,'academic','briefings').familyId,'briefing');
 assert.equal(resolveWritingDefaults(c,'metho','methods').familyId,'method');
 assert.equal(resolveWritingDefaults(c,'design','icons').images.sourceMode,'actual-object');
 assert.equal(resolveWritingDefaults(c,'enter','courses').familyId,resolveWritingDefaults(c,'xsiching','courses').familyId);
});
test('online snapshots reject wrong scope, changed policy, altered data and missing provenance',()=>{
 const d=resolveWritingDefaults(fixtureCatalog(),'pets','daily-cat');assert.equal(contract.snapshot(d,{workspaceId:'pets',sectionId:'daily-cat'}).hash,d.hash);
 assert.throws(()=>contract.snapshot(d,{workspaceId:'metho'}),/不匹配/);
 for(const mutate of [v=>v.instructions+=' changed',v=>v.images.minimum=0,v=>v.source.commit='main',v=>v.writingPolicy.instructions+=' changed']){const v=structuredClone(d);mutate(v);assert.throws(()=>contract.snapshot(v));}
});
test('a local scale is applied after and separately from the unchanged online baseline',()=>{
 const d=resolveWritingDefaults(fixtureCatalog(),'pets','daily-cat'),original=JSON.stringify(d);
 const effective=contract.compose(d,{origin:'local',instructions:'本篇集中比较照护环境，采用四张图片。',images:{minimum:4}});
 assert.equal(effective.images.minimum,4);assert.equal(effective.baseline.images.minimum,3);
 assert.throws(()=>contract.compose(d,{origin:'local',images:{minimum:2}}),/不能静默/);assert.equal(effective.baselineHash,d.hash);assert.equal(JSON.stringify(d),original);
 assert.ok(effective.instructions.indexOf('当前工作空间')<effective.instructions.indexOf('本篇明确的本地偏好'));
 assert.throws(()=>contract.compose(d,{images:{minimum:-1}}),/调整/);
 assert.throws(()=>contract.compose(d,{origin:'local',images:{minimum:0}}),/不能静默/);
 assert.equal(contract.compose(d,{origin:'task',instructions:'本次只整理文字草稿',images:{minimum:0}}).images.minimum,0);
});
test('the same picture rules read from public Markdown, with each picture named by its address',()=>{
 const d=resolveWritingDefaults(fixtureCatalog(),'design','icons'),check=(body,options)=>contract.markdownDeliveryIssues(body,d,options);
 const picture='![白底并列展示空心圆与实心圆内的对勾图标轮廓](https://example.org/icon.png)',caption='图：一组对勾图标。某设计者，[Example](https://example.org/icons/check)';
 assert.deepEqual(check('# 标题\n\n正文一段。\n\n'+picture+'\n\n'+caption+'\n\n正文二段。\n'),[]);
 assert.deepEqual(check('# 标题\r\n\r\n'+picture+'\r\n\r\n'+caption+'\r\n'),[]);
 assert.deepEqual(check('# 标题\n\n正文。\n'),['正文图片少于本栏要求的 1 张，当前 0 张']);
 assert.deepEqual(check('# 标题\n\n'+picture+'\n'),['图片缺少图注（图注紧跟图片，单独成段）：https://example.org/icon.png']);
 assert.deepEqual(check('# 标题\n\n'+picture+'\n\n## 下一节\n\n'+caption+'\n'),['图片缺少图注（图注紧跟图片，单独成段）：https://example.org/icon.png']);
 // A picture inside a paragraph has no block of its own, so nothing is its caption.
 assert.match(check('# 标题\n\n看这张 '+picture+' 图。\n\n'+caption+'\n').join(),/缺少图注/);
 assert.match(check('# 标题\n\n'+picture+'\n\n这只是下一段正文，不是图注\n').join(),/只能写一句图题/);
 assert.match(check('# 标题\n\n'+picture+'\n\n图：对勾图标示意。\n').join(),/真实对象/);
 assert.deepEqual(check('# 标题\n\n![](https://example.org/icon.png)\n\n'+caption+'\n'),['图片缺少 alt：https://example.org/icon.png']);
 const short='# 标题\n\n![对勾图标](https://example.org/icon.png)\n\n'+caption+'\n';
 assert.deepEqual(check(short),['图片 alt 长度须为 20–60 个Unicode码点，当前 4：https://example.org/icon.png']);
 assert.deepEqual(check(short,{altLength:false}),[]);
 assert.match(check(short.replace('![对勾图标]','![]'),{altLength:false}).join(),/缺少 alt/);
 // Markdown in a code fence is not a picture.
 assert.deepEqual(check('# 标题\n\n```md\n'+picture+'\n```\n'),['正文图片少于本栏要求的 1 张，当前 0 张']);
 // The issues of a body do not change when text around the pictures does.
 assert.deepEqual(check('# 标题\n\n改了错别字。\n\n'+picture+'\n'),check('# 标题\n\n原文。\n\n'+picture+'\n\n## 结尾\n'));
 const cats=resolveWritingDefaults(fixtureCatalog(),'pets','daily-cat'),cat=n=>'![一只橘猫趴在窗台上看着窗外飘落的雪花和远处的树](https://example.org/cat-'+n+'.jpg)\n\n图：窗台上的橘猫。某摄影者，[Example](https://example.org/cat/'+n+')';
 assert.deepEqual(contract.markdownDeliveryIssues('# 猫\n\n'+[cat(1),cat(1),cat(2)].join('\n\n')+'\n',cats),['正文图片少于本栏要求的 3 张，当前 2 张（同一张图重复使用只算一张）']);
 assert.deepEqual(contract.markdownDeliveryIssues('# 猫\n\n'+[cat(1),cat(2),cat(3)].join('\n\n')+'\n',cats),[]);
});
test('delivery checks distinguish missing images, captions, and a complete image-bearing draft',()=>{
 const d=resolveWritingDefaults(fixtureCatalog(),'design','icons');
 assert.equal(contract.deliveryIssues({blocks:[]},d).length,1);
 const image={id:'icon',type:'image',state:'ready',text:'https://example.org/icon.png',alt:'白底并列展示空心圆与实心圆内的对勾图标轮廓'};
 assert.equal(contract.deliveryIssues({blocks:[image]},d).length,1);
 const caption=text=>({type:'annotation',role:'caption',targetId:'icon',state:'ready',text});
 assert.deepEqual(contract.deliveryIssues({blocks:[image,caption('图：一组对勾图标。某设计者，[Example](https://example.org/icons/check)')]},d),[]);
 assert.deepEqual(contract.deliveryIssues({blocks:[image,caption('Figure: A set of check icons. A designer, [Example](https://example.org/icons/check)')]},d),[]);
 assert.match(contract.deliveryIssues({blocks:[image,caption('图：对勾图标示意。')]},d).join(),/真实对象/);
 assert.match(contract.deliveryIssues({blocks:[image,caption('图：一组对勾图标。某设计者，[Example](https://example.org/icons/check)，CC BY 4.0')]},d).join(),/只能写一句图题/);
 assert.match(contract.deliveryIssues({blocks:[image,caption('图：一组对勾图标。某设计者，[Example](https://example.org/icons/check)[1]')]},d).join(),/只能写一句图题/);
 assert.match(contract.deliveryIssues({blocks:[image,caption('图：一组对勾图标。某设计者，[本站](https://example.org/api/rssd/v1/media/abc/raw)')]},d).join(),/出处页/);
 assert.match(contract.deliveryIssues({blocks:[image,caption('图标实际样本及来源')]},d).join(),/只能写一句图题/);
});
test('a caption links the source page of its picture, not a picture file',()=>{
 const d=resolveWritingDefaults(fixtureCatalog(),'design','icons'),file='https://example.org/icon.png',page='https://example.org/icons/check';
 const image=(id,text)=>({id,type:'image',state:'ready',text,alt:'白底并列展示空心圆与实心圆内的对勾图标轮廓'});
 const caption=(id,link)=>({type:'annotation',role:'caption',targetId:id,state:'ready',text:'图：一组对勾图标。某设计者，[Example]('+link+')'});
 const check=link=>contract.deliveryIssues({blocks:[image('icon',file),caption('icon',link)]},d);
 assert.deepEqual(check(page),[]);
 // Importing the picture would turn each of these links into this Center's media URL.
 assert.deepEqual(check(file),['图注的来源链接须指向该图自己的出处页，不能是图片文件的地址：icon']);
 assert.deepEqual(check(file+'?raw=true'),['图注的来源链接须指向该图自己的出处页，不能是图片文件的地址：icon']);
 assert.deepEqual(contract.deliveryIssues({blocks:[image('icon',file),caption('icon','https://example.org/cross.png'),image('cross','https://example.org/cross.png'),caption('cross',page)]},d),['图注的来源链接须指向该图自己的出处页，不能是图片文件的地址：icon']);
 // After the import the picture and the link are both this Center's media URL, and the message is the media one, as before.
 const media='https://center.example/api/rssd/v1/media/abc/raw';
 assert.deepEqual(contract.deliveryIssues({blocks:[image('icon',media),caption('icon',media)]},d),['图注的来源链接须指向该图自己的出处页，不能是本站媒体地址：icon']);
 const body=link=>'# 标题\n\n![白底并列展示空心圆与实心圆内的对勾图标轮廓]('+file+')\n\n'+caption('icon',link).text+'\n';
 assert.deepEqual(contract.markdownDeliveryIssues(body(page),d),[]);
 assert.deepEqual(contract.markdownDeliveryIssues(body(file),d),['图注的来源链接须指向该图自己的出处页，不能是图片文件的地址：'+file]);
});
test('a caller that names the edition\'s language gets captions in that language\'s form',()=>{
 const d=resolveWritingDefaults(fixtureCatalog(),'design','icons'),link='[Example](https://example.org/icons/check)';
 const image={id:'icon',type:'image',state:'ready',text:'https://example.org/icon.png',alt:'白底并列展示空心圆与实心圆内的对勾图标轮廓'};
 const check=(text,options)=>contract.deliveryIssues({blocks:[image,{type:'annotation',role:'caption',targetId:'icon',state:'ready',text}]},d,options);
 const zh='图：一组对勾图标。某设计者，'+link,en='Figure: A set of check icons. A designer, '+link;
 const labelled='图：A set of check icons. A designer, '+link,mixed='图：A set of check icons。A designer，'+link;
 // Without a locale either form passes, as before; Center does not pass one yet.
 for(const text of [zh,en,labelled,mixed])assert.deepEqual(check(text),[]);
 for(const locale of ['en','en-US'])for(const text of [en,en.replace('Figure: ','')])assert.deepEqual(check(text,{locale}),[]);
 for(const text of [labelled,mixed,zh])assert.deepEqual(check(text,{locale:'en'}),['英文稿的图注须用英文格式（Title. Creator, [Source](出处页)，可加 Figure: 前缀），不写“图：”，不用中文标点：icon']);
 assert.deepEqual(check(zh,{locale:'zh-CN'}),[]);
 assert.deepEqual(check(en,{locale:'zh-CN'}),['中文稿的图注须用中文格式（图：图题。作者，[来源](出处页)）：icon']);
 // A caption that fits neither form gets the general message, and a language without a form of its own takes either.
 assert.match(check('图：A set of check icons',{locale:'en'}).join(),/只能写一句图题/);
 assert.deepEqual(check(labelled,{locale:'ja'}),[]);
 const body=text=>'# Title\n\n![白底并列展示空心圆与实心圆内的对勾图标轮廓](https://example.org/icon.png)\n\n'+text+'\n';
 assert.deepEqual(contract.markdownDeliveryIssues(body(labelled),d),[]);
 assert.deepEqual(contract.markdownDeliveryIssues(body(en),d,{locale:'en'}),[]);
 assert.match(contract.markdownDeliveryIssues(body(labelled),d,{locale:'en'}).join(),/英文稿的图注须用英文格式/);
});
test('an animal section needs three different pictures, and a title-only caption passes only where pictures may be drawn',()=>{
 const c=fixtureCatalog(),cat=resolveWritingDefaults(c,'pets','daily-cat'),news=resolveWritingDefaults(c,'pets','pet-news');
 assert.equal(cat.images.minimum,3);assert.equal(cat.images.sourceMode,'actual-object');assert.equal(news.images.minimum,1);
 const picture=(id,url)=>[{id,type:'image',state:'ready',text:url,alt:'一只坐着的短毛猫，体侧斑纹和大耳朵清晰可见'},{type:'annotation',role:'caption',targetId:id,state:'ready',text:'图：坐着的短毛猫。某摄影者，[Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Cat_('+id+').jpg)'}];
 assert.deepEqual(contract.deliveryIssues({blocks:[...picture('a','https://example.org/a.jpg'),...picture('b','https://example.org/b.jpg'),...picture('c','https://example.org/c.jpg')]},cat),[]);
 assert.match(contract.deliveryIssues({blocks:[...picture('a','https://example.org/a.jpg'),...picture('b','https://example.org/b.jpg')]},cat).join(),/少于本栏要求的 3 张/);
 assert.match(contract.deliveryIssues({blocks:[...picture('a','https://example.org/a.jpg'),...picture('b','https://example.org/a.jpg'),...picture('c','https://example.org/c.jpg')]},cat).join(),/重复使用只算一张/);
 const drawn=[{id:'d',type:'image',state:'ready',text:'https://example.org/d.png',alt:'示意图：宠物医院就诊流程的四个步骤依次排列'},{type:'annotation',role:'caption',targetId:'d',state:'ready',text:'图：就诊流程示意。'}];
 assert.deepEqual(contract.deliveryIssues({blocks:drawn},news),[]);
});
test('a snapshot frozen under delivery version 1 keeps its earlier checks',()=>{
 const d=resolveWritingDefaults(fixtureCatalog(),'design','icons'),{hash,...body}=d;
 const old={...body,delivery:{version:1,format:'notebook-v2-flat',altLength:true}},legacy={...old,hash:contract.hash(old)};
 const image={id:'icon',type:'image',state:'ready',text:'https://example.org/icon.png',alt:'白底并列展示空心圆与实心圆内的对勾图标轮廓'};
 assert.deepEqual(contract.deliveryIssues({blocks:[image,{type:'annotation',role:'caption',targetId:'icon',state:'ready',text:'图标实际样本及来源'}]},legacy),[]);
 // Nor do the caption checks added to version 2 later, whatever language the caller names.
 assert.deepEqual(contract.deliveryIssues({blocks:[image,{type:'annotation',role:'caption',targetId:'icon',state:'ready',text:'图：Icons. A designer, [Example](https://example.org/icon.png)'}]},legacy,{locale:'en'}),[]);
 const broken={...old,delivery:{version:2,format:'notebook-v2-flat',altLength:true}};
 assert.throws(()=>contract.snapshot({...broken,hash:contract.hash(broken)}),/交付检查版本/);
});
test('a section that takes notes carries the note form, and compose picks it only for a note',()=>{
 const c=fixtureCatalog(),d=resolveWritingDefaults(c,'pets','daily-cat');
 assert.deepEqual(d.note.skills.map(x=>x.id),['rssd-writing-base','rssd-writing-note','rssd-writing-animal','rssd-domain-pets']);
 assert.match(d.note.requiredElements[0],/^本栏对象的一个具体看点（本栏长文的要素：一个未重复的猫品种；/);
 assert.match(d.note.instructions,/作品类型：笔记/);assert.doesNotMatch(d.instructions,/rssd-writing-note/);
 const article=contract.compose(d),explicit=contract.compose(d,{workType:'article'}),note=contract.compose(d,{workType:'note',origin:'task'});
 assert.equal(explicit.hash,article.hash);assert.equal(article.adjustment.workType,undefined);
 assert.equal(note.workType,'note');assert.equal(note.adjustment.workType,'note');assert.notEqual(note.hash,article.hash);
 assert.match(note.instructions,/\[rssd-writing-note @/);assert.doesNotMatch(article.instructions,/\[rssd-writing-note @/);
 assert.deepEqual(note.images,article.images);
 assert.equal(contract.context({...note,retrieval:{}}).hash,note.hash);
 assert.throws(()=>contract.compose(d,{workType:'event'}),/作品类型无效/);
 // Sections that take articles only keep their earlier shape and refuse a note.
 const only=resolveWritingDefaults(c,'academic','calendar');assert.equal(only.note,undefined);
 assert.throws(()=>contract.compose(only,{workType:'note'}),/本栏不收笔记/);
 // A changed note form no longer matches the snapshot's hash.
 const changed=structuredClone(d);changed.note.instructions+=' changed';assert.throws(()=>contract.snapshot(changed));
});
test('every section that takes notes has the note form, and no other section does',async()=>{
 const {sectionWorkPolicy}=await import('../contracts/work-types.mjs'),{writableSectionsForSite}=await import('../contracts/site-sections.mjs'),{readFileSync}=await import('node:fs');
 const profiles=JSON.parse(readFileSync(new URL('../sites/profiles.json',import.meta.url))),c=fixtureCatalog();
 for(const site of profiles)for(const s of writableSectionsForSite(site)){
  const entry=c.workspaces.find(w=>w.siteId===site.id).sections.find(x=>x.id===s.id);
  assert.equal(Boolean(entry.note),sectionWorkPolicy(s).workTypes.includes('note'),site.spaceId+'/'+s.id);
 }
});
test('only Scholay Help product updates are written as the labelled Scholay product article',()=>{
 const c=fixtureCatalog(),promo=[];
 for(const w of c.workspaces)for(const s of w.sections)if(s.familyId==='scholay-promo')promo.push(w.workspaceId+'/'+s.id);
 assert.deepEqual(promo,['scholay-help/updates']);
 const d=resolveWritingDefaults(c,'scholay-help','updates');
 assert.deepEqual(d.skills.map(s=>s.id),['rssd-writing-base','rssd-writing-scholay-promo','rssd-domain-scholay-help']);
 assert.equal(d.images.sourceMode,'source-or-illustration');
 assert.match(d.skills[1].content,/本文为 Scholay 产品介绍（广告）/);
});
