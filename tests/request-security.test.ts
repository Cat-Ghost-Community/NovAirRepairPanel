import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isSameOriginMutation} from '../src/lib/request-security';
import {trustedClientAddress} from '../src/lib/request-address';

test('requires a verified origin for writes and permits ordinary reads',()=>{
 const origin=process.env.APP_ORIGIN||'https://panel.example.test';
 const post=(headers:Record<string,string>)=>new Request(origin+'/api/settings',{method:'POST',headers});
 assert.equal(isSameOriginMutation(post({Origin:origin})),true);
 assert.equal(isSameOriginMutation(post({'Sec-Fetch-Site':'same-origin'})),true);
 assert.equal(isSameOriginMutation(post({})),false);
 assert.equal(isSameOriginMutation(post({'Sec-Fetch-Site':'same-site'})),false);
 assert.equal(isSameOriginMutation(post({Origin:'null','Sec-Fetch-Site':'same-origin'})),false);
 assert.equal(isSameOriginMutation(post({Origin:'https://other.example.test'})),false);
 assert.equal(isSameOriginMutation(post({Origin:origin,'Sec-Fetch-Site':'cross-site'})),false);
 assert.equal(isSameOriginMutation(new Request(origin+'/track')),true);
});

test('signature attribution uses only the explicitly trusted proxy address',()=>{
 const headers=new Headers({'X-Forwarded-For':'192.0.2.6','X-Real-IP':'2001:db8::17'});
 assert.equal(trustedClientAddress(headers,false),null);
 assert.equal(trustedClientAddress(headers,true),'2001:db8::17');
 headers.set('X-Real-IP','192.0.2.6, 192.0.2.7');
 assert.equal(trustedClientAddress(headers,true),null);
});
