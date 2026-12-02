import {hash,canonicalJson} from './integrity.js';
export const PROTOCOL='cellcloud-peer/1';
export const NETWORK_IDS=Object.freeze(['testnet-10','mainnet']);
export function networkId(value){if(!NETWORK_IDS.includes(value))throw Error('UNSUPPORTED_NETWORK');return value;}
export function sameNetwork(expected,actual){networkId(expected);if(expected!==actual)throw Error('PEER_NETWORK_MISMATCH');}
export const NETWORKS=Object.freeze({
 'testnet-10':Object.freeze({prefix:'kaspatest',treasury:'kaspatest:qrcr94cg97wttesqe666c0tedchgsla8v0t0xtz36h0kq4c9sra7sg874r00y',pool:'kaspatest:qq33w2hqc6te7t90vry9n2l4lylz8ktpp96tvn806hqccxjusgnzzdp9l4z38',paymentsEnabled:true}),
 mainnet:Object.freeze({prefix:'kaspa',treasury:'kaspa:qypy2qak6dcrp4vdspea0rvv27z4tea5gtugd4jvxmhtz9k5wzj9jyc9572x0m2',pool:null,paymentsEnabled:false})
});
export function requirePaymentNetwork(id){const config=NETWORKS[networkId(id)];if(!config.paymentsEnabled||!config.pool)throw Error('MAINNET_PAYMENTS_NOT_ENABLED');return config;}

export function paymentContext(id){const config=requirePaymentNetwork(id);return hash(canonicalJson({network:id,split:'90/10',pool:config.pool,treasury:config.treasury}));}
