import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresRelation} from '../../src/lib/db/postgres-auth';
import {createPostgresPart,changePostgresPartStock} from '../../src/lib/db/pg-inventory-commands';
import {reconcilePostgresSubledgers} from '../../src/lib/db/pg-accounting-reports';
import {postgresIranReport} from '../../src/lib/db/pg-iran-reports';
import {createPostgresInvoice} from '../../src/lib/db/pg-customer-finance';
import {createPostgresSale} from '../../src/lib/db/pg-sales';
import {postgresInitializeChart,postgresCreatePeriod} from '../../src/lib/db/postgres-accounting';
import {reviewPostgresFinancialEvent} from '../../src/lib/db/postgres-financial-events';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native reconciliation database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(table:string)=>postgresRelation(schema,table),owner=randomBytes(24).toString('hex'),manager=randomBytes(24).toString('hex'),reviewer=randomBytes(24).toString('hex');
const read=(token=manager,branch:number|null=1,after=0)=>reconcilePostgresSubledgers(db,schema,token,branch,after);
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Reconciliation one','RC1'),(2,'Reconciliation two','RC2'),(3,'Paged warehouse branch','RC3')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','control.owner@fixture.invalid','unused','owner',1),(2,'Manager','control.manager@fixture.invalid','unused','manager',1),(3,'Transferred employee','control.employee@fixture.invalid','unused','technician',2),(4,'Independent owner','control.reviewer@fixture.invalid','unused','owner',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) SELECT id,'Historical control customer '||id,1 FROM generate_series(1,101) id`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(201,'Foreign exact control',2)`);
 await db.query(`INSERT INTO ${q('invoices')}(id,number,customer_id,branch_id,status,total) SELECT id,'CONTROL-'||id,id,1,'issued',1 FROM generate_series(1,101) id`);
 await db.query(`INSERT INTO ${q('invoices')}(id,number,customer_id,branch_id,status,total) VALUES(500,'CONTROL-HUGE-1',201,2,'issued',9007199254740991),(501,'CONTROL-HUGE-2',201,2,'issued',9007199254740991)`);
 await db.query(`INSERT INTO ${q('suppliers')}(id,name) VALUES(1,'Historical supplier')`);
 await db.query(`INSERT INTO ${q('invoices')}(id,number,customer_id,supplier_id,branch_id,type,status,total) VALUES(502,'CONTROL-PURCHASE',0,1,1,'purchase','issued',20)`);
 await db.query(`INSERT INTO ${q('payroll_runs')}(id,user_id,period_from,period_to,base_salary,earned_commission,deductions,net_payable,status,branch_id) VALUES(1,3,'2026-11-01','2026-11-01',0,15,0,15,'pending',1)`);
 await db.query(`INSERT INTO ${q('inventory_locations')}(id,name,branch_id,is_default) VALUES(1,'Control warehouse',1,1),(2,'Foreign warehouse',2,1),(3,'Paged warehouse',3,1)`);
 await db.query(`INSERT INTO ${q('parts')}(id,name,price,purchase_price,avg_cost) SELECT id,'Historical paged part '||id,2,1,1 FROM generate_series(1,201) id`);
 await db.query(`INSERT INTO ${q('accounting_cutover')}(id,watermarks_json) VALUES(1,'{}')`);
 await applyPostgresMigrations(db,schema);
 for(const [token,id]of [[owner,1],[manager,2],[reviewer,4]])await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(String(token)),id,new Date(Date.now()+3600000).toISOString()]);
 await createPostgresPart(db,schema,owner,1,{name:'Actual native control stock',sku:'CONTROL-STOCK',purchase_price:10,price:20,opening_qty:1.5,quantity_precision:1},'control-stock-once');
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('reports actual customer and supplier differences, source coverage and deterministic next pages without creating journals',async()=>{
 const result=await read();assert.equal(result.customers.length,100);assert.equal(result.nextCustomer,100);assert.deepEqual(result.customers[0],{id:1,operational:1,ledger:0,difference:1});assert.deepEqual(result.suppliers,[{id:1,operational:20,ledger:0,difference:20}]);
 assert.equal(result.requiresReview,true);assert.equal(result.coverage.missing.find(row=>row.source==='invoice')?.count,102);assert.equal(result.coverage.missing.find(row=>row.source==='invoice')?.ids.length,20);assert.equal(result.coverage.bankScope,'not_assessed_in_branch_scope');
 const next=await read(manager,1,100);assert.deepEqual(next.customers.map(row=>row.id),[101]);assert.equal(next.nextCustomer,null);assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('accounting_journals')}`)).rows[0].n,'0');
});
it('compares actual fractional native stock and exposes unrecognized value without claiming ledger agreement',async()=>{
 const result=await read();assert.deepEqual(result.inventory,{operational:15,ledger:0,difference:15});assert.equal(result.coverage.missing.find(row=>row.source==='stock')?.count,0);assert.equal(result.requiresReview,true);
});
it('uses frozen commission branch ownership even after an employee moves to a different branch',async()=>{
 const result=await read();assert.deepEqual(result.employees,[{id:3,payable:15,recoverable:0,ledger_payable:0,ledger_recoverable:0,payable_difference:15,recoverable_difference:0}]);assert.equal(result.coverage.missing.find(row=>row.source==='commission')?.count,1);
 const foreign=await read(owner,2);assert.deepEqual(foreign.employees,[]);assert.equal(foreign.inventory.operational,0);
});
it('preserves exact aggregate controls beyond safe integer rials and enforces current branch and permission',async()=>{
 const company=await read(owner,null,100);assert.equal(company.customers.find(row=>row.id===201)?.operational,(BigInt(Number.MAX_SAFE_INTEGER)*BigInt(2)).toString());assert.equal(company.coverage.bankScope,'central');
 await assert.rejects(()=>read(manager,2),error=>(error as {status:number}).status===403);await assert.rejects(()=>read(owner,null,-1),error=>(error as {status:number}).status===400);
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'finance.view','deny')`);try{await assert.rejects(()=>read(),error=>(error as {status:number}).status===403);}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=2 AND perm='finance.view'`);}
});
it('fails explicitly when the source cutover is missing instead of returning a reassuring empty report',async()=>{
 const empty='repaid_integration_'+randomBytes(12).toString('hex'),table=(name:string)=>postgresRelation(empty,name),token=randomBytes(24).toString('hex');
 try{await applyPostgresMigrations(db,empty);await db.query(`INSERT INTO ${table('branches')}(id,name,code) VALUES(1,'No cutover','NC')`);await db.query(`INSERT INTO ${table('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','no.cutover@fixture.invalid','unused','owner',1)`);await db.query(`INSERT INTO ${table('sessions')}(token,user_id,expires_at) VALUES($1,1,$2)`,[postgresSessionDigest(token),new Date(Date.now()+3600000).toISOString()]);await assert.rejects(()=>reconcilePostgresSubledgers(db,empty,token,1),error=>(error as {status:number}).status===409);}finally{await db.query('DROP SCHEMA "'+empty+'" CASCADE');}
});
it('pages native inventory valuation without losing full totals and keeps party balances exact with bounded disclosure',async()=>{
 for(let id=1;id<=201;id++)await changePostgresPartStock(db,schema,owner,3,id,{qty:1,type:'adjustment',unit_cost:1,note:'Actual native paginated report source'},'report-page-stock-'+id);
 const first=await postgresIranReport(db,schema,owner,3,'stock_value');assert.ok(first.type==='stock_value');assert.equal(first.rows.length,200);assert.deepEqual(first.totals,{cost:201,retail:402});assert.equal(first.next,200);
 const second=await postgresIranReport(db,schema,owner,3,'stock_value',30,200);assert.ok(second.type==='stock_value');assert.equal(second.rows.length,1);assert.deepEqual(second.totals,first.totals);assert.equal(second.next,null);assert.equal(second.rows[0].qty,'1');
 const parties=await postgresIranReport(db,schema,owner,2,'ar_ap');assert.ok(parties.type==='ar_ap');assert.equal(parties.debtors[0].balance,(BigInt(Number.MAX_SAFE_INTEGER)*BigInt(2)).toString());
 const scoped=await postgresIranReport(db,schema,manager,1,'ar_ap');assert.ok(scoped.type==='ar_ap');assert.equal(scoped.debtors.length,100);assert.equal(scoped.truncated,true);assert.equal(scoped.supplier_debts[0].debt,20);
 await assert.rejects(()=>postgresIranReport(db,schema,manager,2,'pl'),error=>(error as {status:number}).status===403);await assert.rejects(()=>postgresIranReport(db,schema,owner,null,'unsupported'),error=>(error as {status:number}).status===400);await assert.rejects(()=>postgresIranReport(db,schema,owner,null,'pl',731),error=>(error as {status:number}).status===400);
});
it('keeps actual POS cash and unrecognized invoices out of profit until independent source posting, then reports the real journal',async()=>{
 const invoice=await createPostgresInvoice(db,schema,owner,1,{type:'sale',customer_id:1,confirm:true,items:[{kind:'labor',name:'Native documented service',qty:3,unit_price:101}]},'report-real-invoice');
 await createPostgresSale(db,schema,owner,1,{customer_id:null,method:'cash',expected_branch_id:1,expected_total:77,items:[{kind:'labor',name:'Native cash service',qty:1,unit_price:77}]},'report-real-pos');
 const before=await postgresIranReport(db,schema,manager,1,'pl');assert.ok(before.type==='pl');assert.equal(before.net,0);assert.equal(before.services.revenue,303);assert.equal(before.sales.revenue,77);assert.ok(before.ledger.pendingEvents>=2);
 await postgresInitializeChart(db,schema,owner);const day=new Date().toISOString().slice(0,10);await postgresCreatePeriod(db,schema,owner,{name:'Actual report posting period',start_date:day.slice(0,4)+'-01-01',end_date:day.slice(0,4)+'-12-31'});
 const event=(await db.query(`SELECT id FROM ${q('accounting_events')} WHERE source_type='invoice' AND source_id=$1 AND event_type='confirm'`,[String(invoice.id)])).rows[0];
 await reviewPostgresFinancialEvent(db,schema,reviewer,Number(event.id),{posting_date:day,reason:'Independent actual source report recognition',lines:[{account_code:'1100',debit:303,customer_id:1},{account_code:'4010',credit:303}]});
 const after=await postgresIranReport(db,schema,manager,1,'pl');assert.ok(after.type==='pl');assert.equal(after.net,303);assert.equal(after.ledger.revenue,303);assert.equal(after.ledger_categories[0].profit,303);assert.equal(after.sales.revenue,77);
 const journal=await postgresIranReport(db,schema,manager,1,'journal');assert.ok(journal.type==='journal');assert.equal(journal.rows.length,2);assert.equal(journal.rows.reduce((sum,row)=>sum+BigInt(row.debit),BigInt(0)),BigInt(303));
 const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
 await postgresCreateExpense(db,schema,owner,1,'report-future-expense',{date:tomorrow,amount:109,category:'Future fixture'});
 const bounded=await postgresIranReport(db,schema,manager,1,'pl');
 assert.ok(bounded.type==='pl');
 assert.equal(bounded.operational_expenses.rows.some(row=>row.category==='Future fixture'),false);
});
import {postgresCreateExpense} from '../../src/lib/db/pg-expenses';
