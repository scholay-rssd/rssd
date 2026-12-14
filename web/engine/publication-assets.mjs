import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {markdownImages} from '../../scripts/article-format.mjs';
import {readImageSize} from './image-size.mjs';

export async function publicationAssetBytes(asset,previousRoot){
  const match=/^\/article-media\/([a-f0-9]{64})\.(png|jpg|webp)$/.exec(asset.path||'');
  if(!match)throw Error('发布图片路径无效');
  if(typeof asset.data==='string')return Buffer.from(asset.data,'base64');
  if(asset.fromPublished!==true||!previousRoot)throw Error('发布图片缺少已发布来源');
  const bytes=await readFile(join(previousRoot,asset.path.slice(1)));
  if(createHash('sha256').update(bytes).digest('hex')!==match[1])throw Error('已发布图片校验失败：'+asset.path);
  return bytes;
}
// Intrinsic sizes for the images this record will publish. Missing or remote
// pictures stay unsized instead of failing the page.
export async function imageSizeMap(assets,previousRoot){
  const sizes=new Map();
  for(const asset of assets||[]){
    if(!asset?.path)continue;
    let bytes;try{bytes=await publicationAssetBytes(asset,previousRoot);}catch{continue;}
    const size=readImageSize(bytes);if(size)sizes.set(asset.path,size);
  }
  return sizes;
}

// Check every picture of the snapshot and write it under `target`, including one used only by a
// translated edition. With `byPath` (the academic renderer) a picture a body cites is listed too, and
// each picture is handed on by path only: the renderer reads the file under `target`, so a build never
// holds the bytes of every picture on the site at once.
export async function prepareSnapshotAssets(snapshot,{target,previousRoot,byPath=false,byteHashes={}}){
  const placed=new Set();
  const prepare=async item=>{
    const assets=new Map((item.assets||[]).map(a=>[a.path,a]));
    if(byPath)for(const field of ['markdown','body','summary','factSummary','historicalSignificance','value']){
      for(const path of markdownImages(item[field]||''))if(path.startsWith('/article-media/')&&!assets.has(path))assets.set(path,{path,fromPublished:true});
    }
    const next=[];
    for(const asset of assets.values()){
      if(!placed.has(asset.path)){
        let bytes;
        if(typeof asset.data==='string')bytes=await publicationAssetBytes(asset,previousRoot);
        else try{bytes=await publicationAssetBytes(asset,target);}catch(error){if(error.code!=='ENOENT')throw error;bytes=await publicationAssetBytes(asset,previousRoot);}
        const match=/^\/article-media\/([a-f0-9]{64})\.(png|jpg|webp)$/.exec(asset.path);
        if(!match||createHash('sha256').update(bytes).digest('hex')!==match[1])throw Error('发布图片校验失败');
        const file=join(target,asset.path.slice(1));await mkdir(dirname(file),{recursive:true});await writeFile(file,bytes);placed.add(asset.path);byteHashes[asset.path.slice(1)]=match[1];
      }
      next.push(byPath?{path:asset.path,fromPublished:true}:asset);
    }
    return {...item,assets:next};
  };
  const list=async items=>{const result=[];for(const item of items||[])result.push(await prepare(item));return result;};
  return {...snapshot,news:await list(snapshot.news),data:{...snapshot.data,year:await list(snapshot.data?.year),history:await list(snapshot.data?.history)},openSource:{...snapshot.openSource,items:await list(snapshot.openSource?.items)}};
}
