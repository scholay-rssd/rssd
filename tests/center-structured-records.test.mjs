import test from 'node:test';
import assert from 'node:assert/strict';
import {buildWritingDefaultsCatalog,resolveWritingDefaults} from '../contracts/writing-defaults.mjs';
import {normalizeNotebookResult} from '../contracts/notebook-output.mjs';
import publication from '../contracts/rssd-publication.cjs';
import recordContract from '../contracts/rssd-record.cjs';
import {centerWritingPrompt,parseCenterEdition,centerOutputProblems} from '../desktop/scripts/agent/center-producer.mjs';
import {centerRecordContext,recordKindForMode} from '../desktop/scripts/agent/center-record.mjs';
import {englishRecordHeadings,recordSectionMatcher} from '../scripts/editorial-record.mjs';

const source={repository:'scholay-rssd/rssd',commit:'a'.repeat(40),files:[{path:'contracts/fixture.mjs',sha256:'b'.repeat(64)}]};
const catalog=buildWritingDefaultsCatalog({source});
const skillsFor=(workspaceId,sectionId)=>{const baseline=resolveWritingDefaults(catalog,workspaceId,sectionId);return {baseline,writingSkills:{skills:baseline.skills,snapshotHash:'c'.repeat(64),defaults:{baseline,baselineHash:baseline.hash,adjustment:{origin:'task',instructions:''}}}};};
const claim=(workspaceId,sectionId,extra={})=>({id:'demand-fixture-1',workspaceId,sectionId,title:'Fixture',payload:{brief:'Synthetic brief'},...extra});
const block=(id,type,text,extra={})=>({id,type,state:'ready',text,sourceIds:['s1'],...extra});
const sources=[{id:'s1',title:'Synthetic official notice',url:'https://example.org/notice',summary:'Fixture source',acquiredVia:'web',reviewed:false}];
const yearNotebook=(overrides={})=>({version:2,kind:'year',title:'合成基金 2027 年申请截止',summary:'合成摘要',skills:[],groups:[],sources,blockNotes:{},internalNotes:{},
 fields:{category:'自然科学基金',start:'2027-03-20',end:null,dateType:'deadline',time:'16:00',timezone:'Asia/Shanghai',dateBasis:'申请截止，原文写北京时间 16:00',sourceName:'合成基金委',sourceUrl:'https://example.org/notice',tags:['基金申请']},
 blocks:[block('h1','heading','摘要',{level:2}),block('p1','paragraph','合成基金 2027 年度申请于 3 月 20 日截止。'),block('h2','heading','正文',{level:2}),block('p2','paragraph','申请人应在截止前通过系统提交。')],...overrides});
const historyNotebook=(overrides={})=>({version:2,kind:'history',title:'合成学者发表奠基论文',summary:'合成摘要',skills:[],groups:[],sources,blockNotes:{},internalNotes:{},
 fields:{year:'1922',dateKey:'01-01',domain:'统计学史',eventType:'论文发表',importance:'A',preciseToDay:true},
 blocks:[block('h1','heading','事实摘要',{level:2}),block('p1','paragraph','合成学者的论文于 1922 年 1 月 1 日发表。'),block('h2','heading','学术意义',{level:2}),block('p2','paragraph','这篇论文改变了统计推断的表达方式。')],...overrides});
const articleNotebook=()=>({...yearNotebook(),kind:'article',fields:{}});
const context=(workspaceId,sectionId,extra={})=>{const c=claim(workspaceId,sectionId);return {locale:'zh-CN',sectionId,workspaceId,...centerRecordContext({claim:c,source:undefined,writingSkills:skillsFor(workspaceId,sectionId).writingSkills}),...extra};};

