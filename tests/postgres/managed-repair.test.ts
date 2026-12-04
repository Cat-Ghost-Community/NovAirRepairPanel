import {PostgresSettings} from '../../src/lib/db/pg-settings';
import {readPostgresRepairJourney} from '../../src/lib/db/pg-repair-journey';
import {invoicePostgresRepair,settlePostgresRepair} from '../../src/lib/db/pg-repair-billing';
import {createPostgresInvoice,createPostgresCustomerReceipt} from '../../src/lib/db/pg-customer-finance';
import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import QRCode from 'qrcode';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {savePostgresWorkflow} from '../../src/lib/db/pg-repair-workflow';
import {createPostgresRepairIntake} from '../../src/lib/db/pg-repair-intake';
import {PostgresManagedRepair} from '../../src/lib/db/pg-managed-repair';
import {mutatePostgresRepairWork} from '../../src/lib/db/pg-repair-work';
import {mutatePostgresRepairItems} from '../../src/lib/db/pg-repair-items';
import {createPostgresPart} from '../../src/lib/db/pg-inventory-commands';
import {PostgresEstimates} from '../../src/lib/db/pg-estimates';
import {PostgresRepairDelivery} from '../../src/lib/db/pg-repair-delivery';
import {PostgresPayroll} from '../../src/lib/db/pg-payroll';
import {PostgresTeam} from '../../src/lib/db/pg-team';
import {managedLegacyQuoteFingerprintSql,postgresManagedFingerprintMatches} from '../../src/lib/db/pg-managed-repair-policy';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native managed repair database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:5},()=>randomBytes(24).toString('hex')),owner=tokens[1],technician=tokens[2],manager=tokens[3],reception=tokens[4],managed=new PostgresManagedRepair(db,schema),estimates=new PostgresEstimates(db,schema),delivery=new PostgresRepairDelivery(db,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;let id=0,part=0,estimateId=0,publicToken='',signature='';
const ticket=async()=>{const row=(await db.query(`SELECT * FROM ${q('repair_tickets')} WHERE id=$1`,[id])).rows[0];return {status_id:Number(row.status_id),technician_id:row.technician_id==null?null:Number(row.technician_id),work_version:Number(row.work_version),assignment_version:Number(row.assignment_version)};};
const state=async()=>{const row=(await db.query(`SELECT * FROM ${q('managed_repair_cases')} WHERE ticket_id=$1`,[id])).rows[0];return {stage:String(row.stage),version:Number(row.version)};};
before(async()=>{
 signature='data:image/png;base64,'+(await QRCode.toBuffer('Synthetic managed customer signature',{width:120})).toString('base64');await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Managed branch','MG1')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Business owner','managed.owner@fixture.invalid','unused','owner',NULL),(2,'Assigned technician','managed.tech@fixture.invalid','unused','technician',1),(3,'Repair manager','managed.manager@fixture.invalid','unused','repair_manager',1),(4,'Reception employee','managed.reception@fixture.invalid','unused','reception',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,mobile,branch_id) VALUES(1,'Managed customer','09123456789',1)`);await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,model,branch_id) VALUES(1,1,'mobile','Managed device',1)`);
 const statuses:[string,string[]][]=[['New',['Received']],['Received',['Diagnosing']],['Diagnosing',['Estimate Prepared']],['Estimate Prepared',['Waiting for Customer Approval']],['Waiting for Customer Approval',['Approved']],['Approved',['In Repair']],['In Repair',['Quality Control']],['Quality Control',['In Repair']],['Ready for Pickup',['Delivered']],['Delivered',[]]];
 for(let index=0;index<statuses.length;index++)await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,allowed_next,customer_visible,category) VALUES($1,$2,$3,1,$4)`,[index+1,statuses[index][0],JSON.stringify(statuses[index][1]),index===9?'closed':'open']);
 await db.query(`INSERT INTO ${q('inventory_locations')}(id,name,branch_id,is_default) VALUES(1,'Managed warehouse',1,1)`);await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('public_base_url','https://managed.fixture.invalid'),('sms_provider','none'),('sms_auto_send','0')`);
 await applyPostgresMigrations(db,schema);for(let user=1;user<=4;user++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[user]),user,new Date(Date.now()+3600000).toISOString()]);
 await savePostgresWorkflow(db,schema,owner,{branch_id:1,mode:'managed',revision:0,supervisors:[]},'managed-workflow');
 part=(await createPostgresPart(db,schema,owner,1,{name:'Managed physical part',price:101,purchase_price:40,opening_qty:5,quantity_precision:2},'managed-part')).id;
 await new PostgresPayroll(db,schema).mutate(owner,1,{action:'save_profile',user_id:3,salary_type:'percent',fixed_monthly:0,percent_repair:10,percent_parts:0,percent_only_labor:1,pay_period:'monthly',is_active:1},'managed-payroll-profile');
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('registers real reception in the general queue and records the manager and assigned recipient',async()=>{
 id=(await createPostgresRepairIntake(db,schema,reception,1,{customer_id:1,device_id:1,problem:'Synthetic managed fault'},'managed-intake')).id;await assert.rejects(()=>invoicePostgresRepair(db,schema,reception,1,id,'managed-premature-bill'),status(409));assert.equal((await state()).stage,'general');
 const view=await managed.read(manager,1,id);assert.equal(view.controller,true);assert.equal(view.state?.stage,'general');assert.ok(view.technicians.some(user=>user.id===3));assert.ok(view.approvers.some(user=>user.id===1));assert.ok(!view.approvers.some(user=>user.id===2));
 const first=(await db.query(`SELECT actor_id,actor_name,actor_role,to_stage FROM ${q('managed_repair_events')} WHERE ticket_id=$1 ORDER BY id`,[id])).rows;assert.equal(first.length,1);assert.equal(Number(first[0].actor_id),4);assert.equal(first[0].actor_name,'Reception employee');assert.equal(first[0].actor_role,'reception');
 await managed.action(manager,1,id,{action:'assign',version:0,technician_id:2},'managed-assign-diagnosis');assert.equal((await state()).stage,'diagnosis');
 const event=(await db.query(`SELECT actor_id,actor_name,recipient_id,recipient_name FROM ${q('managed_repair_events')} WHERE ticket_id=$1 ORDER BY id DESC LIMIT 1`,[id])).rows[0];assert.equal(Number(event.actor_id),3);assert.equal(event.actor_name,'Repair manager');assert.equal(Number(event.recipient_id),2);assert.equal(event.recipient_name,'Assigned technician');
 const row=await ticket();await mutatePostgresRepairWork(db,schema,technician,1,id,'start',{expected_work_version:row.work_version,version:row.assignment_version,workflow_revision:1},'managed-start-diagnosis');await mutatePostgresRepairWork(db,schema,technician,1,id,'diagnosis',{expected_work_version:(await ticket()).work_version,diagnosis:'Synthetic diagnosed issue'},'managed-diagnosis');
});
it('creates an unconsumed exact draft and preserves compatibility with the original historical local storage approval hash',async()=>{
 await mutatePostgresRepairItems(db,schema,technician,1,id,{items:[{kind:'part',ref_id:part,qty:'1.25'},{kind:'labor',name:'اجرت "آزمایش" / خدمات',qty:1,unit_price:100}]},'managed-quote-items');
 assert.equal(Number((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].qty),5);assert.equal((await db.query(`SELECT id FROM ${q('ticket_items')} WHERE ticket_id=$1 AND consumed=0`,[id])).rowCount,2);
 estimateId=(await estimates.create(technician,1,id,{},'managed-draft')).id;const raw=(await db.query(`SELECT status,total,public_token FROM ${q('estimates')} WHERE id=$1`,[estimateId])).rows[0];assert.equal(raw.status,'draft');assert.equal(Number(raw.total),226);publicToken=raw.public_token;assert.equal(await estimates.publicDetail(publicToken),null);
 const normalize=(row:Record<string,unknown>,numbers:string[])=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value!=null&&numbers.includes(key)?Number(value):value]));
 const e=normalize((await db.query(`SELECT id,ticket_id,customer_id,device_id,version,subtotal,discount,tax,total,deposit,valid_until FROM ${q('estimates')} WHERE id=$1`,[estimateId])).rows[0],['id','ticket_id','customer_id','device_id','version','subtotal','discount','tax','total','deposit']),t=normalize((await db.query(`SELECT estimate_id,customer_id,device_id,diagnostic_fee FROM ${q('repair_tickets')} WHERE id=$1`,[id])).rows[0],['estimate_id','customer_id','device_id','diagnostic_fee']),lines=(await db.query(`SELECT id,kind,ref_id,name,qty,unit_price,total FROM ${q('estimate_items')} WHERE estimate_id=$1 ORDER BY id`,[estimateId])).rows.map(row=>normalize(row,['id','ref_id','qty','unit_price','total'])),work=(await db.query(`SELECT id,kind,ref_id,name,qty,unit_price,warranty_days FROM ${q('ticket_items')} WHERE ticket_id=$1 ORDER BY id`,[id])).rows.map(row=>normalize(row,['id','ref_id','qty','unit_price','warranty_days']));
 const hash=createHash('sha256').update(JSON.stringify({estimate:e,ticket:t,lines,work})).digest('hex'),native=(await db.query(`SELECT ${managedLegacyQuoteFingerprintSql(schema,'$1','$2')} hash`,[estimateId,id])).rows[0].hash;assert.equal(native,hash);assert.equal(await postgresManagedFingerprintMatches(db,schema,id,estimateId,hash),true);assert.equal(await postgresManagedFingerprintMatches(db,schema,id,estimateId,'f'.repeat(64)),false);
});
it('requires explicit timer settlement and independent owner approval before accepting the customer signature',async()=>{
 await mutatePostgresRepairWork(db,schema,technician,1,id,'time.start',{expected_work_version:(await ticket()).work_version},'managed-explicit-timer');
 const version=(await state()).version;await assert.rejects(async()=>managed.action(technician,1,id,{action:'submit_estimate',version},'managed-no-timer-consent'),status(409));
 await managed.action(technician,1,id,{action:'submit_estimate',version,pause_timers:true},'managed-submit-estimate');assert.equal((await state()).stage,'manager_review');assert.equal((await db.query(`SELECT id FROM ${q('time_entries')} WHERE ticket_id=$1 AND ended_at IS NULL`,[id])).rowCount,0);
 await assert.rejects(async()=>managed.action(technician,1,id,{action:'forward',version:(await state()).version,approver_id:1},'managed-worker-cannot-forward'),status(403));
 await managed.action(manager,1,id,{action:'forward',version:(await state()).version,approver_id:1},'managed-forward-owner');assert.equal((await state()).stage,'owner_review');
 await assert.rejects(async()=>mutatePostgresRepairItems(db,schema,technician,1,id,{kind:'labor',name:'Unauthorized late cost',unit_price:10},'managed-locked-cost'),status(409));
 await managed.action(owner,1,id,{action:'approve_cost',version:(await state()).version},'managed-owner-approve');assert.equal((await state()).stage,'customer_approval');assert.equal((await estimates.publicDetail(publicToken))?.e.status,'sent');assert.equal(new URL((await managed.read(manager,1,id)).approval_url!).pathname,'/track/estimate/'+publicToken);
 await estimates.respond({token:publicToken,action:'approve',signature,signed_name:'Managed Customer',consent:true},'127.0.0.1','Synthetic test');assert.equal((await state()).stage,'approved_queue');
 const event=(await db.query(`SELECT actor_id,action,recipient_id FROM ${q('managed_repair_events')} WHERE ticket_id=$1 ORDER BY id DESC LIMIT 1`,[id])).rows[0];assert.equal(event.actor_id,null);assert.equal(event.action,'customer_approved');assert.equal(Number(event.recipient_id),3);
});
it('rolls handoff history, case state and recipient notifications back together and safely retries the same operation',async()=>{
 const target=(await createPostgresRepairIntake(db,schema,reception,1,{customer_id:1,device_id:1,problem:'Rollback managed fault'},'managed-rollback-intake')).id;
 await managed.action(manager,1,target,{action:'assign',version:0,technician_id:2},'managed-rollback-assign');
 await mutatePostgresRepairWork(db,schema,technician,1,target,'start',{expected_work_version:0,version:1,workflow_revision:1},'managed-rollback-accept');
 await mutatePostgresRepairWork(db,schema,technician,1,target,'diagnosis',{expected_work_version:1,diagnosis:'Rollback diagnosed issue'},'managed-rollback-diagnosis');await mutatePostgresRepairItems(db,schema,technician,1,target,{kind:'labor',name:'Rollback work',unit_price:50},'managed-rollback-work');await estimates.create(technician,1,target,{},'managed-rollback-draft');
 const original=db.query,counts=async()=>({events:(await db.query(`SELECT count(*) n FROM ${q('managed_repair_events')} WHERE ticket_id=$1`,[target])).rows[0].n,notices:(await db.query(`SELECT count(*) n FROM ${q('notifications')} n JOIN ${q('managed_repair_events')} e ON e.id=n.managed_event_id WHERE e.ticket_id=$1`,[target])).rows[0].n}),before=await counts(),body={action:'submit_estimate',version:1};
 db.query=(async(text:string,values?:unknown[])=>{if(text.startsWith(`UPDATE ${q('repair_tickets')} SET status_id=`))throw Error('Injected managed repair state failure');return original(text,values);}) as typeof db.query;
 try{await assert.rejects(async()=>managed.action(technician,1,target,body,'managed-rollback-submit'),/Injected managed repair state failure/);}finally{db.query=original;}
 assert.deepEqual(await counts(),before);assert.equal((await managed.read(manager,1,target)).state?.stage,'diagnosis');
 const first=await managed.action(technician,1,target,body,'managed-rollback-submit');assert.deepEqual(await managed.action(technician,1,target,body,'managed-rollback-submit'),first);assert.equal(Number((await counts()).events),Number(before.events)+1);
 await assert.rejects(async()=>managed.action(manager,1,target,{action:'forward',version:1,approver_id:1},'managed-stale-version'),status(409));await assert.rejects(async()=>db.query(`UPDATE ${q('managed_repair_cases')} SET stage='repair' WHERE ticket_id=$1`,[target]));
});
it('lets the repair manager assign the approved repair to themselves and finishes actual warehouse consumption',async()=>{
 await managed.action(manager,1,id,{action:'assign',version:(await state()).version,technician_id:3},'managed-self-assign-repair');assert.equal((await state()).stage,'repair');assert.equal(Number((await ticket()).technician_id),3);
 const row=await ticket();await mutatePostgresRepairWork(db,schema,manager,1,id,'start',{expected_work_version:row.work_version,version:row.assignment_version,workflow_revision:1},'managed-start-repair');assert.equal(Number((await ticket()).status_id),7);
 await assert.rejects(async()=>mutatePostgresRepairWork(db,schema,manager,1,id,'status',{expected_work_version:(await ticket()).work_version,status:'Ready for Pickup'},'managed-skip-handoff'),status(409));
 await assert.rejects(async()=>managed.action(manager,1,id,{action:'finish_repair',version:(await state()).version,note:'Previously allowed without QC',pause_timers:true},'managed-finish-no-qc'),status(409));
 const qc=async(token:string,kind:'status'|'qc',body:Record<string,unknown>,key:string)=>
  mutatePostgresRepairWork(db,schema,token,1,id,kind,{...body,expected_work_version:(await ticket()).work_version},key);
 await qc(manager,'status',{status:'Quality Control'},'managed-enter-qc');
 await qc(reception,'qc',{result:'fail',notes:'Functional test failed'},'managed-reject-qc');
 assert.equal((await ticket()).status_id,7);
 await assert.rejects(async()=>managed.action(manager,1,id,{action:'finish_repair',version:(await state()).version,note:'Unapproved repair complete',pause_timers:true},'managed-finish-rejected'),status(409));
 await qc(manager,'status',{status:'Quality Control'},'managed-enter-qc-again');
 await qc(reception,'qc',{result:'pass',notes:'Functional test passed'},'managed-approve-qc');
 assert.equal((await ticket()).status_id,8);
 await managed.action(manager,1,id,{action:'finish_repair',version:(await state()).version,note:'Actual synthetic repair complete',pause_timers:true},'managed-finish-repair');assert.equal((await state()).stage,'reception');assert.equal(Number((await ticket()).status_id),9);
 assert.equal(Number((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].qty),3.75);assert.equal((await db.query(`SELECT id FROM ${q('ticket_items')} WHERE ticket_id=$1 AND consumed=1`,[id])).rowCount,2);assert.equal((await db.query(`SELECT id FROM ${q('inventory_movements')} WHERE ref_type='ticket_item' AND type='repair_consumption'`)).rowCount,1);
});
it('bills the approved completed repair once, links actual advances, and separates settlement from customer delivery',async()=>{
 const movements=(await db.query(`SELECT * FROM ${q('inventory_movements')} ORDER BY id`)).rows;
 await assert.rejects(()=>invoicePostgresRepair(db,schema,technician,1,id,'managed-unauthorized-bill'),status(403));
 await createPostgresCustomerReceipt(db,schema,reception,1,{customer_id:1,ticket_id:id,amount:100,method:'cash'},'managed-real-advance');
 await new PostgresSettings(db,schema).save(owner,{values:{vat_enabled:'1',tax_rate:'25'}},'managed-tax-change');
 const draft=await createPostgresInvoice(db,schema,owner,1,{type:'repair',ticket_id:id,confirm:false},'managed-billing-draft');assert.equal(draft.status,'draft');assert.equal(draft.total,226);
 await assert.rejects(()=>settlePostgresRepair(db,schema,reception,1,id,{amount:10},'managed-draft-settle'),status(409));
 const invoice=await invoicePostgresRepair(db,schema,reception,1,id,'managed-final-invoice');assert.equal(invoice.id,draft.id);assert.equal(invoice.total,226);assert.equal(invoice.paid,100);assert.equal(invoice.status,'partially_paid');
 assert.equal((await invoicePostgresRepair(db,schema,reception,1,id,'managed-final-invoice')).id,invoice.id);
 await assert.rejects(()=>settlePostgresRepair(db,schema,reception,1,id,{amount:126,mark_delivered:true},'managed-no-admin-delivery'),status(409));assert.equal((await ticket()).status_id,9);
 const originalQuery=db.query;db.query=(async(text:string,values?:unknown[])=>{if(text.startsWith(`INSERT INTO ${q('audit_logs')}`)&&values?.[1]==='settle')throw Error('Injected settlement audit failure');return originalQuery(text,values);}) as typeof db.query;try{await assert.rejects(()=>settlePostgresRepair(db,schema,reception,1,id,{amount:126,method:'card'},'managed-actual-settlement'),/Injected settlement audit failure/);}finally{db.query=originalQuery;}assert.equal((await db.query(`SELECT id FROM ${q('payments')} WHERE ticket_id=$1`,[id])).rowCount,1);
 const settled=await settlePostgresRepair(db,schema,reception,1,id,{amount:126,method:'card'},'managed-actual-settlement');assert.deepEqual(await settlePostgresRepair(db,schema,reception,1,id,{amount:126,method:'card'},'managed-actual-settlement'),settled);assert.equal(settled.delivered,false);
 assert.equal((await ticket()).status_id,9);assert.equal((await db.query(`SELECT status,paid FROM ${q('invoices')} WHERE id=$1`,[invoice.id])).rows[0].status,'paid');assert.deepEqual((await db.query(`SELECT * FROM ${q('inventory_movements')} ORDER BY id`)).rows,movements);assert.equal((await db.query(`SELECT id FROM ${q('payments')} WHERE ticket_id=$1`,[id])).rowCount,2);
 await verifyPostgresMigrations(db,schema);
});
it('records final delivery only through the customer tracking signature and accrues the assigned manager commission once',async()=>{
 const request=await delivery.request(reception,1,id),token=new URL(request.tracking_url).pathname.split('/').at(-1),body={token,signed_name:'Managed Customer',signature,consent:true};await delivery.sign(body,'127.0.0.1');assert.equal((await delivery.sign(body,'127.0.0.1')).duplicate,true);assert.equal(Number((await ticket()).status_id),10);
 const runs=(await db.query(`SELECT user_id,earned_commission,status FROM ${q('payroll_runs')} WHERE source_ticket_id=$1`,[id])).rows;assert.equal(runs.length,1);assert.equal(Number(runs[0].user_id),3);assert.equal(Number(runs[0].earned_commission),10);assert.equal(runs[0].status,'pending');
 const events=(await db.query(`SELECT actor_id,action,from_stage,to_stage,case_version FROM ${q('managed_repair_events')} WHERE ticket_id=$1 ORDER BY id`,[id])).rows;assert.deepEqual(events.map(row=>row.action),['intake','assign','submit_estimate','forward','approve_cost','customer_approved','assign','finish_repair']);assert.deepEqual(events.map(row=>Number(row.case_version)),[0,1,2,3,4,5,6,7]);
 const notices=(await db.query(`SELECT user_id,managed_event_id FROM ${q('notifications')} WHERE managed_event_id IS NOT NULL`)).rows;assert.ok(notices.length>=4);assert.equal(new Set(notices.map(row=>row.user_id+':'+row.managed_event_id)).size,notices.length);await verifyPostgresMigrations(db,schema);
 await assert.rejects(async()=>db.query(`UPDATE ${q('managed_repair_events')} SET actor_name='Forged sender' WHERE ticket_id=$1`,[id]));
});

