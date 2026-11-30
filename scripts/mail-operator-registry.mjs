import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList } from 'node:net';
import { peerUrl } from '../protocol/wire.js';

export const currentMailOrigin = 'https://kasmail.ramalholab.workers.dev';
const registry = 'https://api.github.com/repos/bananaishere/Kaspa-CellCloud-Storage-Node/issues?state=open&per_page=100&sort=updated&direction=desc';
const privateAddresses = new BlockList();
for (const [base, bits] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],
  ['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3],
]) privateAddresses.addSubnet(base,bits,'ipv4');
for (const [base,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]]) {
  privateAddresses.addSubnet(base,bits,'ipv6');
}
const globalV6=new BlockList();
globalV6.addSubnet('2000::',3,'ipv6');

export function isPublicAddress({address,family}) {
  if (family===4) return !privateAddresses.check(address,'ipv4');
  return family===6&&globalV6.check(address,'ipv6')&&!privateAddresses.check(address,'ipv6');
}

export function discoverMailProfiles(issues) {
  if (!Array.isArray(issues)||issues.length>100) throw Error('INVALID_MAIL_REGISTRATIONS');
  const owners=new Set();
  for (const issue of issues) {
    if (issue?.state!=='open'||issue.pull_request||!Number.isSafeInteger(issue?.user?.id)||
        !issue.title?.startsWith?.('[Testnet node] ')||typeof issue.body!=='string'||issue.body.length>16384) continue;
    try {
      const blocks=[...issue.body.matchAll(/^\x60\x60\x60json[ \t]*\r?\n([\s\S]*?)^\x60\x60\x60[ \t]*$/gm)];
      if (blocks.length!==1||blocks[0][1].length>4096) continue;
      const profile=JSON.parse(blocks[0][1]);
      if (Object.keys(profile).sort().join(',')!=='name,networkId,nodeId,url,version'||profile.version!==1||
          profile.networkId!=='testnet-10'||typeof profile.name!=='string'||!profile.name.trim()||profile.name.length>60||
          typeof profile.nodeId!=='string'||!/^[a-f0-9]{64}$/.test(profile.nodeId)) continue;
      const url=new URL(peerUrl(profile.url,{secureContext:true})),host=url.hostname;
      if (url.pathname!=='/peer'||!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)||
          /\.(?:localhost|local|internal|lan|home|invalid|test)$/.test(host)) continue;
      owners.add(issue.user.id+'|'+host);
    } catch {}
  }
  const profiles=new Map(),conflicts=new Set();
  for (const issue of issues) {
    if (issue?.state!=='open'||issue.pull_request||!Number.isSafeInteger(issue.user?.id)||
        !issue.title?.startsWith?.('[Testnet mail] ')||typeof issue.body!=='string'||issue.body.length>8192) continue;
    try {
      const blocks=[...issue.body.matchAll(/^```json[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm)];
      if (blocks.length!==1||blocks[0][1].length>2048) continue;
      const profile=JSON.parse(blocks[0][1]);
      const {version,network,name,url,id,publicKey}=profile;
      if (Object.keys(profile).sort().join(',')!=='id,name,network,publicKey,url,version'||
          version!==1||network!=='testnet-10'||typeof name!=='string'||name.trim()!==name||!name||name.length>60||
          typeof url!=='string'||typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||
          typeof publicKey!=='string'||! /^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/.test(publicKey)||
          createHash('sha256').update('Kasmail node identity\n'+publicKey).digest('hex')!==id) continue;
      const endpoint=new URL(url),host=endpoint.hostname;
      if (endpoint.href!=='https://'+host+'/kasmail/v1/'||url!==endpoint.href||
          !owners.has(issue.user.id+'|'+host)) continue;
      if (profiles.has(id)&&profiles.get(id).url!==url) conflicts.add(id);
      if (!profiles.has(id)) profiles.set(id,{id,publicKey,name,url,host});
    } catch {}
  }
  return [...profiles.values()].filter(profile=>!conflicts.has(profile.id)).slice(0,32);
}

export async function requestPublicHello(url,origin) {
  // Pin the DNS result for the TLS request. A public registration must never
  // turn this API into a proxy for private addresses or redirect targets.
  const signal=AbortSignal.timeout(4200);
  const addresses=await new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    lookup(url.hostname,{all:true}).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
  const address=addresses.find(isPublicAddress);
  if (!address||addresses.some(entry=>!isPublicAddress(entry))) throw Error('NON_PUBLIC_MAIL_ENDPOINT');
  return new Promise((resolve,reject)=>{
    const req=request(url,{
      signal,agent:false,family:address.family,
      lookup:(_host,_options,callback)=>callback(null,address.address,address.family),
      headers:{Origin:origin,Accept:'application/json'},
    },response=>{
      if(response.statusCode!==200||response.headers['access-control-allow-origin']!==origin){
        response.destroy();resolve(null);return;
      }
      let size=0;
      const parts=[];
      response.on('data',part=>{
        size+=part.length;
        if(size>8192){response.destroy();reject(Error('MAIL_HELLO_TOO_LARGE'));return;}
        parts.push(part);
      });
      response.on('error',reject);
      response.on('end',()=>{
        try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));}catch(error){reject(error);}
      });
    });
    req.on('error',reject);
    req.end();
  });
}

export function createMailRegistrationCache({fetcher=fetch,now=Date.now}={}) {
  let profiles=[],freshUntil=0,retryAt=0,inflight;
  return async function load() {
    if (now()<retryAt) return {profiles,fresh:now()<freshUntil};
    if (!inflight) inflight=(async()=>{
      try{
        const response=await fetcher(registry,{signal:AbortSignal.timeout(3500),redirect:'error',
          headers:{Accept:'application/vnd.github+json','User-Agent':'CellCloud operator directory'}});
        if (!response.ok) {
          await response.body?.cancel();
          const seconds=Number(response.headers.get('retry-after'));
          const reset=Number(response.headers.get('x-ratelimit-reset'))*1000;
          retryAt=Math.max(now()+120000,now()+Math.min(3600000,seconds*1000),Math.min(now()+3600000,reset));
          return {profiles,fresh:false};
        }
        const reader=response.body.getReader(),parts=[];
        let size=0;
        try {
          while (true) {
            const {value,done}=await reader.read();
            if (done) break;
            size+=value.length;
            if (size>2*1024*1024){await reader.cancel();throw Error('MAIL_REGISTRY_LIMIT');}
            parts.push(Buffer.from(value));
          }
        } finally {reader.releaseLock();}
        profiles=discoverMailProfiles(JSON.parse(Buffer.concat(parts).toString('utf8')));
        retryAt=freshUntil=now()+120000;
        return {profiles,fresh:true};
      } catch {
        retryAt=now()+120000;
        return {profiles,fresh:false};
      }
    })().finally(()=>{inflight=null;});
    return inflight;
  };
}
