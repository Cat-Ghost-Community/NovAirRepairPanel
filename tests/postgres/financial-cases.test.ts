import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresFinancialCases} from '../../src/lib/db/pg-financial-cases';
import {postgresRelation} from '../../src/lib/db/postgres-auth';
const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable financial-case database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>postgresRelation(schema,name),tokens=[randomBytes(24).toString('hex'),randomBytes(24).toString('hex')];
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Case source','FC1'),(2,'Foreign cases','FC2'),(3,'Paged cases','FC3')`);await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Case owner','owner@cases.invalid','unused','owner',1),(2,'Scoped accountant','accountant@cases.invalid','unused','accountant',1)`);await db.query(`INSERT INTO ${q('customers')}(id,code,last_name,branch_id) VALUES(1,'CASES','Private name must not enter case evidence',1)`);await db.query(`INSERT INTO ${q('suppliers')}(id,name) VALUES(1,'Private supplier must not enter evidence')`);
 await db.query(`INSERT INTO ${q('purchase_orders')}(id,number,supplier_id,branch_id,status,items_total,total,created_by) VALUES(1,'CASE-PO',1,1,'received',100,100,1)`);
 for(const [id,branch,type,total,paid]of [[1,1,'sale',1000,999],[2,1,'sale',100,150],[3,1,'purchase',80,0],[4,2,'sale',100,20],[5,1,'sale',9007199254740991,0]])await db.query(`INSERT INTO ${q('invoices')}(id,number,type,customer_id,supplier_id,purchase_order_id,branch_id,status,total,paid,stock_posted) VALUES($1,$2,$3,$4,$5,$6,$7,'issued',$8,$9,1)`,[id,'CASE-'+id,type,1,type==='purchase'?1:null,type==='purchase'?1:null,branch,total,paid]);
 await db.query(`INSERT INTO ${q('payments')}(id,invoice_id,customer_id,branch_id,number,method,direction,amount) VALUES(1,1,1,1,'CASH-250','cash','in',250),(2,1,1,1,'CHECK-PENDING','check','in',300),(3,1,1,1,'CHECK-COLLECTED','check','in',400),(4,2,1,1,'OVERPAYMENT','cash','in',150),(5,5,1,1,'EXACT-A','cash','in',9007199254740991),(6,5,1,1,'EXACT-B','cash','in',9007199254740991)`);
 await db.query(`INSERT INTO ${q('checks')}(id,kind,amount,due_date,payment_id,customer_id,invoice_id,branch_id,status) VALUES(1,'received',300,'2026-01-01',2,1,1,1,'in_hand'),(2,'received',400,'2026-01-01',3,1,1,1,'passed'),(3,'received',300,'2026-01-01',NULL,1,1,1,'in_hand')`);await db.query(`INSERT INTO ${q('refunds')}(payment_id,invoice_id,customer_id,branch_id,user_id,amount,reason) VALUES(1,1,1,1,1,50,'Actual retained refund')`);
 await db.query(`INSERT INTO ${q('invoices')}(id,number,type,customer_id,branch_id,status,total,paid) SELECT 100+n,'TRUNCATED-'||n,'sale',1,3,'issued',100,1 FROM generate_series(1,101) n`);
 await applyPostgresMigrations(db,schema);for(const [index,token]of tokens.entries())await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),index+1,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('reports original cache, actual cash and collected cheques, ambiguous identity, purchase mismatch and exact large balances without source writes',async()=>{
 const before=(await db.query(`SELECT id,paid,status FROM ${q('invoices')} ORDER BY id`)).rows,result=await postgresFinancialCases(db,schema,tokens[1],1),again=await postgresFinancialCases(db,schema,tokens[1],1);assert.deepEqual(result,again);assert.equal(result.truncated,false);
 const cache=result.cases.find(row=>row.entity_id===1&&row.kind==='invoice_paid_cache');assert.deepEqual(cache?.expected,{paid:600});const over=result.cases.find(row=>row.entity_id===2&&row.kind==='invoice_overpayment');assert.deepEqual(over?.expected,{excess:50});assert.equal(result.cases.filter(row=>row.entity_id===2).length,1);
 assert.equal(result.cases.find(row=>row.kind==='ambiguous_cheque')?.entity_id,3);assert.deepEqual(result.cases.find(row=>row.kind==='full_purchase_total')?.expected,{source_total:100});assert.deepEqual(result.cases.find(row=>row.entity_id===5&&row.kind==='invoice_paid_cache')?.expected,{paid:'18014398509481982'});assert(result.cases.every(row=>row.branch_id===1&&/^[a-f0-9]{64}$/.test(row.fingerprint)));assert(!JSON.stringify(result).includes('Private'));assert.deepEqual((await db.query(`SELECT id,paid,status FROM ${q('invoices')} ORDER BY id`)).rows,before);
});
it('enforces current branch permissions and reports an explicit bounded case list instead of dropping evidence silently',async()=>{
 await assert.rejects(()=>postgresFinancialCases(db,schema,tokens[1],2),error=>(error as {status?:number}).status===403);const result=await postgresFinancialCases(db,schema,tokens[0],3);assert.equal(result.cases.length,100);assert.equal(result.truncated,true);assert.equal(result.scanned,100);await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'finance.view','deny')`);await assert.rejects(()=>postgresFinancialCases(db,schema,tokens[1],1),error=>(error as {status?:number}).status===403);
});
