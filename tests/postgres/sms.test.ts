import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresSms} from '../../src/lib/db/pg-sms';
import {createPostgresRepairIntake} from '../../src/lib/db/pg-repair-intake';
import {mutatePostgresRepairWork} from '../../src/lib/db/pg-repair-work';
import {verifyPostgresSmsGuards} from '../../src/lib/db/pg-sms-guards';

const connection=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(connection).pathname!=='/'+database)throw Error('Disposable native SMS database required');
const db=createPostgresDatabase({connectionString:connection,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:connection,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',sms=new PostgresSms(db,schema),owner=randomBytes(24).toString('hex'),staff=randomBytes(24).toString('hex'),foreign=randomBytes(24).toString('hex'),originalFetch=globalThis.fetch;
const status=(code:number)=>(error:unknown)=>(error as {status:number}).status===code;
let calls=0,template=0,ticket=0;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'SMS one','S1'),(2,'SMS two','S2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','sms.owner@fixture.invalid','unused','owner',1),(2,'Manager','sms.manager@fixture.invalid','unused','manager',1),(3,'Foreign','sms.foreign@fixture.invalid','unused','manager',2)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,mobile,branch_id) VALUES(1,'Customer','09123456789',1),(2,'Foreign customer','09123456788',2)`);await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,brand,model,branch_id) VALUES(1,1,'mobile','Fixture','Phone',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,mobile,branch_id) SELECT 500+n,'Bulk '||n,'0912'||lpad(n::text,7,'0'),1 FROM generate_series(1,501) n`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,mobile,branch_id) VALUES(2000,'ZZ Target','09123450987',1)`);
 await applyPostgresMigrations(db,schema);for(const [token,user]of [[owner,1],[staff,2],[foreign,3]])await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(String(token)),user,new Date(Date.now()+3600000).toISOString()]);
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('sms_provider','smsir'),('sms_api_key','synthetic-test-key'),('sms_sender','3000000000'),('sms_auto_send','0'),('public_base_url','https://panel.example.invalid'),('business_name','Synthetic SMS fixture') ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`);
 globalThis.fetch=async()=>{calls++;return Response.json({status:1,data:{messageId:10000+calls}});};
});
after(async()=>{globalThis.fetch=originalFetch;try{await db.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('finds customers beyond the former 500-row cap using current branch permissions',async()=>{
 const named=await sms.recipients(staff,1,'ZZ Target');
 assert.deepEqual(named.customers.map(row=>row.id),[2000]);
 assert.deepEqual((await sms.recipients(staff,1,'۰۹۱۲۳۴۵۰۹۸۷')).customers.map(row=>row.id),[2000]);
 assert.deepEqual((await sms.recipients(foreign,2,'ZZ Target')).customers,[]);
});
it('versions senior-only automation rules and applies configured templates to real status changes atomically',async()=>{
 const input={action:'create',name:'Status template',body:'{{customer_name}}: {{device}} / {{status}} / {{link}}',mode:'verify',provider_template_id:123,parameters:[{name:'NAME',value:'{{customer_name}}'},{name:'DEVICE',value:'{{device}}'}]},created=await sms.configure(owner,input,'sms-template-create');assert('id' in created&&typeof created.id==='number');template=created.id;assert.deepEqual(await sms.configure(owner,input,'sms-template-create'),created);await assert.rejects(()=>sms.configure(staff,input,'sms-template-forbidden'),status(403));
 await sms.configure(owner,{action:'rule',event:'Diagnosing',enabled:1,template_id:template,version:0},'sms-rule-create');await assert.rejects(()=>sms.configure(owner,{action:'rule',event:'Diagnosing',enabled:0,template_id:template,version:0},'sms-rule-stale'),status(409));
 ticket=(await createPostgresRepairIntake(db,schema,owner,1,{customer_id:1,device_id:1,problem:'Synthetic native SMS transition'},'sms-intake')).id;
 await mutatePostgresRepairWork(db,schema,owner,1,ticket,'status',{status:'Received',expected_work_version:0},'sms-received');
 assert.equal(await db.transaction(()=>sms.enqueueStatus(ticket,{name:'Received',notify_customer:1},1)),null);
 assert.equal((await sms.list(owner,1)).messages.length,0);
 await db.query(`UPDATE ${q('settings')} SET value='1' WHERE key='sms_auto_send'`);
 const old=await db.transaction(()=>sms.enqueueStatus(ticket,{name:'Received',notify_customer:1},1));
 assert.ok(old);
 await mutatePostgresRepairWork(db,schema,owner,1,ticket,'status',{status:'Diagnosing',expected_work_version:1},'sms-transition');
 await db.query(`UPDATE ${q('settings')} SET value='0' WHERE key='sms_auto_send'`);
 const message=(await sms.list(owner,1)).messages[0];assert.equal(message.ticket_id,ticket);assert.equal(message.branch_id,1);assert.equal(message.recipient,'09123456789');assert.match(String(message.body),/Fixture Phone/);assert.match(String(message.body),/https:\/\/panel.example.invalid\/track\?ticket=/);
 assert.equal(message.automatic_stale,false);
 assert.equal((await sms.list(owner,1)).messages.find(row=>row.id===old)?.automatic_stale,true);
 await assert.rejects(()=>sms.action(owner,1,{id:old,action:'send_now'},'sms-superseded-event'),status(409));
 const payload=(await db.query(`SELECT payload_json FROM ${q('messages')} WHERE id=$1`,[message.id])).rows[0].payload_json;
 assert.equal(JSON.parse(String(payload)).templateId,123);assert.equal(message.payload_json,undefined);assert.equal(calls,0);
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'estimates.view','deny')`);
 try{assert.doesNotMatch(String((await sms.list(staff,1)).messages[0].body),/Fixture Phone|panel\.example/);}
 finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=2 AND perm='estimates.view'`);}
 const foreignView=await sms.list(foreign,2);assert.equal(foreignView.messages.length,0);assert.equal((await sms.configuration(owner,1)).rules.find(row=>row.event==='Diagnosing')?.version,1);await assert.rejects(()=>sms.configure(owner,{name:'Stale template',version:1},'sms-template-stale',template),status(409));
});
it('queues manual messages once and enforces template context, branch access and valid recipients',async()=>{
 const body={customer_id:1,body:'Synthetic manual SMS'},one=await sms.queue(staff,1,body,'sms-manual-once'),two=await new PostgresSms(peer,schema).queue(staff,1,body,'sms-manual-once');assert.deepEqual(one,two);await assert.rejects(()=>sms.queue(foreign,2,body,'sms-manual-foreign'),status(404));await assert.rejects(()=>sms.queue(owner,1,{customer_id:1,template_id:template},'sms-manual-needs-ticket'),status(400));await assert.rejects(()=>sms.queue(owner,1,{customer_id:1,body:'x\0y'},'sms-manual-nul'),status(400));assert.equal((await db.query(`SELECT count(*) n FROM ${q('audit_logs')} WHERE action='create' AND entity='message' AND entity_id=$1`,[one.id])).rows[0].n,'1');
});
it('makes one provider call under concurrent dispatch and never repeats it when an HTTP receipt is replayed',async()=>{
 const message=await sms.queue(owner,1,{customer_id:1,body:'Concurrent dispatch'},'sms-concurrent-queue');let release!:()=>void,started!:()=>void;const waiting=new Promise<void>(resolve=>{release=resolve;}),ready=new Promise<void>(resolve=>{started=resolve;}),before=calls;
 globalThis.fetch=async()=>{calls++;started();await waiting;return Response.json({status:1,data:{messageId:20001,messageIds:[20001]}});};const first=sms.action(owner,1,{id:message.id,action:'send_now'},'sms-concurrent-dispatch');await ready;
 await assert.rejects(()=>new PostgresSms(peer,schema).action(owner,1,{id:message.id,action:'send_now'},'sms-concurrent-other'),status(409));release();assert.equal((await first).sent,true);await sms.action(owner,1,{id:message.id,action:'send_now'},'sms-concurrent-dispatch');assert.equal(calls,before+1);const saved=(await db.query(`SELECT status,attempts,provider_message_id FROM ${q('messages')} WHERE id=$1`,[message.id])).rows[0];assert.equal(saved.status,'sent');assert.equal(saved.attempts,'1');assert.equal(saved.provider_message_id,'20001');
 await assert.rejects(()=>sms.action(foreign,2,{id:message.id,action:'report'},'sms-report-foreign'),status(404));globalThis.fetch=async()=>{calls++;return Response.json({status:1,data:{messageId:20001,deliveryState:5}});};await sms.action(owner,1,{id:message.id,action:'report'},'sms-report');const report=(await db.query(`SELECT status,delivery_state FROM ${q('messages')} WHERE id=$1`,[message.id])).rows[0];assert.equal(report.status,'sent');assert.equal(report.delivery_state,'5');
 globalThis.fetch=async()=>{calls++;return Response.json({status:1,data:{messageId:20001,deliveryState:1}});};
 await sms.action(owner,1,{id:message.id,action:'report'},'sms-report-final');
 const finalized=calls;
 await sms.action(owner,1,{id:message.id,action:'report'},'sms-report-keep-final');
 assert.equal(calls,finalized);
 assert.ok((await sms.list(owner,1,'delivered')).messages.some(row=>row.id===message.id));
});
it('retains uncertain delivery until documented senior reconciliation and rejects direct content or provider-evidence rewrites',async()=>{
 const message=await sms.queue(owner,1,{customer_id:1,body:'Uncertain transport'},'sms-unknown-queue');globalThis.fetch=async()=>{calls++;throw Error('Synthetic acknowledgement loss');};assert.equal((await sms.action(owner,1,{id:message.id,action:'send_now'},'sms-unknown-send')).sent,false);assert.equal((await db.query(`SELECT status FROM ${q('messages')} WHERE id=$1`,[message.id])).rows[0].status,'unknown');
 await assert.rejects(()=>sms.action(staff,1,{id:message.id,action:'confirm_not_sent',confirmed:true,reason:'Synthetic provider review evidence'},'sms-reconcile-forbidden'),status(403));await assert.rejects(()=>sms.action(owner,1,{id:message.id,action:'retry'},'sms-unknown-retry'),status(409));await sms.action(owner,1,{id:message.id,action:'confirm_not_sent',confirmed:true,reason:'Synthetic provider review confirms no delivery'},'sms-reconcile-owner');assert.equal((await db.query(`SELECT status FROM ${q('messages')} WHERE id=$1`,[message.id])).rows[0].status,'queued');
 await assert.rejects(()=>db.query(`UPDATE ${q('messages')} SET body='Forged message' WHERE id=$1`,[message.id]),/immutable/);await assert.rejects(()=>db.query(`UPDATE ${q('messages')} SET provider_message_id='1' WHERE id=$1`,[message.id]));await assert.rejects(()=>db.transaction(async()=>{await db.query(`SELECT set_config('repaid.sms_action','recovery',true)`);await db.query(`UPDATE ${q('messages')} SET status='unknown',processing_at=NULL,dispatch_claim=NULL WHERE id=$1`,[message.id]);}),/isolated recovery/);
 await sms.action(owner,1,{id:message.id,action:'cancel'},'sms-unknown-cancel');
});
it('leaves an accepted but unrecorded send quarantined after audit failure instead of repeating the provider call',async()=>{
 const message=await sms.queue(owner,1,{customer_id:1,body:'Accepted but interrupted result'},'sms-lost-result-queue');globalThis.fetch=async()=>{calls++;return Response.json({status:1,data:{messageId:30001,messageIds:[30001]}});};const before=calls;
 await db.query(`CREATE FUNCTION ${q('sms_fixture_fail_audit')}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.action='dispatch' THEN RAISE EXCEPTION 'Synthetic dispatch audit failure';END IF;RETURN NEW;END$$`);await db.query(`CREATE TRIGGER sms_fixture_fail_audit BEFORE INSERT ON ${q('audit_logs')} FOR EACH ROW EXECUTE FUNCTION ${q('sms_fixture_fail_audit')}()`);
 const clock=Date.now;Date.now=()=>clock()-121000;try{await assert.rejects(()=>sms.action(owner,1,{id:message.id,action:'send_now'},'sms-lost-result-send'),/Synthetic dispatch audit failure/);}finally{Date.now=clock;}await db.query(`DROP TRIGGER sms_fixture_fail_audit ON ${q('audit_logs')}`);await db.query(`DROP FUNCTION ${q('sms_fixture_fail_audit')}()`);await sms.action(owner,1,{id:message.id,action:'send_now'},'sms-lost-result-send');assert.equal(calls,before+1);assert.equal((await db.query(`SELECT status FROM ${q('messages')} WHERE id=$1`,[message.id])).rows[0].status,'sending');
 await assert.rejects(()=>sms.action(owner,1,{id:message.id,action:'retry'},'sms-lost-result-other'),status(409));
 await db.query(`UPDATE ${q('settings')} SET value='1' WHERE key='sms_auto_send'`);const texts:string[]=[];globalThis.fetch=async(url,options)=>{calls++;if(options?.method==='POST'){const payload=JSON.parse(String(options.body));texts.push(String(payload.messageText??payload.parameters?.[0]?.value));return Response.json({status:1,data:{messageId:40000+calls,messageIds:[40000+calls]}});}return Response.json({status:1,data:{messageId:Number(String(url).split('/').at(-1)),deliveryState:5}});};await Promise.all([sms.worker(),new PostgresSms(peer,schema).worker()]);assert(!texts.includes('Accepted but interrupted result'));assert.equal((await db.query(`SELECT status FROM ${q('messages')} WHERE id=$1`,[message.id])).rows[0].status,'unknown');assert.equal(new Set(texts).size,texts.length);assert.equal((await db.query(`SELECT count(*) n FROM ${q('audit_logs')} WHERE action='sms_interrupted' AND entity_id=$1`,[message.id])).rows[0].n,'1');await db.query(`UPDATE ${q('settings')} SET value='0' WHERE key='sms_auto_send'`);
});
it('retains the original failed-message batch on replay instead of dispatching newly failed messages',async()=>{
 globalThis.fetch=async()=>{calls++;return new Response('',{status:400});};const original=await sms.queue(owner,1,{customer_id:1,body:'First failed batch item'},'sms-batch-first');await sms.action(owner,1,{id:original.id,action:'send_now'},'sms-batch-first-send');const first=await sms.action(owner,1,{action:'retry_all_failed'},'sms-batch-once');assert('retried' in first);assert.equal(first.retried,1);
 const later=await sms.queue(owner,1,{customer_id:1,body:'Later failed item'},'sms-batch-later');await sms.action(owner,1,{id:later.id,action:'send_now'},'sms-batch-later-send');const before=calls;await sms.action(owner,1,{action:'retry_all_failed'},'sms-batch-once');assert.equal(calls,before);assert.equal((await db.query(`SELECT attempts FROM ${q('messages')} WHERE id=$1`,[later.id])).rows[0].attempts,'1');
 const visible=await sms.pageSettings(staff,1);assert.equal(visible.canConfigure,false);assert(!('sms_api_key' in visible.values));assert(!('sms_webhook_url' in visible.values));assert.equal(visible.values.has_sms_api_key,'1');
});
it('verifies forward guards and detects altered SMS evidence functions',async()=>{
 assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);const original=(await db.query(`SELECT p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname='repaid_sms_catalog_guard'`,[schema])).rows[0].prosrc;
 await db.query(`CREATE OR REPLACE FUNCTION ${q('repaid_sms_catalog_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN RETURN NEW;END$$`);await assert.rejects(()=>verifyPostgresSmsGuards(db,schema),/missing or altered/);await db.query(`CREATE OR REPLACE FUNCTION ${q('repaid_sms_catalog_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $restore$${original}$restore$`);assert.equal((await verifyPostgresSmsGuards(db,schema)).verified,true);
});
it('validates the live account response and confirms the configured line against the provider account',async()=>{
 const previous=globalThis.fetch;
 try{
  globalThis.fetch=async(input,init)=>{
   const url=new URL(String(input));
   assert.equal(url.origin,'https://api.sms.ir');
   assert.equal(init?.method,'GET');
   assert.equal(new Headers(init?.headers).get('X-API-KEY'),'synthetic-test-key');
   return Response.json({status:1,data:url.pathname==='/v1/credit'?165.3:[3000000000,'3000000001']});
  };
  await assert.rejects(()=>sms.account(staff),status(403));
  const account=await sms.account(owner);
  assert.equal(account.credit,165.3);
  assert.deepEqual(account.lines,['3000000000','3000000001']);
  assert.equal(account.senderReady,true);
  globalThis.fetch=async input=>Response.json({status:1,data:new URL(String(input)).pathname.endsWith('/credit')?0:[3000000001]});
  assert.equal((await sms.account(owner)).senderReady,false);
  globalThis.fetch=async input=>Response.json({status:1,data:new URL(String(input)).pathname.endsWith('/credit')?null:[]});
  await assert.rejects(()=>sms.account(owner),status(502));
 }finally{globalThis.fetch=previous;}
});
it('sends the documented immediate bulk shape and quarantines gateway timeouts from retries',async()=>{
 const previous=globalThis.fetch,queued=await sms.queue(owner,1,{customer_id:1,body:'Synthetic gateway timeout'},'sms-http-timeout-queue');
 try{
  globalThis.fetch=async (input,init)=>{
   assert.equal(String(input),'https://api.sms.ir/v1/send/bulk');
   assert.deepEqual(JSON.parse(String(init?.body)),{lineNumber:3000000000,messageText:'Synthetic gateway timeout',mobiles:['09123456789'],sendDateTime:null});
   return new Response('',{status:408});
  };
  assert.equal((await sms.action(owner,1,{id:queued.id,action:'send_now'},'sms-http-timeout-send')).sent,false);
  assert.equal((await sms.list(owner,1,'unknown')).messages.some(row=>row.id===queued.id),true);
  await assert.rejects(()=>sms.action(owner,1,{id:queued.id,action:'retry'},'sms-http-timeout-retry'),status(409));
 }finally{globalThis.fetch=previous;}
});
