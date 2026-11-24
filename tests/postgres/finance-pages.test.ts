import {postgresMutateBank} from '../../src/lib/db/postgres-bank';
import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresFinancePages} from '../../src/lib/db/pg-finance-pages';
import {PostgresOfficePages} from '../../src/lib/db/pg-office-pages';
import {postgresRepairPrivateRecord} from '../../src/lib/db/pg-repair-private-http';
import {encryptCredential} from '../../src/lib/secrets';
import {postgresOperationalFinance} from '../../src/lib/db/pg-operational-finance';
import {postgresPanelReport} from '../../src/lib/db/pg-panel-report';
import {postgresCustomerStatement} from '../../src/lib/db/pg-customer-statement';

const connection=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(connection).pathname!=='/'+name)throw Error('Disposable native finance-page database required');
const db=createPostgresDatabase({connectionString:connection,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(table:string)=>'"'+schema+'"."'+table+'"',owner=randomBytes(24).toString('hex'),manager=randomBytes(24).toString('hex'),pages=new PostgresFinancePages(db,schema),today=new Date().toISOString().slice(0,10);
const originalKey=process.env.REPAID_ENCRYPTION_KEY,credential=randomBytes(16).toString('hex');
before(async()=>{
 process.env.REPAID_ENCRYPTION_KEY=randomBytes(32).toString('hex');
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Finance one','F1'),(2,'Finance two','F2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','finance.owner@fixture.invalid','unused','owner',1),(2,'Manager','finance.manager@fixture.invalid','unused','manager',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Surname only',1),(2,'Foreign customer',2)`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(3,'Inventory','finance.inventory@fixture.invalid','unused','inventory',1)`);
 await db.query(`INSERT INTO ${q('parts')}(id,name,price) VALUES(1,'Label part',25)`);
 await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,model,branch_id) VALUES(1,1,'mobile','Known device',1)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name) VALUES(1,'Finance source intake')`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id) VALUES(1,'OFFICE-1',1,1,1,1)`);
 await db.query(`UPDATE ${q('repair_tickets')} SET security_value_enc=$1 WHERE id=1`,[encryptCredential(credential)]);
 await db.query(`INSERT INTO ${q('repair_attachments')}(id,ticket_id,filename,mime,size,data,uploaded_by) VALUES(1,1,'evidence.txt','text/plain',3,$1,1)`,[Buffer.from('abc')]);
 for(const [id,branch]of [[1,1],[2,2]])await db.query(`INSERT INTO ${q('expenses')}(id,branch_id,user_id,category,amount,date,vendor) VALUES($1,$2,1,'Tools',100,$3,'Original vendor')`,[id,branch,today]);
 await db.query(`INSERT INTO ${q('expenses')}(id,branch_id,user_id,category,amount,date,vendor) VALUES(3,2,1,'Historical aggregate',9007199254740991,$1,'Exact boundary fixture')`,[today]);
 await db.query(`INSERT INTO ${q('payments')}(id,customer_id,branch_id,number,method,direction,amount,created_at) VALUES(1,1,1,'CASH-1','cash','in',100,$1),(2,1,1,'PENDING-1','check','in',200,$1),(3,1,1,'PAID-1','check','in',300,$1),(4,2,2,'FOREIGN-1','cash','in',900,$1)`,[today+' 12:00:00']);
 await db.query(`INSERT INTO ${q('checks')}(id,kind,amount,due_date,payment_id,customer_id,branch_id,status,settled_at) VALUES(1,'received',200,$1,2,1,1,'in_hand',NULL),(2,'received',300,$1,3,1,1,'passed',$2)`,[today,today+' 12:00:00']);
 await db.query(`INSERT INTO ${q('refunds')}(id,payment_id,customer_id,branch_id,user_id,amount,reason,created_at) VALUES(1,1,1,1,1,20,'Documented original refund',$1)`,[today+' 12:01:00']);
 await applyPostgresMigrations(db,schema);for(const [token,id]of [[owner,1],[manager,2]])await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(String(token)),id,new Date(Date.now()+3600000).toISOString()]);
 await db.query(`INSERT INTO ${q('bank_accounts')}(id,name,current_balance) VALUES(1,'Central account',0)`);await postgresMutateBank(db,schema,owner,'finance-fixture-bank-deposit',{account_id:1,type:'deposit',amount:1000,date:today});
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();if(originalKey===undefined)delete process.env.REPAID_ENCRYPTION_KEY;else process.env.REPAID_ENCRYPTION_KEY=originalKey;}});
it('keeps expense filters, monthly totals and paging inside current branch authorization',async()=>{
 const view=await pages.expenses(manager,1,{category:'Tools',q:'Original'});assert.equal(view.total,1);assert.equal(view.monthTotal,BigInt(100));assert.equal(view.expenses[0].branch_id,1);assert.equal((await pages.expenses(owner,null,{})).total,3);await assert.rejects(()=>pages.expenses(manager,2,{}),error=>(error as {status:number}).status===403);
});
it('distinguishes collected cheques from unsettled instruments and retains dated refund evidence',async()=>{
 const view=await pages.payments(manager,1,{});assert.equal(view.total,3);assert.equal(view.inToday,BigInt(400));assert.equal(view.inMonth,BigInt(400));assert.equal(view.refunded,BigInt(20));assert.equal(view.payments.find(row=>row.id===2)?.settled,false);assert.equal(view.payments.find(row=>row.id===3)?.settled,true);assert.equal(view.refunds.length,1);
 const checks=await pages.checks(manager,1,{q:'Surname only'});assert.equal(checks.total,2);assert.equal(checks.checks[0].customer_name,' Surname only');
});
it('enforces central banking access, scoped searches and safe invalid filters',async()=>{
 assert.equal((await pages.bank(owner,null,{})).total,BigInt(1000));await assert.rejects(()=>pages.bank(manager,1,{}),error=>(error as {status:number}).status===403);assert.equal((await pages.expenses(manager,1,{q:"'; DROP TABLE expenses; --"})).total,0);await assert.rejects(()=>pages.checks(manager,1,{account:'0'}));await assert.rejects(()=>pages.bank(owner,null,{from:'2026-02-30'}));
});
it('provides scoped calendar, labels and immutable audit reads without exposing repairs to inventory-only employees',async()=>{
 const office=new PostgresOfficePages(db,schema),calendar=await office.calendar(manager,1,today,today);assert.equal(calendar.checks.length,1);assert.equal(calendar.checks[0].amount,200);
 const labels=await office.labels(owner,null);assert.equal(labels.parts[0].price,25);assert.equal(labels.recentTickets[0].customer,'Surname only');assert.equal(labels.recentTickets[0].device,'Known device');
 const inventory=randomBytes(24).toString('hex');await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,3,$2)`,[postgresSessionDigest(inventory),new Date(Date.now()+3600000).toISOString()]);const restricted=await office.labels(inventory,1);assert.equal(restricted.parts.length,1);assert.equal(restricted.recentTickets.length,0);
 await db.query(`INSERT INTO ${q('audit_logs')}(user_id,action,entity,branch_id) VALUES(1,'office_test','fixture',1),(1,'office_test','fixture',2)`);const audit=await office.audit(owner,1,{action:'office_test'});assert.equal(audit.total,1);assert.equal(audit.logs[0].branch_id,1);await assert.rejects(()=>office.audit(manager,1,{}),error=>(error as {status:number}).status===403);
});
it('loads financial-history customers and installment summaries without trusting unverified legacy paid amounts',async()=>{
 const credit=await pages.credit(manager,1,{});assert.equal(credit.total,1);assert.equal(credit.rows[0].last_name,'Surname only');assert.equal((await pages.credit(manager,1,{customer_id:'2'})).row,null);assert.equal((await pages.credit(owner,null,{})).total,2);
 const installments=await pages.installments(manager,1,{});assert.equal(installments.totals.remaining,BigInt(0));assert.equal(installments.totals.collected,BigInt(0));await assert.rejects(()=>pages.installments(manager,2,{}),error=>(error as {status:number}).status===403);
});
it('authorizes private attachment reads and records credential reveals without persisting the plaintext',async()=>{
 const file=await postgresRepairPrivateRecord(db,schema,manager,1,1,'attachment');assert(file.data instanceof Uint8Array);assert.equal(Buffer.from(file.data).toString(),'abc');await assert.rejects(()=>postgresRepairPrivateRecord(db,schema,owner,2,1,'attachment'),error=>(error as {status:number}).status===404);
 const revealed=await postgresRepairPrivateRecord(db,schema,manager,1,1,'credential');assert('value' in revealed);assert.equal(revealed.value,credential);const audit=(await db.query(`SELECT "after",branch_id FROM ${q('audit_logs')} WHERE action='reveal_sensitive_credential' AND entity_id=1`)).rows;assert.equal(audit.length,1);assert.equal(audit[0].branch_id,'1');assert(!String(audit[0].after).includes(credential));
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'repairs.edit','deny')`);try{await assert.rejects(()=>postgresRepairPrivateRecord(db,schema,manager,1,1,'credential'),error=>(error as {status:number}).status===403);}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=2 AND perm='repairs.edit'`);}
});
it('keeps collected operational cash separate from registered receipts and retains exact lifetime aggregates',async()=>{
 const until=new Date(Date.now()+86400000).toISOString().slice(0,10),from=today.slice(0,7)+'-01',finance=await postgresOperationalFinance(db,schema,manager,1,from,until,from);assert.equal(finance.cashIn,BigInt(400));assert.equal(finance.cashOut,BigInt(20));assert.equal(finance.expenses,BigInt(100));assert.equal(finance.netFlow,BigInt(280));assert.equal(finance.flow.find(row=>row.d===today)?.inflow,'400');
 const activity=await postgresPanelReport(db,schema,manager,1,30);assert.equal(activity.revenue,BigInt(600));assert.equal(activity.repairCount,1);assert.equal(activity.newCustomers,1);
 const aggregate=await postgresOperationalFinance(db,schema,owner,null,from,until,from);assert.equal(aggregate.expenses,BigInt(Number.MAX_SAFE_INTEGER)+BigInt(200));assert.equal((await postgresPanelReport(db,schema,owner,null,30)).expenses,aggregate.expenses);
});
it('prints a scoped statement from settled receipts and refunds with exact opening and closing balances',async()=>{
 const view=await postgresCustomerStatement(db,schema,manager,1,1,'',today);assert.equal(view.statement.totals.credit,BigInt(400));assert.equal(view.statement.totals.debit,BigInt(20));assert.equal(view.statement.closing,BigInt(-380));assert.equal(view.statement.rows.filter(row=>row.key==='payment-2').length,0);assert.equal(view.customer.last_name,'Surname only');
 const opening=await postgresCustomerStatement(db,schema,manager,1,1,new Date(Date.now()+86400000).toISOString().slice(0,10));assert.equal(opening.statement.opening,BigInt(-380));assert.equal(opening.statement.rows.length,0);await assert.rejects(()=>postgresCustomerStatement(db,schema,manager,1,2),error=>(error as {status:number}).status===404);
});
