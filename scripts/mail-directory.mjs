import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { createMailRegistrationCache, currentMailOrigin, requestPublicHello } from './mail-operator-registry.mjs';

const bootstrap = [
  { name:'Banana',alias:'banana',host:'cellcloud-banana.duckdns.org',url:'https://cellcloud-banana.duckdns.org/kasmail/v1/',
    id:'9727b18dfa344e588697f1e403290a6543fe31e14c44e48a62f8de3df9002566',
    publicKey:'MCowBQYDK2VwAyEA/AQAQjgFgzQeV0+3pnLqKi5nTMMWUz7Advcyy5OYjVw=' },
];

export async function checkOperator({ host, publicKey },origin,hello=requestPublicHello) {
  const nonce = randomUUID();
  const url = new URL('https://' + host + '/kasmail/v1/hello');
  url.searchParams.set('nonce', nonce);
  const {data,signature}=await hello(url,origin)||{};
  const nodeId = createHash('sha256').update('Kasmail node identity\n' + publicKey).digest('hex');
  if (data?.nodeId !== nodeId || data.protocol !== 'kasmail-node-v1' || data.kind !== 'public-mail' ||
      data.network !== 'testnet-10' || data.origin !== origin || data.nonce !== nonce ||
      !Number.isSafeInteger(data.issuedAt) || Math.abs(Date.now() - data.issuedAt) > 60000 ||
      typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return null;
  const keys = Object.keys(data).sort();
  if (keys.join(',') !== 'issuedAt,kind,network,nodeId,nonce,origin,protocol') return null;
  const signedData = JSON.stringify(Object.fromEntries(keys.map(key => [key, data[key]])));
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  return verify(null, Buffer.from(signedData), key, Buffer.from(signature, 'base64'));
}

export function createMailStatus({load=createMailRegistrationCache(),check=checkOperator,now=Date.now,seeds=bootstrap}={}) {
  const remembered=new Map();
  let cached,expiresAt=0,inflight;
  return async function status(){
    if(cached&&now()<expiresAt)return cached;
    if(!inflight)inflight=(async()=>{
      const {profiles,fresh}=await load();
      if(fresh){
        const eligible=new Set(profiles.map(({id,url})=>id+'|'+url));
        for(const [id,profile] of remembered)if(!eligible.has(id+'|'+profile.url))remembered.delete(id);
      }
      const current=new Map([...profiles,...remembered.values(),...seeds].map(profile=>[profile.id,profile]));
      const checks=await Promise.allSettled([...current.values()].map(async profile=>({profile,verified:await check(profile,currentMailOrigin)})));
      const live=checks.flatMap(result=>result.status==='fulfilled'&&result.value.verified?[result.value.profile]:[]);
      const currentHosts=new Set(live.map(profile=>profile.host));
      for(const profile of live)if(remembered.size<32||remembered.has(profile.id))remembered.set(profile.id,profile);
      const verified=new Map(live.map(profile=>[profile.host,profile.name]));
      const operators=[...new Map([...remembered.values(),...seeds].map(profile=>[profile.id,profile])).values()]
        .map(({name,id,url,publicKey,alias})=>({name,id,url,publicKey,...(alias?{alias}:{})}));
      cached={network:'testnet-10',origin:currentMailOrigin,operators,
        currentVerifiedHosts:[...currentHosts],verified:[...verified.values()],verifiedHosts:[...verified.keys()],
        registryFresh:fresh,announced:profiles.map(({id,url})=>({id,url}))};
      expiresAt=now()+25000;
      return cached;
    })().finally(()=>{inflight=null;});
    return inflight;
  };
}
