import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresDashboard} from '../../src/lib/db/pg-dashboard';
import {postgresRelation} from '../../src/lib/db/postgres-auth';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native dashboard database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(table:string)=>postgresRelation(schema,table),tokens=Array.from({length:6},()=>randomBytes(24).toString('hex')),now=Date.parse('2026-11-21T21:30:00Z');
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Dashboard one','DB1'),(2,'Dashboard two','DB2')`);
 for(const [id,role,branch]of [[1,'owner',1],[2,'manager',1],[3,'technician',1],[4,'technician',1],[5,'inventory',1]])await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES($1,$2,$3,'unused',$4,$5)`,[id,'Dashboard '+id,'dashboard'+id+'@fixture.invalid',role,branch]);
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('flag:repairs.only_assigned','1')`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id,created_at) VALUES(1,'Surname only',1,'2026-11-21T20:30:00Z'),(2,'Foreign customer',2,'2026-11-21T20:30:00Z')`);
 await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1),(2,2,'mobile',2)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,is_open,category) VALUES(1,'New',1,'open'),(2,'Delivered',0,'closed'),(3,'Ready for Pickup',1,'done'),(4,'Diagnosing',1,'active')`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,customer_id,device_id,branch_id,status_id,technician_id,technician2_id,created_at,completed_at,ready_at,estimated_completion) VALUES(1,'DASH-1',1,1,1,1,3,NULL,'2026-11-21T20:30:00Z',NULL,NULL,NULL),(2,'DASH-2',1,1,1,4,4,NULL,'2026-11-20T20:30:00Z',NULL,NULL,'2026-11-20T10:00:00Z'),(3,'DASH-3',1,1,1,2,3,NULL,'2026-11-10T10:00:00Z','2026-11-20T10:00:00Z',NULL,NULL),(4,'DASH-4',1,1,1,3,4,NULL,'2026-11-10T10:00:00Z',NULL,'2026-11-17T10:00:00Z',NULL),(5,'DASH-FOREIGN',2,2,2,1,4,NULL,'2026-11-21T20:30:00Z',NULL,NULL,NULL),(6,'DASH-HELPER',1,1,1,1,4,3,'2026-11-21T20:30:00Z',NULL,NULL,'2026-11-20T10:00:00Z')`);
 await db.query(`INSERT INTO ${q('sales')}(id,number,branch_id,customer_id,total,status,created_at) VALUES(1,'DASH-POS-FORMAL',1,1,220,'paid','2026-11-21T20:30:00Z'),(2,'DASH-POS-GUEST',1,NULL,99,'paid','2026-11-21T20:30:00Z'),(3,'DASH-POS-FOREIGN',2,2,999,'paid','2026-11-21T20:30:00Z')`);
 await db.query(`INSERT INTO ${q('invoices')}(id,number,customer_id,branch_id,total,status,sale_id,created_at) VALUES(1,'DASH-INVOICE',1,1,50,'issued',NULL,'2026-11-21T20:30:00Z'),(2,'DASH-POS-INVOICE',1,1,220,'paid',1,'2026-11-21T20:30:00Z')`);
 await db.query(`INSERT INTO ${q('payments')}(id,number,customer_id,branch_id,amount,method,direction,created_at) VALUES(1,'DASH-CASH-IN',1,1,100,'cash','in','2026-11-21T20:30:00Z'),(2,'DASH-CASH-BEFORE',1,1,99,'cash','in','2026-11-21T20:29:59Z'),(3,'DASH-CHECK-SETTLED',1,1,300,'check','in','2026-11-01T10:00:00Z'),(4,'DASH-CHECK-PENDING',1,1,200,'check','in','2026-11-21T20:30:00Z'),(5,'DASH-FOREIGN-CASH',2,2,900,'cash','in','2026-11-21T20:30:00Z')`);
 await db.query(`INSERT INTO ${q('refunds')}(id,payment_id,customer_id,branch_id,user_id,amount,reason,created_at) VALUES(1,1,1,1,1,20,'Historical documented refund','2026-11-21T21:00:00Z')`);
 await db.query(`INSERT INTO ${q('checks')}(id,kind,amount,due_date,payment_id,customer_id,branch_id,status,settled_at) VALUES(1,'received',300,'2026-11-22',3,1,1,'passed','2026-11-21T21:00:00Z'),(2,'received',200,'2026-11-23',4,1,1,'in_hand',NULL)`);
 await db.query(`INSERT INTO ${q('expenses')}(id,category,amount,date,branch_id,user_id) VALUES(1,'Tools',10,'2026-11-22',1,1),(2,'Exact source',9007199254740991,'2026-11-22',2,1),(3,'Exact source',9007199254740991,'2026-11-22',2,1)`);
 await db.query(`INSERT INTO ${q('parts')}(id,name,price,avg_cost,min_stock) VALUES(1,'Zero-stock catalog part',25,10,2)`);
 await applyPostgresMigrations(db,schema);for(let id=1;id<=5;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('uses Tehran day boundaries, settled-cheque dates and exact billed documents without counting formal POS twice',async()=>{
 const view=await postgresDashboard(db,schema,tokens[2],1,now);assert.equal(view.paymentsToday,BigInt(400));assert.equal(view.salesToday,BigInt(319));assert.equal(view.revenueMonth,BigInt(369));assert.equal(view.expensesMonth,BigInt(10));assert.equal(view.receivables,BigInt(270));assert.equal(view.unpaidInvoices,2);assert.equal(view.recentPayments.some(row=>row.id===4),false);assert.equal(view.upcomingDue[0].title,'چک دریافتی — Surname only');
});
it('scopes repair counts, turnaround, inventory and chart days to the authorized branch',async()=>{
 const view=await postgresDashboard(db,schema,tokens[2],1,now);assert.equal(view.totalRepairs,5);assert.equal(view.activeCount,4);assert.equal(view.repairsToday,2);assert.equal(view.deliveredTotal,1);assert.equal(view.avgRepairDays,10);assert.equal(view.unclaimed,1);assert.equal(view.delayed,1);assert.equal(view.totalCustomers,1);assert.equal(view.totalDevices,1);assert.equal(view.outOfStock[0].id,1);assert.equal(view.revSeries.find(row=>row.d==='2026-11-22')?.v,'400');
});
it('applies assigned-only technician visibility to every repair aggregate, including helper assignments',async()=>{
 const view=await postgresDashboard(db,schema,tokens[3],1,now);assert.equal(view.totalRepairs,3);assert.equal(view.activeCount,2);assert.equal(view.assignedToMe,2);assert.equal(view.unclaimed,0);assert.equal(view.statusDist.find(row=>row.name==='New')?.c,2);assert.equal(view.canFinancial,false);assert.equal(view.recentPayments.length,0);assert.equal(view.revSeries.length,0);
});
it('keeps long-lived company expense aggregates exact and rejects foreign branch or revoked dashboard access',async()=>{
 const company=await postgresDashboard(db,schema,tokens[1],null,now);assert.equal(company.expensesMonth,BigInt(Number.MAX_SAFE_INTEGER)*BigInt(2)+BigInt(10));assert.equal(company.totalRepairs,6);await assert.rejects(()=>postgresDashboard(db,schema,tokens[2],2,now),error=>(error as {status:number}).status===403);
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'dashboard.view','deny')`);try{await assert.rejects(()=>postgresDashboard(db,schema,tokens[2],1,now),error=>(error as {status:number}).status===403);}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=2 AND perm='dashboard.view'`);}
});
it('does not read or return financial, customer, device or repair details to inventory-only employees',async()=>{
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(5,'repairs.view','deny'),(5,'customers.view','deny'),(5,'devices.view','deny'),(5,'invoices.view','deny'),(5,'finance.view','deny')`);
 const view=await postgresDashboard(db,schema,tokens[5],1,now);assert.equal(view.totalRepairs,0);assert.equal(view.totalCustomers,0);assert.equal(view.totalDevices,0);assert.equal(view.recentPayments.length,0);assert.equal(view.revSeries.length,0);assert.equal(view.canFinancial,false);assert.equal(view.outOfStock[0].id,1);
});
