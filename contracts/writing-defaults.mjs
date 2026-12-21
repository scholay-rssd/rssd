// GitHub owns these defaults. Center distributes a compiled, fingerprinted
// catalog; a writing device freezes one online baseline before local choices.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ARTICLE_WRITING_POLICY,ARTICLE_WRITING_INSTRUCTIONS} from './article-writing-policy.mjs';
import {COLUMN_RULES} from './editorial-column-policy.mjs';
import {writableSectionsForSite} from './site-sections.mjs';
import {sectionWorkPolicy} from './work-types.mjs';
import contract from './writing-defaults-v1.cjs';

export const WRITING_DEFAULTS_VERSION='2026-12-22.1';
export const WRITING_DOMAIN_IDS=['scholay-help','academic','metho','pets','enter','study','xsiching','legis','design','xsime','personal','scholay-journal','scholay-mba','mbti','scholay-univ','scholay-med'];
const elements={
 'scholay-med/popular':['一个常见疾病、检查或用药问题','有共识的结论及其指南或权威机构出处','何时需要就医的提示'],
 'scholay-med/frontiers':['一项真实研究或审批进展及原始出处','研究设计、证据等级与主要结果','局限与对临床实践的实际意义'],
 'scholay-med/guidelines':['一份真实指南或共识及其发布机构和版本','更新要点与推荐等级','与旧版或其他指南的差异'],
 'scholay-med/clinical-research':['一个具体的临床研究方法问题','方法学文献或报告规范的出处','常见错误与可核对的做法'],
 'scholay-journal/journals':['一本真实期刊及其官方主页','学科定位、收录与指标的来源和年份','投稿要求与适合的稿件类型'],
 'scholay-journal/submission':['投稿流程中的一个具体环节','依据官方作者指南的步骤','常见问题与可核对的结果'],
 'scholay-journal/calls':['真实的征稿启事和发布期刊','主题范围与截稿日期','官方投稿入口与投稿条件'],
 'scholay-journal/publishing':['一项真实的出版动态及原始出处','事实经过与官方依据','对投稿者的实际影响'],
 'scholay-mba/programs':['一个真实项目及其官方招生页面','学制、方向、认证与学费的当期依据','适合人群与申请入口'],
 'scholay-mba/exams':['一项具体的备考或申请任务','依据官方要求的准备步骤','时间节点与可核对的结果'],
 'scholay-mba/research':['一篇真实论文或研究议题及原始出处','研究问题、方法与主要发现','对管理实践与研究的意义'],
 'scholay-mba/doctoral':['一个具体的读博或学术职业问题','真实项目或机构及官方入口','申请路径、条件与时间安排'],
 'mbti/types':['一个类型或认知功能','理论描述及其来源','实证研究的支持程度与局限'],
 'mbti/research':['一项真实研究或争议及原始论文','研究设计与主要发现','局限、争议与可靠程度'],
 'mbti/academia':['读研或科研中的一个具体场景','不同类型的倾向及依据','可操作的建议与适用边界'],
 'mbti/careers':['一个职业选择问题','类型倾向与真实职业信息','其他需要考虑的因素'],
 'scholay-univ/graduate-schools':['一所真实高校及其研究生院官网','学位项目与学科设置的官方依据','招生与常用官方入口'],
 'scholay-univ/research':['一所高校或一个学科','公开数据或官方资料及其年份','优势、特点与数据局限'],
 'scholay-univ/admissions':['一项具体的申请任务','依据院校官方要求的步骤','时间节点、费用与可核对的结果'],
 'scholay-univ/degrees':['一项认证或联合培养事项','资格、条件、费用与期限','主管机构的官方入口与依据'],
 'scholay-help/account':['读者遇到的账户、会员或付款情形与适用条件','真实入口与办理步骤，以及需要准备的信息','确认生效的界面表现，价格、额度或期限的采集日期'],
 'scholay-help/library':['要找或要整理的文献，以及功能的适用条件','真实入口、检索条件或导入要求和操作步骤','结果的界面表现，以及核对论文身份或引文的办法'],
 'scholay-help/writing':['稿件所处的写作或投稿环节与功能的适用条件','真实入口与操作步骤，期刊要求引用作者指南','输出稿件或参考文献的检查办法与常见错误'],
 'scholay-help/assistant':['要完成的分析或作图任务，以及交给助手的材料','真实入口与关键操作步骤，界面演示标明示例','输出结果的读法与用原数据复核的办法'],
 'scholay-help/demos':['示例材料的来源、内容和任务目标','从输入到输出的关键操作和界面演示','结果读法与用原材料复核的办法'],
 'scholay-help/methods':['方法要回答的问题和适用条件','公开数据在 Scholay 科研助手里的关键步骤','结果读法、助手输出的复核与常见误解'],
 'scholay-help/updates':['开篇的广告声明，以及本篇推介的一个功能、套餐、活动或更新','真实界面截图或界面演示，以及可以打开的入口','适用对象、条件和期限，价格或额度的采集日期'],
 'academic/calendar':['一项年度惯例事项及依据','惯例与当年日期的区别','适用人群和官方行动入口'],
 'academic/history':['一项真实历史事件及日期依据','人物、过程和原始材料','学术意义'],
 'academic/briefings':['至少两件独立的已读话题','逐项事实与意义','编辑组织及共同问题'],
 'academic/observations':['一个学术话题','事实、方法或过程','依据材料展开的解释'],
 'metho/methods':['研究问题与适用条件','数据和估计目标','具体步骤、实例及解释'],
 'metho/statistics':['统计概念及目标','有依据或明确示意的算例','结果读法及适用条件'],
 'metho/experiments':['实验问题和设计','变量、对照与测量','实施步骤和结果解释'],
 'metho/frontiers':['具体论文或技术资料','新方法或实际改进','与已有方法的关系和可核对结果'],
 'pets/pet-news':['真实研究、福利或行业事件','信息来源、对象与主要发现','对宠物照护的具体意义'],
 'pets/daily-cat':['一个未重复的猫品种','识别特征与行为','照护和生活需求'],
 'pets/daily-dog':['一个未重复的犬种','特征与行为','照护和生活需求'],
 'pets/exotic-pets':['一种其他伴侣动物','习性与生活环境','照护条件及适养边界'],
 'enter/forums':['真实社区和参与入口','适合人群','交流规则、参与方式与价值'],
 'enter/software':['一个真实软件或网站','读者任务与实际使用路径','功能依据、条件和限制'],
 'enter/search':['检索资源或具体任务','覆盖范围','实际检索方法与入口'],
 'enter/courses':['提供者、主题及教学材料','适合人群与学习安排','真实访问、报名或费用信息'],
 'study/courses':['课程定位与先修要求','已读取的章节和练习内容','学习次序及访问方式'],
 'study/models':['原始论文、模型卡或官方发布','实际改进与能力证据','评测口径及适用范围'],
 'study/offers':['真实权益和官方入口','适用条件','有效期和取得步骤'],
 'study/certificates':['认证方及证书要求','课程或备考安排','当前考试、费用和官方入口'],
 'xsiching/classics':['可靠版本与原文出处','原文及译解','与原文分开的评论'],
 'xsiching/interpretations':['一个国学或易学观点','文献依据','解释与论证'],
 'xsiching/applications':['真实应用和来源','已核对的功能','使用路径和适用条件'],
 'xsiching/courses':['真实机构、课程和材料','课程内容及适合人群','学习路径和访问方式'],
 'legis/frontiers':['一个新兴法律议题','法域、材料日期和制度依据','争议与分析'],
 'legis/cases':['真实非知识产权案例及案号或官方判决','事实与争点','裁判理由和结果'],
 'legis/ip':['明确的知识产权问题','法域、时点和制度依据','事实与分析'],
 'legis/regulations':['一项正式法规政策或修订','适用范围、生效时间及效力','主要变化与实施依据'],
 'design/works':['所有者真实设计资料','目标、约束和视觉决策','可见成果及作者归属'],
 'design/design-news':['真实项目、展览、奖项或行业变化','作者、时间及原始资料','设计特点和意义'],
 'design/icons':['真实图标或图标系统的可见样本','视觉特点和用途','作者、来源及许可'],
 'design/web-design':['真实网站的可见页面','布局、字体、色彩和交互','第三方作者与来源'],
 'xsime/tutorials':['实际支持的读者任务','平台、版本及最小操作步骤','可观察结果'],
 'xsime/development':['本项目真实代码或版本资料','问题、取舍及实际改动','已完成状态与后续计划的区别'],
 'xsime/input-schemes':['真实方案与编码','词库或配置方法','来源、适合人群及兼容性'],
 'xsime/input-skins':['真实主题或界面设计','实际效果或示例','来源、配置及兼容性'],
 'personal/works':['所有者实际参与的项目','目标和过程','真实成果与贡献'],
 'personal/product-news':['自有项目的真实更新','版本或里程碑证据','发布状态与使用入口'],
 'personal/reflections':['真实笔记或讨论中的产品问题','设计取舍及依据','作者已有观点'],
 'personal/academic-notes':['已有阅读、研究或实践材料','一个学术问题','材料支持的解释与思考'],
};
const families=JSON.parse(readFileSync(new URL('./writing-column-families.json',import.meta.url)));
export const WRITING_RULE_SKILL_IDS=['rssd-writing-base','rssd-writing-note',...new Set(Object.values(families).map(id=>'rssd-writing-'+id)),...WRITING_DOMAIN_IDS.map(id=>'rssd-domain-'+id)];
export const WRITING_RULE_PATHS=[...WRITING_RULE_SKILL_IDS.map(id=>'contracts/writing-skills/'+id+'/SKILL.md'),'contracts/writing-skills/rssd-writing-base/references/images.md'];
// Keep unchanged skill revisions stable when the catalog gains a workspace.
const skillVersions={'rssd-writing-base':'2026-12-22.1','rssd-writing-dated':'2026-12-22.1','rssd-writing-animal':'2026-12-22.1','rssd-domain-scholay-med':'2026-12-06.2','rssd-domain-scholay-journal':'2026-12-15.2','rssd-domain-scholay-mba':'2026-12-15.1','rssd-domain-mbti':'2026-12-06.1','rssd-domain-scholay-univ':'2026-12-06.1','rssd-domain-scholay-help':'2026-12-06.3','rssd-writing-scholay-promo':'2026-12-05.1'};
function skill(id){
 const content=readFileSync(new URL('./writing-skills/'+id+'/SKILL.md',import.meta.url),'utf8');
 return {id,name:id,version:skillVersions[id]??'2026-11-22.1',contentHash:contract.textHash(content),content};
}
export function buildWritingDefaultsCatalog({source}){
 const profiles=JSON.parse(readFileSync(new URL('../sites/profiles.json',import.meta.url)));
 const skills=WRITING_RULE_SKILL_IDS.map(skill),path='rssd-writing-base/references/images.md',content=readFileSync(new URL('./writing-skills/'+path,import.meta.url),'utf8');
 const references=[{path,contentHash:contract.textHash(content),content}];
 const workspaces=profiles.map(site=>({siteId:site.id,workspaceId:site.spaceId,name:site.name,sections:writableSectionsForSite(site).map(s=>{
  const key=site.spaceId+'/'+s.id,rule=COLUMN_RULES[site.id]?.[s.id],familyId=families[key];
  if(!rule||!elements[key]||!familyId||!WRITING_DOMAIN_IDS.includes(site.spaceId))throw Error('Missing canonical writing defaults: '+key);
  const actualObject=['animal','visual'].includes(familyId)||['design/works','personal/works'].includes(key);
  // A section that takes notes also carries the note form: the note skill before the family and domain rules,
  // and one point chosen from the column's elements instead of all of them. Pictures follow the same rules.
  const note=sectionWorkPolicy(s).workTypes.includes('note')?{note:{skillIds:['rssd-writing-base','rssd-writing-note','rssd-writing-'+familyId,'rssd-domain-'+site.spaceId],requiredElements:['本栏对象的一个具体看点（本栏长文的要素：'+elements[key].join('；')+'）','承担主要信息的图片，按阅读顺序排列','读懂图片所需的简短事实和可回查的出处']}}:{};
  return {id:s.id,name:s.name,mode:s.defaultMode,scope:rule,familyId,requiredElements:elements[key],skillIds:['rssd-writing-base','rssd-writing-'+familyId,'rssd-domain-'+site.spaceId],referencePaths:[path],images:{minimum:familyId==='animal'?3:1,sourceMode:actualObject?'actual-object':'source-or-illustration',dataFigures:'computed-only',altMin:20,altMax:60},delivery:{version:2,format:'notebook-v2-flat',altLength:true,captions:true},...note};
 })}));
 const body={schemaVersion:1,version:WRITING_DEFAULTS_VERSION,source,writingPolicy:{version:ARTICLE_WRITING_POLICY,instructions:ARTICLE_WRITING_INSTRUCTIONS,sha256:createHash('sha256').update(ARTICLE_WRITING_INSTRUCTIONS).digest('hex')},skills,references,workspaces};
 return contract.catalog({...body,hash:contract.hash(body)});
}
export const resolveWritingDefaults=contract.resolve;
