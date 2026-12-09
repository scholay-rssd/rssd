import http from 'node:http';
import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {BlockList,isIP} from 'node:net';
import {galleryList} from './image-library.mjs';

// Pin a public DNS answer for each hop; image retrieval must not reach local
// services or carry application credentials through a redirect.
// Match desktop/src-tauri/src/public_fetch.rs. Some configured transparent
// proxies map public names into 198.18/15; that range is not RFC1918.
const denied=new BlockList();
for(const [address,prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.168.0.0',16],['192.0.0.0',24],['224.0.0.0',4],['240.0.0.0',4]])denied.addSubnet(address,prefix,'ipv4');
for(const [address,prefix] of [['::',128],['::1',128],['fc00::',7],['fe80::',10],['ff00::',8]])denied.addSubnet(address,prefix,'ipv6');
export function publicAddress(address){const family=isIP(address);return !!family&&!denied.check(address,family===4?'ipv4':'ipv6')&&!/^::ffff:/i.test(address);}
// Wikimedia serves hotlinked thumbnails only at its standard widths and answers any other width with 400
// (https://www.mediawiki.org/wiki/Common_thumbnail_sizes). A thumbnail address at another width is fetched at the
// largest standard width below it: an original wide enough for the width asked for is wide enough for that one.
export const WIKIMEDIA_THUMBNAIL_WIDTHS=Object.freeze([20,40,60,120,250,330,500,960,1280,1920,3840]);
export function standardWikimediaThumbnail(input){
 let url;try{url=new URL(input);}catch{return input;}
 if(url.hostname!=='upload.wikimedia.org'||!url.pathname.includes('/thumb/'))return input;
 const parts=url.pathname.split('/'),last=parts.at(-1),match=last.match(/^((?:[a-z0-9]+-)*?)(\d+)px-/i);
 if(!match||WIKIMEDIA_THUMBNAIL_WIDTHS.includes(Number(match[2])))return input;
 const width=WIKIMEDIA_THUMBNAIL_WIDTHS.filter(w=>w<=Number(match[2])).at(-1)||WIKIMEDIA_THUMBNAIL_WIDTHS[0];
 parts[parts.length-1]=match[1]+width+'px-'+last.slice(match[0].length);url.pathname=parts.join('/');
 return url.toString();
}
// Any file is acceptable, pictures preferred: some file APIs answer 406 to image/* alone (Zenodo's does), and what
// comes back is checked as a picture before it is used.
export const PICTURE_ACCEPT='image/*,*/*;q=0.8';
// A refusal names its cause: `status` for an HTTP answer, or a `code` for an address that is no public picture
// address (picture_address_invalid, picture_address_private) or a file over the limit (picture_too_large).
export async function fetchPublicBytes(input,{maxBytes=12*1024*1024,accept=PICTURE_ACCEPT,hops=0}={}){
 const url=new URL(standardWikimediaThumbnail(input));
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.port&&!['80','443'].includes(url.port)||hops>4)throw Object.assign(Error('图片地址格式无效'),{code:'picture_address_invalid'});
 const hostname=url.hostname.replace(/^\[|\]$/g,''),addresses=await lookup(hostname,{all:true});
 if(!addresses.length||addresses.some(x=>!publicAddress(x.address)))throw Object.assign(Error('只支持公开网络图片地址'),{code:'picture_address_private'});
 return new Promise((resolve,reject)=>{
  const request=(url.protocol==='https:'?https:http).get(url,{headers:{Accept:accept,'User-Agent':'Today-Content-Workbench/1.0'},lookup:(_host,options,callback)=>{const item=addresses[0];options?.all?callback(null,[item]):callback(null,item.address,item.family);}},response=>{
   if([301,302,303,307,308].includes(response.statusCode)){response.resume();try{resolve(fetchPublicBytes(new URL(response.headers.location,url),{maxBytes,accept,hops:hops+1}));}catch(e){reject(e);}return;}
   if(response.statusCode!==200){response.resume();reject(Object.assign(Error(response.statusCode===429?'搜图服务暂时限流，请稍后重试':'图片服务响应 '+response.statusCode),{status:response.statusCode}));return;}
   if(Number(response.headers['content-length'])>maxBytes){response.destroy();reject(tooLarge());return;}
   let size=0;const chunks=[];response.on('data',chunk=>{progress();size+=chunk.length;if(size>maxBytes){response.destroy(tooLarge());return;}chunks.push(chunk);});response.on('error',reject);response.on('end',()=>resolve(Buffer.concat(chunks)));
  });
  // 20 s without a byte, or two minutes in all, ends the request: a large picture from a slow host still arrives.
  const stall=()=>request.destroy(Error('图片服务响应超时，请重试')),total=setTimeout(stall,120000);let idle=setTimeout(stall,20000);
  const progress=()=>{clearTimeout(idle);idle=setTimeout(stall,20000);};
  request.on('close',()=>{clearTimeout(idle);clearTimeout(total);});request.on('error',reject);
 });
}
const tooLarge=()=>Object.assign(Error('图片或搜索结果超过大小限制'),{code:'picture_too_large'});
export const fetchImage=url=>fetchPublicBytes(url);
// Public, anonymous keyword endpoint. No account registration or stored key.
// https://api.openverse.org/v1/ documents the query and attribution fields.
export async function searchNotebookImages(store,{query='',mode='local',page=1}={},{read=fetchPublicBytes}={}){
 query=String(query).trim();if(query.length>200)throw Error('检索词不超过 200 字');
 if(mode==='local'){const q=query.toLocaleLowerCase();return {items:(await galleryList(store)).filter(x=>!q||[x.name,x.taskTitle,x.description,x.provenance?.creator].join(' ').toLocaleLowerCase().includes(q)).slice(0,100).map(x=>({...x,kind:'gallery',origin:x.origin||'imported'})),hasMore:false};}
 if(mode!=='online'||!query)throw Error('请填写在线搜图关键词');
 const endpoint=new URL('https://api.openverse.org/v1/images/');endpoint.search=new URLSearchParams({q:query,page:String(Math.max(1,Math.min(20,Math.floor(Number(page)||1)))),page_size:'20',mature:'false'}).toString();
 const result=JSON.parse((await read(endpoint,{maxBytes:2*1024*1024,accept:'application/json'})).toString());
 if(!Array.isArray(result.results))throw Error('搜图服务返回格式无效');
 return {items:result.results.filter(x=>x.url&&x.id).map(x=>({id:x.id,kind:'online',name:x.title||'未命名图片',url:x.url,thumbnail:x.thumbnail,sourceUrl:x.foreign_landing_url||x.url,creator:x.creator||'',license:x.license||'',licenseUrl:x.license_url||'',width:x.width,height:x.height,origin:'web'})),hasMore:Number(result.page||page)<Math.min(20,Number(result.page_count)||1)};
}