test('calendar and history columns map to their record kinds; translations and other columns do not',()=>{
 assert.equal(recordKindForMode('calendar'),'year');assert.equal(recordKindForMode('history'),'history');assert.equal(recordKindForMode('xiwen'),null);
 for(const [section,kind] of [['calendar','year'],['history','history'],['briefings',undefined],['observations',undefined]]){
  const {writingSkills}=skillsFor('academic',section);
  assert.equal(centerRecordContext({claim:claim('academic',section),writingSkills}).recordKind,kind,section);
  assert.equal(centerRecordContext({claim:claim('academic',section)}).recordKind,kind,section+' without a baseline uses the section catalog');
 }
 const {writingSkills}=skillsFor('academic','calendar');
 assert.deepEqual(centerRecordContext({claim:claim('academic','calendar',{kind:'translate'}),writingSkills}),{});
 assert.deepEqual(centerRecordContext({claim:claim('academic','calendar'),source:{payload:{}},writingSkills}),{});
 assert.equal(centerRecordContext({claim:claim('academic','calendar'),writingSkills}).recordId,'year:center:demand-fixture-1');
});

test('the writing prompt asks calendar and history columns for their record; other prompts are unchanged',()=>{
 const prompt=(workspaceId,sectionId)=>{const {baseline,writingSkills}=skillsFor(workspaceId,sectionId);return centerWritingPrompt({claim:claim(workspaceId,sectionId),locale:'zh-CN',writingPolicy:baseline.writingPolicy,writingSkills});};
 const calendar=prompt('academic','calendar');
 assert.match(calendar,/"kind":"year"/);assert.doesNotMatch(calendar,/"kind":"article"/);
 assert.match(calendar,/自然科学基金/);assert.match(calendar,/“摘要”“正文”/);assert.match(calendar,/不能用公告发布日代替/);
 const history=prompt('academic','history');
 assert.match(history,/"kind":"history"/);assert.match(history,/“事实摘要”“学术意义”/);assert.match(history,/preciseToDay（true）/);
 for(const [w,s] of [['academic','briefings'],['metho','statistics']]){const text=prompt(w,s);assert.match(text,/"kind":"article"/);assert.doesNotMatch(text,/本栏目交付 kind=/);}
});

test('a calendar result becomes a structured year record that passes the publication boundary',()=>{
 const raw=JSON.stringify(yearNotebook());
 assert.equal(normalizeNotebookResult(JSON.parse(raw)).notebook.kind,'year');
 const edition=parseCenterEdition(raw,context('academic','calendar'));
 assert.deepEqual(edition.metadata.record.kind,'year');
 const {fields}=edition.metadata.record;
 assert.equal(fields.id,'year:center:demand-fixture-1');assert.equal(fields.category,'自然科学基金');assert.equal(fields.start,'2027-03-20');assert.equal(fields.end,null);
 assert.equal(fields.provenance,'原文资料','a writer never marks its own record as verified');
 assert.equal(fields.sourceUrl,'https://example.org/notice');assert.deepEqual(fields.tags,['基金申请']);
 assert.equal(fields.dateType,'deadline');assert.equal(fields.time,'16:00');assert.equal(fields.timezone,'Asia/Shanghai');
 const parsed=recordContract.recordFields(edition.metadata.record,edition);
 assert.match(parsed.summary,/3 月 20 日截止/);assert.match(parsed.body,/通过系统提交/);
 const publicMetadata=publication.publicContent({...edition,locale:'zh-CN'}).metadata;
 assert.deepEqual(publicMetadata.record,edition.metadata.record);
});

test('a history result becomes a structured history record with its sources',()=>{
 const edition=parseCenterEdition(JSON.stringify(historyNotebook()),context('academic','history'));
 const {fields}=edition.metadata.record;
 assert.equal(edition.metadata.record.kind,'history');assert.equal(fields.id,'history:center:demand-fixture-1');
 assert.equal(fields.year,1922);assert.equal(fields.dateKey,'01-01');assert.equal(fields.preciseToDay,true);
 assert.deepEqual(fields.sources,[{label:'Synthetic official notice',url:'https://example.org/notice'}]);
 const parsed=recordContract.recordFields(edition.metadata.record,edition);
 assert.match(parsed.factSummary,/1 月 1 日发表/);assert.match(parsed.historicalSignificance,/统计推断/);
});

