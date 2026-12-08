import {isIP} from 'node:net';

/** The managed proxy overwrites this header and the application listens on loopback. */
export function trustedClientAddress(headers:Headers,trustProxy=process.env.REPAID_TRUST_PROXY==='1'){
 const address=trustProxy?headers.get('x-real-ip')?.trim():null;
 return address&&isIP(address)?address:null;
}
