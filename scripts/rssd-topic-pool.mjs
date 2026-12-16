// Fill the topic pool: queue many write demands whose topics were chosen ahead of time. A pool topic is
// a title and a brief, with no sources yet; whoever claims it does the sourcing when writing. The
// Center decides whether a topic repeats a work or an open demand of its section, so this module sends
// each topic once and reports what the Center said. It keeps no local state: a topic's identity comes
// from its section and title, so sending the same list again creates nothing new.
import protocol from '../contracts/rssd-v1.cjs';
import {normalizeTitle} from '../contracts/topic-repeat.mjs';
import {sectionWorkPolicy} from '../contracts/work-types.mjs';
import {sectionsForSite} from '../contracts/site-sections.mjs';
import {topicPictures,verifyTopicPicture,briefWithPictures} from './rssd-topic-picture.mjs';

export const MAX_POOL_BATCH=1000;
const KEYS=['title','brief','workType','topicKey','lead','priority','requiredLocales','adaptedFrom','voice','origin','picture','images'];
// A brief whose 配图 section opens by saying the article goes without a picture. The section still asks for
// one unless the order sets its own minimum, and a writer held to it borrows an unrelated picture.
const NO_PICTURE=/^## 配图[ \t]*\n\s*(?:不带图|不配图|不用图|无图)/m;

/** What a section takes, from the site profiles: {workTypes, defaultType, articleCards}. */
export function poolSectionPolicy(profiles,workspaceId,sectionId){
 const site=(Array.isArray(profiles)?profiles:[]).find(s=>s?.spaceId===workspaceId);
 if(!site)throw Error('Unknown workspace: '+workspaceId);
 const section=sectionsForSite(site).find(s=>s?.id===sectionId);
 if(!section)throw Error('Unknown section: '+workspaceId+'/'+sectionId);
 if(section.enabled===false||section.writable===false)throw Error('Section does not take new works: '+workspaceId+'/'+sectionId);
 return sectionWorkPolicy(section);
}

/** The demand of one pool topic. Its identity is its section and normalized title. Without `requiredLocales`
 * it asks for the protocol's default editions, Chinese and English. `origin` says who placed the batch, a person
 * or an agent and its model; a topic may state its own. `pictures` are the topic's pictures after they were
 * checked (rssd-topic-picture.mjs): the brief's 配图 section states them. A topic's `picture` is not a demand
 * field; a caller that does not check pictures leaves the brief as written. A topic's `images` ({minimum}) is: it sets
 * how many pictures the work needs in place of the section's minimum, 0 for a topic with no picture that may be used,
 * and a brief that says 不带图 needs it. */
export function poolDemand(topic,{workspaceId,sectionId,policy,requiredLocales,origin,pictures=[]}){
 if(!topic||typeof topic!=='object'||Array.isArray(topic))throw Error('A pool topic is an object');
 const unknown=Object.keys(topic).filter(key=>!KEYS.includes(key));if(unknown.length)throw Error('Unknown pool topic field: '+unknown.join(', '));
 if(typeof topic.title!=='string'||!normalizeTitle(topic.title))throw Error('A pool topic needs a title');
 if(typeof topic.brief!=='string'||!topic.brief.trim())throw Error('A pool topic needs a brief');
 if(topic.workType!=null&&policy&&!policy.workTypes.includes(topic.workType))throw Error('This section does not take '+topic.workType+' works');
 if(NO_PICTURE.test(topic.brief)&&topic.images?.minimum!==0)throw Error('The brief says the article has no picture: set images to {"minimum": 0}');
 const id='pool-'+protocol.hash([workspaceId,sectionId,normalizeTitle(topic.title)]).slice(0,40);
 return protocol.demand({id,workspaceId,sectionId,kind:'write',title:topic.title.trim(),brief:briefWithPictures(topic.brief.trim(),pictures),requiredLocales:topic.requiredLocales||requiredLocales,
  priority:topic.priority??0,...(topic.workType!=null?{workType:topic.workType}:{}),...(topic.adaptedFrom!=null?{adaptedFrom:topic.adaptedFrom}:{}),
  ...(topic.topicKey!=null?{topicKey:topic.topicKey}:{}),...(topic.lead!=null?{lead:topic.lead}:{}),...(topic.voice!=null?{voice:topic.voice}:{}),...(topic.images!=null?{images:topic.images}:{}),...((topic.origin??origin)!=null?{origin:topic.origin??origin}:{})});
}