it('reads the actual referral, approval, billing and delivery history without exposing customer signatures or bearer tokens',async()=>{
 const result=await readPostgresRepairJourney(db,schema,owner,1,id);assert.ok(result.events.some(event=>event.kind==='accept'));assert.ok(result.events.some(event=>event.key.startsWith('handoff-')&&event.actor_name==='Repair manager'));assert.ok(result.events.some(event=>event.kind==='invoice'));assert.equal(result.events.filter(event=>event.kind==='payment').length,2);assert.equal(result.summary.status_name,'Delivered');assert.equal(result.summary.technician_name,'Repair manager');assert.ok(result.summary.delivered_at);assert.equal(result.next_cursor,null);
 const encoded=JSON.stringify(result);assert.ok(!encoded.includes(signature));assert.ok(!encoded.includes(publicToken));assert.ok(!encoded.includes('security_value_enc'));
 await assert.rejects(()=>readPostgresRepairJourney(db,schema,technician,1,id),status(403));await new PostgresSettings(db,schema).save(owner,{flag:'hide.prices',value:true},'managed-hide-prices',true);const hidden=await readPostgresRepairJourney(db,schema,reception,1,id);assert.ok(hidden.events.filter(event=>['estimate','invoice','payment'].includes(event.kind)).every(event=>event.meta?.total==null&&event.meta?.amount==null));await assert.rejects(()=>readPostgresRepairJourney(db,schema,owner,1,id,'invalid-cursor'),status(400));await assert.rejects(()=>readPostgresRepairJourney(db,schema,undefined,1,id),status(401));
});

