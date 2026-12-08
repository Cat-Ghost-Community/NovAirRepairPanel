import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {createPostgresRepairGroup} from '../../src/lib/db/pg-repair-group';
import {createPostgresRepairIntake} from '../../src/lib/db/pg-repair-intake';
import {readPostgresRepairReceipt,readPostgresRepairGroupReceipt} from '../../src/lib/db/pg-repair-receipt';
import {savePostgresWorkflow} from '../../src/lib/db/pg-repair-workflow';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native group intake database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:5},()=>randomBytes(24).toString('hex')),owner=tokens[1],reception=tokens[2],foreign=tokens[4],status=(value:number)=>(error:unknown)=>(error as {status?:number}).status===value,oldKey=process.env.REPAID_ENCRYPTION_KEY;let groupId='';
const body={customer_id:1,devices:[{device_id:1,problem:'Original device fault',security_type:'pin',security_value:'Synthetic-Lock-123'},{type:'mobile',brand:'Synthetic',model:'Second group device',serial:'GROUP-SERIAL-2',problem:'Second device fault'}],cash_receipt:{amount:345,method:'cash',confirmed:true,reference:'GROUP-CASH-EVIDENCE-1'}};
before(async()=>{
 process.env.REPAID_ENCRYPTION_KEY=randomBytes(32).toString('hex');await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Group one','GR1'),(2,'Group two','GR2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','owner@group.fixture.invalid','unused','owner',NULL),(2,'Reception','reception@group.fixture.invalid','unused','reception',1),(3,'Assigned technician','tech@group.fixture.invalid','unused','technician',1),(4,'Foreign reception','foreign@group.fixture.invalid','unused','reception',2)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Surname only group',1)`);await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,category,allowed_next) VALUES(1,'New','waiting','["Received"]'),(2,'Received','open','["Diagnosing"]')`);
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('public_base_url','https://group.fixture.invalid'),('business_name','Synthetic group business'),('currency_unit','rial'),('sms_provider','none')`);
 await applyPostgresMigrations(db,schema);for(let user=1;user<=4;user++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[user]),user,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();if(oldKey===undefined)delete process.env.REPAID_ENCRYPTION_KEY;else process.env.REPAID_ENCRYPTION_KEY=oldKey;}});
it('creates actual devices, intake records and one documented unallocated advance atomically across retries',async()=>{
 const first=await createPostgresRepairGroup(db,schema,reception,1,body,'group-actual-cash');assert.deepEqual(await createPostgresRepairGroup(db,schema,reception,1,body,'group-actual-cash'),first);groupId=first.group_id;assert.equal(first.tickets.length,2);assert.ok(first.receipt);assert.equal(first.receipt.amount,345);
 assert.equal((await db.query(`SELECT id FROM ${q('payments')}`)).rowCount,1);assert.equal((await db.query(`SELECT id FROM ${q('devices')}`)).rowCount,2);assert.equal((await db.query(`SELECT id FROM ${q('repair_tickets')} WHERE group_receipt_id=$1`,[groupId])).rowCount,2);
 const fund=(await db.query(`SELECT * FROM ${q('installment_receipt_funds')}`)).rows[0];assert.equal(fund.ticket_id,null);assert.equal(fund.invoice_id,null);assert.equal(fund.sale_id,null);assert.equal(Number(fund.amount),345);assert.equal(Number(fund.allocated),0);
 const receipts=JSON.stringify((await db.query(`SELECT * FROM ${q('operation_receipts')}`)).rows);assert.ok(!receipts.includes('Synthetic-Lock-123'));assert.ok((await db.query(`SELECT security_value_enc FROM ${q('repair_tickets')} WHERE id=$1`,[first.tickets[0].id])).rows[0].security_value_enc);
 const print=await readPostgresRepairGroupReceipt(db,schema,reception,1,groupId);assert.equal(print.groupCash?.available,BigInt(345));assert.equal(print.groupCash?.amount,345);assert.ok([...print.amounts.values()].every(position=>position.net===BigInt(0)));assert.equal(print.currencyUnit,'rial');assert.equal(print.trackingBase,'https://group.fixture.invalid');assert.ok(print.tickets.every(ticket=>!Object.hasOwn(ticket,'security_value_enc')));
 const receipt=await readPostgresRepairReceipt(db,schema,reception,1,first.tickets[0].id);assert.equal(receipt.position.net,BigInt(0));assert.equal(receipt.t.id,first.tickets[0].id);
 await verifyPostgresMigrations(db,schema);
});
it('rejects duplicated devices, reused cash evidence, unconfirmed money and unauthorized initial assignment without partial writes',async()=>{
 const counts=async()=>({tickets:(await db.query(`SELECT count(*) n FROM ${q('repair_tickets')}`)).rows[0].n,devices:(await db.query(`SELECT count(*) n FROM ${q('devices')}`)).rows[0].n,payments:(await db.query(`SELECT count(*) n FROM ${q('payments')}`)).rows[0].n}),before=await counts();
 await assert.rejects(()=>createPostgresRepairGroup(db,schema,reception,1,{customer_id:1,devices:[{device_id:1},{device_id:1}]},'group-duplicate-device'),status(400));await assert.rejects(()=>createPostgresRepairGroup(db,schema,reception,1,body,'group-reused-cash'),status(409));await assert.rejects(()=>createPostgresRepairGroup(db,schema,reception,1,{...body,cash_receipt:{...body.cash_receipt,confirmed:false}},'group-unconfirmed-cash'),status(400));
 await assert.rejects(()=>createPostgresRepairGroup(db,schema,reception,1,{customer_id:1,devices:[{device_id:1,technician_id:3}]},'group-unauthorized-assign'),status(403));assert.deepEqual(await counts(),before);
 await assert.rejects(()=>readPostgresRepairGroupReceipt(db,schema,foreign,2,groupId),status(404));await assert.rejects(()=>createPostgresRepairIntake(db,schema,reception,1,{customer_id:1,device_id:1,group_receipt_id:groupId},'group-forged-identity'),status(409));await assert.rejects(()=>db.query(`DELETE FROM ${q('repair_group_receipts')}`));
});
it('rolls group members, registered devices, cash, events and operation identities back on a late audit failure',async()=>{
 const input={customer_id:1,devices:[{device_id:1},{type:'mobile',brand:'Synthetic',model:'Atomic retry device',serial:'ATOMIC-GROUP-RETRY'}],cash_receipt:{amount:77,method:'cash',confirmed:true,reference:'GROUP-CASH-ROLLBACK'}},original=db.query,before=(await db.query(`SELECT count(*) n FROM ${q('repair_tickets')}`)).rows[0].n;
 db.query=(async(text:string,values?:unknown[])=>{if(text.startsWith(`INSERT INTO ${q('audit_logs')}`)&&values?.[2]==='repair_group')throw Error('Injected group audit failure');return original(text,values);}) as typeof db.query;
 try{await assert.rejects(()=>createPostgresRepairGroup(db,schema,reception,1,input,'group-atomic-retry'),/Injected group audit failure/);}finally{db.query=original;}
 assert.equal((await db.query(`SELECT count(*) n FROM ${q('repair_tickets')}`)).rows[0].n,before);assert.equal((await db.query(`SELECT id FROM ${q('devices')} WHERE serial='ATOMIC-GROUP-RETRY'`)).rowCount,0);assert.equal((await db.query(`SELECT id FROM ${q('payments')} WHERE reference='GROUP-CASH-ROLLBACK'`)).rowCount,0);
 const saved=await createPostgresRepairGroup(db,schema,reception,1,input,'group-atomic-retry');assert.equal(saved.tickets.length,2);assert.equal(saved.receipt?.amount,77);
});
it('runs authorized initial assignment through the real managed general queue and retains its initiator and recipient',async()=>{
 await savePostgresWorkflow(db,schema,owner,{branch_id:1,mode:'managed',revision:0,supervisors:[]},'group-managed-workflow');const first=await createPostgresRepairIntake(db,schema,owner,1,{customer_id:1,device_id:1,technician_id:3},'group-initial-assignment');
 const events=(await db.query(`SELECT action,actor_id,recipient_id,to_stage FROM ${q('managed_repair_events')} WHERE ticket_id=$1 ORDER BY id`,[first.id])).rows;assert.deepEqual(events.map(event=>event.action),['intake','assign']);assert.equal(Number(events[1].actor_id),1);assert.equal(Number(events[1].recipient_id),3);assert.equal(events[1].to_stage,'diagnosis');assert.deepEqual(await createPostgresRepairIntake(db,schema,owner,1,{customer_id:1,device_id:1,technician_id:3},'group-initial-assignment'),first);
 await verifyPostgresMigrations(db,schema);
});