// Who placed it is not part of what was asked: the Center adds the device to it, and a batch sent again by
// another agent is still the same topic.
const withoutOrigin=demand=>{const {origin,...rest}=demand;return rest;};
const sameDemand=(row,demand)=>{try{return protocol.canonical(withoutOrigin(protocol.demand(row.payload)))===protocol.canonical(withoutOrigin(demand));}catch{return false;}};

/**
 * Queue `topics` in one section. Returns one result per topic, in order:
 * created, existing (the same topic was queued before), repeat (the Center refused it and says what it
 * repeats), conflict (the identity exists with other content), invalid (never sent) or planned (dry run).
 * A failure that is none of these stops the batch: what was reported before it stands, and the same list
 * can be sent again.
 *
 * With `checkPicture` ({fetchImage, measure}), the pictures a topic names are fetched and checked before the
 * topic is sent, in a dry run too. A topic whose picture fails is not sent: `picture_refused` when the picture
 * has to be replaced, `picture_unchecked` when the same picture may pass on another run. `requirePicture` also
 * refuses a topic that names none (`invalid`), unless its `images` say it needs none. Without `checkPicture` a topic that names pictures is `invalid`,
 * so a picture is never written into a brief unchecked.
 */
export async function fillTopicPool({client,workspaceId,sectionId,topics,policy,requiredLocales,origin,dryRun=false,checkPicture=null,requirePicture=false}){
 protocol.id(workspaceId,'workspaceId');protocol.id(sectionId,'sectionId');
 if(!Array.isArray(topics)||!topics.length||topics.length>MAX_POOL_BATCH)throw Error('A pool batch has 1 to '+MAX_POOL_BATCH+' topics');
 if(!dryRun&&(!client||typeof client.createDemand!=='function'||typeof client.demands!=='function'))throw Error('A Center client is required');
 const results=[],sent=new Set();
 for(const topic of topics){
  let demand,named,pictures=[];const title=typeof topic?.title==='string'?topic.title:null;
  try{
   // Form first, with the brief as written, so a topic that could not be queued anyway costs no download.
   demand=poolDemand(topic,{workspaceId,sectionId,policy,requiredLocales,origin});named=topicPictures(topic);
   if(named.length&&!checkPicture)throw Error('This topic names a picture, and pictures are not checked in this run');
   if(requirePicture&&!named.length&&demand.images?.minimum!==0)throw Error('This topic names no picture');
  }catch(error){results.push({state:'invalid',title,reason:error.message});continue;}
  if(sent.has(demand.id)){results.push({id:demand.id,title:demand.title,state:'existing',reason:'listed twice in this batch'});continue;}
  let failed=null;
  for(const picture of named){
   try{pictures.push(await verifyTopicPicture(picture,checkPicture));}
   catch(error){failed={state:error.refused?'picture_refused':'picture_unchecked',reason:error.message.includes(picture.url)?error.message:error.message+'：'+picture.url};break;}
  }
  if(failed){results.push({id:demand.id,title:demand.title,...failed});continue;}
  if(pictures.length)demand=poolDemand(topic,{workspaceId,sectionId,policy,requiredLocales,origin,pictures});
  const entry={id:demand.id,title:demand.title,...(pictures.length?{pictures:pictures.map(({url,format,width,height,bytes,convertedFrom})=>({url,format,width,height,bytes,...(convertedFrom?{convertedFrom}:{})}))}:{})};
  sent.add(demand.id);
  if(dryRun){results.push({...entry,state:'planned',demand});continue;}
  try{await client.createDemand(demand);results.push({...entry,state:'created'});}
  catch(error){
   if(error?.status!==409)throw error;
   if(error.code==='topic_repeat'){results.push({...entry,state:'repeat',reason:String(error.message||'').slice(0,500)});continue;}
   if(error.code!=='identity_conflict')throw error;
   // The identity exists: the same topic sent before, or another title that normalizes to it.
   const found=(await client.demands({workspaceId,sectionId,search:demand.title,limit:200})).find(row=>row.id===demand.id);
   results.push(found&&sameDemand(found,demand)?{...entry,state:'existing',demandState:found.state}:{...entry,state:'conflict',reason:'This identity is already queued with other content'});
  }
 }
 return results;
}

/** Counts per state, for a one-line summary. */
export function poolSummary(results){
 const summary={};for(const result of results)summary[result.state]=(summary[result.state]||0)+1;return summary;
}
