import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fetchPostalEventsWithSettings} from '../src/lib/postal';

test('cancels oversized postal output and accepts bounded text from the alternate endpoint',async t=>{
 let cancelled=false;
 t.mock.method(globalThis,'fetch',async(input:URL)=>{
  if(input.pathname.startsWith('/api/v1/'))return new Response(new ReadableStream({
   start(controller){controller.enqueue(new Uint8Array(256*1024+1));},
   cancel(){cancelled=true;},
  }));
  return Response.json({events:[{status:'Delivered',date:'2026-12-08',location:{unexpected:'object'}}]});
 });
 assert.deepEqual(await fetchPostalEventsWithSettings('fixture-bounded',''),[
  {title:'Delivered',date:'2026-12-08',location:undefined},
 ]);
 assert.equal(cancelled,true);
});