it('lets an owner diagnose as a technician while preserving independent estimate approval',async()=>{
 const team=new PostgresTeam(db,schema);
 await team.patch(owner,1,{roles:['owner','technician'],expected_role_revision:0,branch_id:1},'managed-owner-technician');
 // Assigning an operating branch refreshes the account's login session.
 const workerToken=randomBytes(24).toString('hex');
 await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,1,$2)`,[postgresSessionDigest(workerToken),new Date(Date.now()+3600000).toISOString()]);
 const target=(await createPostgresRepairIntake(db,schema,reception,1,{customer_id:1,device_id:1,problem:'Owner-technician repair'},'managed-owner-intake')).id;
 assert.ok((await managed.read(manager,1,target)).technicians.some(user=>user.id===1));
 await managed.action(workerToken,1,target,{action:'assign',version:0,technician_id:1},'managed-owner-self-assign');
 await mutatePostgresRepairWork(db,schema,workerToken,1,target,'start',{expected_work_version:0,version:1,workflow_revision:1},'managed-owner-accept');
 await mutatePostgresRepairWork(db,schema,workerToken,1,target,'diagnosis',{expected_work_version:1,diagnosis:'Diagnosis by the assigned owner'},'managed-owner-diagnosis');
 await mutatePostgresRepairItems(db,schema,workerToken,1,target,{kind:'labor',name:'Owner-technician labor',unit_price:50},'managed-owner-work');
 await estimates.create(workerToken,1,target,{},'managed-owner-draft');
 await managed.action(workerToken,1,target,{action:'submit_estimate',version:1},'managed-owner-submit');
 const view=await managed.read(workerToken,1,target);
 assert.equal(view.technician,true);
 assert.equal(view.controller,true);
 assert.equal(view.state?.stage,'manager_review');
 assert.ok(!view.approvers.some(user=>user.id===1));
 await assert.rejects(()=>managed.action(workerToken,1,target,{action:'forward',version:2,approver_id:1},'managed-owner-self-approval'),status(400));
 await assert.rejects(()=>team.patch(workerToken,1,{roles:['owner'],expected_role_revision:1},'managed-owner-remove-worker'),status(409));
});
