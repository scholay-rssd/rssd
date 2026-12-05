// Rebuild one site of a receiver configuration from its stored packets, with this release.
// Usage (receiver unit stopped): RSSD_RECEIVER_CONFIG=<config> node receiver/rebuild-site.mjs <siteId> <tag>
// The configuration may list one site or a group of sites; only <siteId> is rebuilt.
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createReceiver} from './server.mjs';
import {buildAndActivate} from './build.mjs';
import {visible} from '../contracts/rssd-publication.cjs';
import {withFileLock} from '../scripts/editorial-lock.mjs';

export async function rebuildSite({config,siteId,jobTag,build=buildAndActivate,lockTimeout=120000}){
  if(!Array.isArray(config?.sites)||!config.sites.some(entry=>entry?.site?.id===siteId))throw Error('Site '+siteId+' is not in this receiver configuration');
  if(typeof jobTag!=='string'||!/^[A-Za-z0-9._-]{1,80}$/.test(jobTag))throw Error('Invalid job tag');
  return withFileLock(resolve(config.home,'build.lock'),async()=>{
    const receiver=await createReceiver({config});
    try{
      const entry=receiver.sites.get(siteId);
      if(entry.store.db.prepare("SELECT count(*) AS n FROM requests WHERE state IN ('queued','building')").get().n)throw Error('Requests are not idle');
      const published=entry.store.db.prepare('SELECT payload,previous_payload FROM published').all();
      const packets=published.map(row=>JSON.parse(row.payload)),previousPackets=published.flatMap(row=>row.previous_payload?[JSON.parse(row.previous_payload)]:[]);
      const packet=packets.find(visible);if(!packet)throw Error('No visible packet');
      const row=entry.store.db.prepare('SELECT operation_sequence FROM requests WHERE id=?').get(packet.requestId);
      const receipt=await build({job:{id:jobTag+'-'+siteId,packet,packets,previousPackets,operationSequence:row?.operation_sequence??packet.revision,resume:false},site:entry.site,base:entry.base,source:resolve(config.source),baseline:entry.baseline,media:entry.media,bindingStore:entry.bindings});
      return {site:siteId,release:receipt.release};
    }finally{await receiver.app.close();}
  },{timeout:lockTimeout});
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(!process.env.RSSD_RECEIVER_CONFIG)throw Error('RSSD_RECEIVER_CONFIG is required');
  const [siteId,jobTag]=process.argv.slice(2);
  const config=JSON.parse(await readFile(process.env.RSSD_RECEIVER_CONFIG,'utf8'));
  console.log(JSON.stringify(await rebuildSite({config,siteId,jobTag})));
}