test('calendar and history columns refuse ordinary articles and incomplete records',()=>{
 assert.throws(()=>parseCenterEdition(JSON.stringify(articleNotebook()),context('academic','calendar')),/需要 year 结构化记录/);
 assert.throws(()=>parseCenterEdition(JSON.stringify(articleNotebook()),context('academic','history')),/需要 history 结构化记录/);
 const missingHeading=yearNotebook({blocks:yearNotebook().blocks.slice(1)});
 assert.throws(()=>parseCenterEdition(JSON.stringify(missingHeading),context('academic','calendar')),/结构化记录：.*heading/);
 const noDate=yearNotebook({fields:{...yearNotebook().fields,start:''}});
 assert.throws(()=>parseCenterEdition(JSON.stringify(noDate),context('academic','calendar')),/结构化记录/);
 const badCategory=yearNotebook({fields:{...yearNotebook().fields,category:'学术新闻'}});
 assert.throws(()=>parseCenterEdition(JSON.stringify(badCategory),context('academic','calendar')),/结构化记录/);
 const year=fields=>yearNotebook({fields:{...yearNotebook().fields,...fields}});
 for(const [fields,problem] of [[{dateType:undefined},/dateType/],[{dateType:'meeting'},/日期类型/],[{timezone:null},/时区/],[{timezone:'CST'},/IANA/],[{time:'4pm'},/HH:MM/],
  [{dateType:'window'},/结束日期/],[{end:'2027-03-21'},/只有一天/],[{dateType:'observance'},/recurrence/],[{dateBasis:'申请截止'.repeat(30)},/dateBasis/]])
  assert.throws(()=>parseCenterEdition(JSON.stringify(year(fields)),context('academic','calendar')),problem,JSON.stringify(fields));
 const approximate=historyNotebook({fields:{...historyNotebook().fields,preciseToDay:false}});
 assert.throws(()=>parseCenterEdition(JSON.stringify(approximate),context('academic','history')),/preciseToDay=true/);
 const impossible=historyNotebook({fields:{...historyNotebook().fields,year:'1923',dateKey:'02-29'}});
 assert.throws(()=>parseCenterEdition(JSON.stringify(impossible),context('academic','history')),/结构化记录/);
});

test('ordinary columns keep articles, and a model cannot attach or forge a record',()=>{
 assert.throws(()=>parseCenterEdition(JSON.stringify(yearNotebook()),context('academic','briefings')),/只接受普通文章/);
 const forged={...articleNotebook(),metadata:{record:{kind:'year',fields:{id:'year:forged'}}}};
 const edition=parseCenterEdition(JSON.stringify(forged),context('academic','briefings'));
 assert.equal(edition.metadata.record,undefined);
 const calendar=parseCenterEdition(JSON.stringify({...yearNotebook(),metadata:{record:{kind:'year',fields:{id:'year:forged'}}}}),context('academic','calendar'));
 assert.equal(calendar.metadata.record.fields.id,'year:center:demand-fixture-1');
});

// The English edition of a record keeps the record of its Chinese source. In the December 2026 writing wave all
// six such editions were refused at publication: the device demoted "Summary" and "Body" to level 3, and one
// writer named the sections "Factual summary" and "Scholarly significance".
const chineseSource=(notebook,section)=>({payload:{...parseCenterEdition(JSON.stringify(notebook),context('academic',section)),locale:'zh-CN'}});
const englishContext=(section,source,extra={})=>({locale:'en',sectionId:section,workspaceId:'academic',source,...centerRecordContext({claim:claim('academic',section,{kind:'translate'}),source,writingSkills:skillsFor('academic',section).writingSkills}),...extra});
const englishYear=(headings=['Summary','Body'],extra=[])=>yearNotebook({title:'The synthetic fund closes on 20 March 2027',summary:'A synthetic summary.',
 blocks:[block('h1','heading',headings[0],{level:2}),block('p1','paragraph','The 2027 call closes on 20 March.'),block('h2','heading',headings[1],{level:2}),block('p2','paragraph','Applicants submit through the system before the deadline.'),...extra,block('h3','heading','References',{level:3}),block('p3','paragraph','Synthetic official notice.')]});
const englishHistory=headings=>historyNotebook({title:'A synthetic scholar publishes a founding paper',summary:'A synthetic summary.',
 blocks:[block('h1','heading',headings[0],{level:2}),block('p1','paragraph','The paper appeared on 1 January 1922.'),block('h2','heading',headings[1],{level:2}),block('p2','paragraph','It changed how statistical inference is written.')]});

