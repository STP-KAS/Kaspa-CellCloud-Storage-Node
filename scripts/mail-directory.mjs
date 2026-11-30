import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { createMailRegistrationCache, currentMailOrigin, requestPublicHello } from './mail-operator-registry.mjs';

const previousOrigin = 'https://kasmail-cellcloud-nodes-bananalab360.vercel.app';

// Reviewed profiles for showing compatibility with the previous frontend.
const legacyOperators = [
  { name: 'Kakaroto', host: 'kaspanode.duckdns.org', publicKey: 'MCowBQYDK2VwAyEA7GLdQWdC6EM2Jx9F/j5+eHU+ocgNo2Y/U8z2NjE6GY0=' },
  { name: 'Blockzero', host: 'node.kaspacamp.org', publicKey: 'MCowBQYDK2VwAyEA5aLjvcrg0OBZY8GmKT7Lpqb5r60gWjIBjFYCyDED2XM=' },
  { name: 'Banana', host: 'cellcloud-banana.duckdns.org', publicKey: 'MCowBQYDK2VwAyEAwy3u0Yb99/OyklD/vFV1CktLkvmB47hQcWMQKO/6ksI=' },
];
const bootstrap = [
  { name:'Banana',alias:'banana',host:'cellcloud-banana.duckdns.org',url:'https://cellcloud-banana.duckdns.org/kasmail/v1/',
    id:'106089e229c6ac505e95312390dd873dd8622f5ae81316d8197ec8bad707bfc9',
    publicKey:'MCowBQYDK2VwAyEAz9HFN5elc0tehd1JN/sNxewxIuJB/F8rIfzEd99IhF4=' },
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
      const [checks,previous]=await Promise.all([
        Promise.allSettled([...current.values()].map(async profile=>({profile,verified:await check(profile,currentMailOrigin)}))),
        Promise.allSettled(legacyOperators.map(async profile=>({profile,verified:await check(profile,previousOrigin)}))),
      ]);
      const live=checks.flatMap(result=>result.status==='fulfilled'&&result.value.verified?[result.value.profile]:[]);
      const currentHosts=new Set(live.map(profile=>profile.host));
      for(const profile of live)if(remembered.size<32||remembered.has(profile.id))remembered.set(profile.id,profile);
      const legacy=previous.flatMap(result=>result.status==='fulfilled'&&result.value.verified?[result.value.profile]:[]);
      const verified=new Map([...legacy,...live].map(profile=>[profile.host,profile.name]));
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
