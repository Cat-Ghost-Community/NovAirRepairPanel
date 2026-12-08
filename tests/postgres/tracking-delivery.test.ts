import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import QRCode from 'qrcode';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresTracking} from '../../src/lib/db/pg-tracking';
import {PostgresRepairDelivery} from '../../src/lib/db/pg-repair-delivery';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native tracking database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',owner=randomBytes(24).toString('hex'),tracking=new PostgresTracking(db,schema),delivery=new PostgresRepairDelivery(db,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
let signature='',publicToken='';
before(async()=>{
 signature='data:image/png;base64,'+(await QRCode.toBuffer('Customer delivery evidence',{width:120})).toString('base64');
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Delivery branch','DL1')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','delivery.owner@fixture.invalid','unused','owner',NULL),(3,'Technician','delivery.technician@fixture.invalid','unused','technician',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,mobile,branch_id) VALUES(1,'Delivery customer','09123456789',1)`);
 await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,model,branch_id) VALUES(1,1,'mobile','Public device',1)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,allowed_next,customer_visible) VALUES(1,'Ready for Pickup','["Delivered"]',1),(2,'Delivered','[]',1)`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,technician_id) VALUES(1,'DELIVERY-1',1,1,1,1,3),(2,'DELIVERY-2',1,1,1,1,NULL),(3,'DELIVERY-3',1,1,1,1,NULL)`);
 await db.query(`INSERT INTO ${q('ticket_items')}(ticket_id,kind,name,qty,unit_price,consumed) VALUES(1,'service','Actual delivered service',1,100,1)`);
 await db.query(`INSERT INTO ${q('payroll_profiles')}(user_id,salary_type,percent_repair,percent_parts,is_active) VALUES(3,'percent',10,0,1)`);
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('public_base_url','https://delivery.fixture.invalid') ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`);
 await applyPostgresMigrations(db,schema);
 await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,1,$2)`,[postgresSessionDigest(owner),new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('commits failed public authentication counters and normalizes Persian phone digits',async()=>{
 for(let n=0;n<10;n++)await assert.rejects(()=>tracking.verify({ticket:'MISSING-1',phone:'09123456789'}),status(403));
 await assert.rejects(()=>tracking.verify({ticket:'MISSING-1',phone:'09123456789'}),status(429));
 const result=await tracking.verify({ticket:'delivery-1',phone:'۰۹۱۲۳۴۵۶۷۸۹'});assert.match(result.token??'',/^[a-f0-9]{64}$/);publicToken=result.token!;
 assert.equal(await tracking.resolve(publicToken),1);assert.equal(await tracking.resolve('bad-token'),null);
 const stored=(await db.query(`SELECT token_hash FROM ${q('tracking_tokens')}`)).rows;assert.ok(stored.some(row=>row.token_hash===createHash('sha256').update(publicToken).digest('hex')));assert.ok(stored.every(row=>row.token_hash!==publicToken));
});
it('bounds public tracking verification across distinct tickets from the same verified client',async()=>{
 for(let index=0;index<60;index++){
  await assert.rejects(()=>tracking.verify({ticket:'OTHER-TEST-'+index,phone:'09123456789'},'192.0.2.60'),status(403));
 }
 await assert.rejects(()=>tracking.verify({ticket:'delivery-1',phone:'09123456789'},'192.0.2.60'),status(429));
 assert.match((await tracking.verify({ticket:'delivery-1',phone:'09123456789'},'192.0.2.61')).token,/^[a-f0-9]{64}$/);
});

it('keeps request identity stable and commits one customer signature with full provenance',async()=>{
 const request=await delivery.request(owner,1,1);assert.match(request.tracking_url,/^https:\/\/delivery\.fixture\.invalid\/track\/[a-f0-9]{64}$/);
 await delivery.request(owner,1,1);assert.equal(Number((await db.query(`SELECT revision FROM ${q('repair_delivery_requests')} WHERE ticket_id=1`)).rows[0].revision),0);
 const signed=await delivery.sign({token:publicToken,signed_name:'Customer Recipient',signature,consent:true},'127.0.0.1');assert.equal(signed.duplicate,false);
 const row=(await db.query(`SELECT status_id,delivery_signature,delivery_signed_name,delivered_by,work_version FROM ${q('repair_tickets')} WHERE id=1`)).rows[0];assert.equal(Number(row.status_id),2);assert.equal(row.delivery_signature,signature);assert.equal(row.delivery_signed_name,'Customer Recipient');assert.equal(Number(row.delivered_by),1);assert.equal(Number(row.work_version),1);
 assert.equal((await db.query(`SELECT id FROM ${q('repair_status_history')} WHERE ticket_id=1 AND delivery_command_id IS NOT NULL`)).rowCount,1);
 assert.equal(Number((await db.query(`SELECT earned_commission FROM ${q('payroll_runs')} WHERE source_ticket_id=1 AND user_id=3`)).rows[0].earned_commission),10);
 assert.equal((await delivery.sign({token:publicToken,signed_name:'Customer Recipient',signature,consent:true},'127.0.0.1')).duplicate,true);
 await assert.rejects(()=>delivery.sign({token:publicToken,signed_name:'Another Recipient',signature,consent:true},'127.0.0.1'),status(409));
 await assert.rejects(()=>db.query(`UPDATE ${q('repair_tickets')} SET delivery_signed_name='Overwrite' WHERE id=1`));
 const detail=await tracking.detail(publicToken);assert.ok(detail?.visible);assert.equal(detail.t.delivery_signed_name,'Customer Recipient');
});
it('rolls the signature and delivered status back when its audit cannot be recorded',async()=>{
 const request=await delivery.request(owner,1,3),token=new URL(request.tracking_url).pathname.split('/').at(-1),original=db.query;
 db.query=(async(text:string,values?:unknown[])=>{if(text.includes("'customer_signature'"))throw Error('Injected customer signature audit failure');return original(text,values);}) as typeof db.query;
 try{await assert.rejects(()=>delivery.sign({token,signed_name:'Rollback Recipient',signature,consent:true},null),/Injected customer signature audit failure/);}finally{db.query=original;}
 const row=(await db.query(`SELECT status_id,delivery_signature,work_version FROM ${q('repair_tickets')} WHERE id=3`)).rows[0];assert.equal(Number(row.status_id),1);assert.equal(row.delivery_signature,null);assert.equal(Number(row.work_version),0);
 assert.equal((await db.query(`SELECT id FROM ${q('pg_repair_delivery_commands')} WHERE ticket_id=3`)).rowCount,0);
 assert.equal((await db.query(`SELECT fulfilled_at FROM ${q('repair_delivery_requests')} WHERE ticket_id=3`)).rows[0].fulfilled_at,null);
 assert.equal((await delivery.sign({token,signed_name:'Rollback Recipient',signature,consent:true},null)).duplicate,false);
});
it('binds postal changes to durable commands and rejects payload changes on replay',async()=>{
 const key='postal_'+randomBytes(12).toString('hex'),payload={postal_tracking:'POSTAL-12345'};
 const first=await delivery.postal(owner,1,2,payload,key),second=await delivery.postal(owner,1,2,payload,key);assert.deepEqual(second,first);
 assert.equal((await db.query(`SELECT id FROM ${q('pg_repair_delivery_commands')} WHERE ticket_id=2`)).rowCount,1);
 assert.equal((await db.query(`SELECT postal_tracking FROM ${q('repair_tickets')} WHERE id=2`)).rows[0].postal_tracking,'POSTAL-12345');
 await assert.rejects(()=>delivery.postal(owner,1,2,{postal_tracking:'CHANGED-12345'},key),status(409));
 await assert.rejects(()=>db.query(`UPDATE ${q('repair_tickets')} SET postal_tracking='FORGED' WHERE id=2`));
});