test('the English edition of a record keeps its sections at level 2 and passes the publication boundary',()=>{
 const source=chineseSource(yearNotebook(),'calendar');
 const edition=parseCenterEdition(JSON.stringify(englishYear()),englishContext('calendar',source));
 assert.match(edition.bodyMarkdown,/^## Summary$/m);assert.match(edition.bodyMarkdown,/^## Body$/m);assert.match(edition.bodyMarkdown,/^### References$/m);
 assert.deepEqual(edition.metadata.record,source.payload.metadata.record,'the record is the source edition\'s');
 const fields=recordContract.recordFields(edition.metadata.record,{...edition,locale:'en'});
 assert.match(fields.summary,/closes on 20 March/);assert.match(fields.body,/submit through the system/);
 assert.equal(publication.publicContent({...edition,locale:'en'}).bodyMarkdown,edition.bodyMarkdown);
 // Any name the Center accepts stays a section, whatever its case; another level-2 heading becomes a subsection.
 const other=parseCenterEdition(JSON.stringify(englishYear(['ABSTRACT','details'],[block('hx','heading','Background',{level:2}),block('px','paragraph','More context.')])),englishContext('calendar',source));
 assert.match(other.bodyMarkdown,/^## ABSTRACT$/m);assert.match(other.bodyMarkdown,/^## details$/m);assert.match(other.bodyMarkdown,/^### Background$/m);
 assert.doesNotThrow(()=>publication.publicContent({...other,locale:'en'}));
 const history=parseCenterEdition(JSON.stringify(englishHistory(englishRecordHeadings('history'))),englishContext('history',chineseSource(historyNotebook(),'history')));
 assert.match(history.bodyMarkdown,/^## Fact summary$/m);assert.match(history.bodyMarkdown,/^## Academic significance$/m);
 assert.doesNotThrow(()=>publication.publicContent({...history,locale:'en'}));
});

test('an edition that loses its record sections is refused at delivery, with the names to use',()=>{
 const source=chineseSource(historyNotebook(),'history'),raw=JSON.stringify(englishHistory(['Factual summary','Scholarly significance']));
 assert.throws(()=>parseCenterEdition(raw,englishContext('history',source)),/结构化记录：正文必须且只能各有一个二级标题“Fact summary”“Academic significance”.*retain one heading/);
 const problems=centerOutputProblems(raw,null,englishContext('history',source));
 assert.equal(problems.parsed,true);assert.equal(problems.structure.length,1);
 assert.match(problems.structure[0],/^结构不符合交付格式：结构化记录：.*“Fact summary”“Academic significance”/);assert.doesNotMatch(problems.structure[0],/输出已保留/);
 assert.deepEqual(centerOutputProblems(JSON.stringify(englishHistory(englishRecordHeadings('history'))),null,englishContext('history',source)).structure,[]);
 // English names belong to the English edition only, as at the Center.
 const calendar=chineseSource(yearNotebook(),'calendar');
 assert.throws(()=>parseCenterEdition(JSON.stringify(englishYear()),{...englishContext('calendar',calendar),locale:'zh-CN'}),/“摘要”“正文”/);
 // An update of the Chinese edition keeps the record too.
 const update=yearNotebook({blocks:yearNotebook().blocks.slice(0,2)});
 assert.throws(()=>parseCenterEdition(JSON.stringify(update),{...englishContext('calendar',calendar),locale:'zh-CN'}),/结构化记录：正文必须且只能各有一个二级标题“摘要”“正文”/);
 assert.doesNotThrow(()=>parseCenterEdition(JSON.stringify(yearNotebook()),{...englishContext('calendar',calendar),locale:'zh-CN'}));
 // An edition of an ordinary article has no record to keep.
 const article=chineseSource(articleNotebook(),'briefings');
 assert.equal(parseCenterEdition(JSON.stringify({...englishYear(),kind:'article',fields:{}}),englishContext('briefings',article)).metadata.record,undefined);
});

test('the writer of a record\'s English edition is told the section names; other editions are not',()=>{
 const prompt=(section,source,locale='en')=>{const {baseline,writingSkills}=skillsFor('academic',section);return centerWritingPrompt({claim:claim('academic',section,{kind:'translate'}),locale,source,writingPolicy:baseline.writingPolicy,writingSkills});};
 const calendar=prompt('calendar',chineseSource(yearNotebook(),'calendar'));
 assert.match(calendar,/原稿是 kind="year" 的结构化记录，本次交付仍是这条记录。正文 blocks 中必须且只能各有一个二级标题“Summary”“Body”（对应原稿的“摘要”“正文”/);
 assert.doesNotMatch(calendar,/本栏目交付 kind=/,'a translation does not build a new record');
 assert.match(prompt('history',chineseSource(historyNotebook(),'history')),/二级标题“Fact summary”“Academic significance”（对应原稿的“事实摘要”“学术意义”/);
 assert.match(prompt('calendar',chineseSource(yearNotebook(),'calendar'),'zh-CN'),/必须且只能各有一个二级标题“摘要”“正文”，按此顺序/);
 assert.doesNotMatch(prompt('briefings',chineseSource(articleNotebook(),'briefings')),/本次交付仍是这条记录/);
});

// The device keeps its own list of the English section names (scripts/editorial-record.mjs). Both it and the
// Center must accept each name below, in any case, and neither may accept another.
test('the device and the Center accept the same English section names',()=>{
 const names={year:[['Summary','Abstract'],['Body','Details']],history:[['Fact summary','Facts'],['Historical significance','Academic significance']],openSource:[['Project overview','Project summary'],['Research value','Practical value']]};
 for(const [kind,[first,second]] of Object.entries(names)){
  const matcher=recordSectionMatcher(kind,'en'),record={kind,fields:kind==='openSource'?{url:'https://example.org/project'}:{id:kind+':fixture'}};
  const centerAccepts=(a,b)=>{try{recordContract.recordFields(record,{locale:'en',title:'T',bodyMarkdown:'# T\n\n## '+a+'\n\nA.\n\n## '+b+'\n\nB.'});return true;}catch{return false;}};
  for(const a of first)for(const b of second){
   assert(centerAccepts(a,b)&&centerAccepts(a.toUpperCase(),b.toLowerCase()),kind+': '+a+' / '+b);
   assert(matcher(a)&&matcher(b)&&matcher(a.toUpperCase())&&matcher(' '+b.toLowerCase()+' '),kind+': '+a+' / '+b);
  }
  assert.equal(centerAccepts('Overview',second[0]),false);assert.equal(matcher('Overview'),false);
  assert.equal(recordSectionMatcher(kind,'zh-CN')(first[0]),false,'English names are for the English edition');
  const told=englishRecordHeadings(kind);
  assert(first.includes(told[0])&&second.includes(told[1]),'a writer is told one accepted name for each section');
 }
});

test('a window, an event and a yearly observance keep their date fields; an older record without them still validates in admin',async()=>{
 const year=fields=>parseCenterEdition(JSON.stringify(yearNotebook({fields:{...yearNotebook().fields,time:null,timezone:null,...fields}})),context('academic','calendar')).metadata.record.fields;
 assert.deepEqual((({start,end,dateType})=>({start,end,dateType}))(year({dateType:'window',start:'2027-03-01',end:'2027-03-20'})),{start:'2027-03-01',end:'2027-03-20',dateType:'window'});
 const observance=year({dateType:'observance',start:'2027-03-14',recurrence:{frequency:'yearly',monthDay:'03-14',leapDay:'skip'}});
 assert.deepEqual(observance.recurrence,{frequency:'yearly',monthDay:'03-14',leapDay:'skip'});
 assert.ok(!('time' in observance)&&!('timezone' in observance));
 const {validate}=await import('../admin/model.mjs');
 const site={yearCategories:['自然科学基金']};
 const older=validate('year',{title:'旧记录',category:'自然科学基金',tags:[],start:'2025-08-30',end:'2025-08-31',dateBasis:'标题日期',sourceName:'某校',sourceUrl:'https://example.org/old',provenance:'已核验官网',summary:'旧摘要',body:'旧正文'},{},site);
 assert.equal(older.dateType,undefined);assert.equal(older.start,'2025-08-30');
});
