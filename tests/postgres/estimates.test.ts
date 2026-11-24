import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import QRCode from 'qrcode';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresEstimates} from '../../src/lib/db/pg-estimates';
import {mutatePostgresRepairItems} from '../../src/lib/db/pg-repair-items';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native estimate database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',owner=randomBytes(24).toString('hex'),repo=new PostgresEstimates(db,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;let signature='';
before(async()=>{
 signature='data:image/png;base64,'+(await QRCode.toBuffer('Synthetic customer estimate signature',{width:120})).toString('base64');
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Estimate branch','ES1')`);await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','estimates.owner@fixture.invalid','unused','owner',NULL)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Estimate customer',1)`);await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,model,branch_id) VALUES(1,1,'mobile','Estimated device',1)`);await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,allowed_next,customer_visible) VALUES(1,'Received','["Approved"]',1),(2,'Approved','[]',1)`);
 for(let id=1;id<=4;id++){await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,diagnostic_fee) VALUES($1,$2,1,1,1,1,9)`,[id,'ESTIMATE-TICKET-'+id]);await db.query(`INSERT INTO ${q('ticket_items')}(ticket_id,kind,name,qty,unit_price,consumed) VALUES($1,'labor','Exact fractional work',0.5,101,1)`,[id]);}
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('vat_enabled','1'),('tax_rate','10')`);await applyPostgresMigrations(db,schema);await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,1,$2)`,[postgresSessionDigest(owner),new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('creates one immutable exact quote with the diagnostic fee, tax and original ticket linkage',async()=>{
 const result=await repo.create(owner,1,1,{deposit:10},'estimate-create-once');assert.deepEqual(await repo.create(owner,1,1,{deposit:10},'estimate-create-once'),result);
 const row=(await db.query(`SELECT * FROM ${q('estimates')} WHERE id=$1`,[result.id])).rows[0];assert.equal(Number(row.subtotal),60);assert.equal(Number(row.tax),6);assert.equal(Number(row.total),66);assert.equal(row.status,'sent');assert.match(row.public_token,/^[a-f0-9]{64}$/);
 const detail=await repo.publicDetail(row.public_token);assert.ok(detail);assert.equal(detail.e.total,66);assert.equal(detail.items.length,2);assert.equal(detail.items[0].total,51);
 const audit=(await db.query(`SELECT "after" FROM ${q('audit_logs')} WHERE entity='estimate' AND entity_id=$1`,[result.id])).rows;assert.equal(audit.length,1);assert.ok(!audit[0].after.includes(row.public_token));
 await assert.rejects(()=>db.query(`UPDATE ${q('estimate_items')} SET total=1 WHERE estimate_id=$1`,[result.id]));await verifyPostgresMigrations(db,schema);
});
it('requires consent and a real PNG, then commits one customer decision and its actual approved history',async()=>{
 const e=(await db.query(`SELECT * FROM ${q('estimates')} WHERE ticket_id=1`)).rows[0],body={token:e.public_token,action:'approve',signed_name:'Synthetic Customer',signature,consent:true};
 await assert.rejects(()=>repo.respond({...body,consent:false},null,null),status(400));await assert.rejects(()=>repo.respond({...body,signature:'data:image/png;base64,aA=='},null,null),status(400));
 assert.equal((await repo.respond(body,'127.0.0.1','Synthetic test')).duplicate,false);assert.equal((await repo.respond(body,'127.0.0.1','Synthetic test')).duplicate,true);
 const row=(await db.query(`SELECT status,signature_data,consent_text FROM ${q('estimates')} WHERE id=$1`,[e.id])).rows[0];assert.equal(row.status,'approved');assert.equal(row.signature_data,signature);assert.ok(row.consent_text);
 assert.equal((await db.query(`SELECT id FROM ${q('repair_status_history')} WHERE estimate_decision_id=$1 AND user_id IS NULL`,[e.id])).rowCount,1);assert.equal(Number((await db.query(`SELECT status_id FROM ${q('repair_tickets')} WHERE id=1`)).rows[0].status_id),2);
 await assert.rejects(()=>repo.respond({...body,signed_name:'Different Recipient'},null,null),status(409));await assert.rejects(()=>repo.respond({token:e.public_token,action:'reject',reason:'Changed decision'},null,null),status(409));
});
it('rejects stale cost evidence and preserves rejection without silently cancelling physical or financial records',async()=>{
 const stale=await repo.create(owner,1,2,{},'estimate-stale-quote');await mutatePostgresRepairItems(db,schema,owner,1,2,{kind:'labor',name:'Additional work',unit_price:20},'estimate-changed-work');const token=(await db.query(`SELECT public_token FROM ${q('estimates')} WHERE id=$1`,[stale.id])).rows[0].public_token;await assert.rejects(()=>repo.respond({token,action:'approve',signed_name:'Synthetic Customer',signature,consent:true},null,null),status(409));
 const fresh=await repo.create(owner,1,2,{},'estimate-revised-quote'),revision=(await db.query(`SELECT version,total FROM ${q('estimates')} WHERE id=$1`,[fresh.id])).rows[0];assert.equal(Number(revision.version),2);assert.equal(Number(revision.total),88);assert.equal(await repo.publicDetail(token),null);assert.equal(Number((await db.query(`SELECT total FROM ${q('estimates')} WHERE id=$1`,[stale.id])).rows[0].total),66);
 const rejected=await repo.create(owner,1,3,{},'estimate-rejected-quote'),publicToken=(await db.query(`SELECT public_token FROM ${q('estimates')} WHERE id=$1`,[rejected.id])).rows[0].public_token;const result=await repo.respond({token:publicToken,action:'reject',reason:'Customer declined'},null,null);assert.equal(result.duplicate,false);assert.equal((await repo.respond({token:publicToken,action:'reject',reason:'Customer declined'},null,null)).duplicate,true);
 assert.equal(Number((await db.query(`SELECT status_id FROM ${q('repair_tickets')} WHERE id=3`)).rows[0].status_id),1);assert.equal((await db.query(`SELECT status FROM ${q('estimates')} WHERE id=$1`,[rejected.id])).rows[0].status,'rejected');
});
it('rolls the decision, signature, status history and automatic audit back if its customer event fails',async()=>{
 const result=await repo.create(owner,1,4,{},'estimate-rollback-quote'),publicToken=(await db.query(`SELECT public_token FROM ${q('estimates')} WHERE id=$1`,[result.id])).rows[0].public_token,body={token:publicToken,action:'approve',signed_name:'Rollback Customer',signature,consent:true},original=db.query;
 db.query=(async(text:string,values?:unknown[])=>{if(text.includes(`INSERT INTO ${q('customer_events')}`))throw Error('Injected estimate event failure');return original(text,values);}) as typeof db.query;
 try{await assert.rejects(()=>repo.respond(body,null,null),/Injected estimate event failure/);}finally{db.query=original;}
 assert.equal((await db.query(`SELECT status FROM ${q('estimates')} WHERE id=$1`,[result.id])).rows[0].status,'sent');assert.equal(Number((await db.query(`SELECT status_id FROM ${q('repair_tickets')} WHERE id=4`)).rows[0].status_id),1);assert.equal((await db.query(`SELECT id FROM ${q('repair_status_history')} WHERE estimate_decision_id=$1`,[result.id])).rowCount,0);
 assert.equal((await repo.respond(body,null,null)).duplicate,false);
});
