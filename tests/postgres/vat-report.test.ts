import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresVatReport} from '../../src/lib/db/pg-vat-report';
import {postgresRelation} from '../../src/lib/db/postgres-auth';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native VAT-report database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(table:string)=>postgresRelation(schema,table),owner=randomBytes(24).toString('hex'),manager=randomBytes(24).toString('hex');
const read=(token=manager,branch:number|null=1,query:Record<string,string|undefined>={})=>postgresVatReport(db,schema,token,branch,'2026-11-01','2026-12-01',query);
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'VAT branch','V1'),(2,'VAT branch','V2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'VAT owner','vat.owner@fixture.invalid','unused','owner',1),(2,'VAT manager','vat.manager@fixture.invalid','unused','manager',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Surname only',1),(2,'Foreign VAT customer',2)`);
 await db.query(`INSERT INTO ${q('suppliers')}(id,name) VALUES(1,'VAT supplier')`);
 await db.query(`INSERT INTO ${q('sales')}(id,number,branch_id,subtotal,discount,tax,total,status,created_at) VALUES(1,'VAT-POS-LINK',1,200,0,20,220,'paid','2026-11-10'),(2,'VAT-POS-GUEST',1,100,10,9,99,'paid','2026-11-10'),(3,'VAT-POS-CANCEL',1,50,0,5,55,'cancelled','2026-11-10'),(4,'VAT-POS-FOREIGN',2,300,0,30,330,'paid','2026-11-10'),(5,'VAT-POS-DRAFT-LINK',1,60,0,6,66,'paid','2026-11-10')`);
 const records=[
  [1,1,'repair','issued','2026-11-01',101,1,10,110,null],
  [2,1,'sale','paid','2026-11-30',200,0,20,220,1],
  [3,1,'sale','draft','2026-11-02',999,0,99,1098,null],
  [4,1,'sale','cancelled','2026-11-02',999,0,99,1098,null],
  [5,1,'purchase','issued','2026-11-02',999,0,99,1098,null],
  [6,2,'sale','issued','2026-11-02',Number.MAX_SAFE_INTEGER,0,0,Number.MAX_SAFE_INTEGER,null],
  [7,2,'sale','issued','2026-11-03',Number.MAX_SAFE_INTEGER,0,0,Number.MAX_SAFE_INTEGER,null],
  [8,1,'sale','issued','2026-12-01',999,0,99,1098,null],
  [9,1,'sale','issued','',5,0,0,5,null],
  [10,1,'sale','issued','2026-10-31',999,0,99,1098,null],
  [11,1,'sale','draft','2026-11-02',60,0,6,66,5],
 ];
 for(const [id,branch,type,status,date,subtotal,discount,tax,total,sale]of records)await db.query(`INSERT INTO ${q('invoices')}(id,number,branch_id,customer_id,supplier_id,type,status,date,subtotal,discount,tax,total,sale_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'2026-11-05 12:00:00')`,[id,'VAT-'+id,branch,type==='purchase'?0:branch,type==='purchase'?1:null,type,status,date,subtotal,discount,tax,total,sale]);
 for(const [id,branch,invoice,state]of [[1,1,1,'posted'],[2,1,2,'draft'],[3,2,6,'posted']]as const){
  await db.query(`INSERT INTO ${q('business_returns')}(id,number,invoice_id,branch_id,kind,reason,delivery_reference,requested_by) VALUES($1,$2,$3,$4,'customer','Historical VAT source','Historical source reference',1)`,[id,'VAT-RETURN-'+id,invoice,branch]);
  await db.query(`INSERT INTO ${q('credit_notes')}(id,number,return_id,invoice_id,branch_id,customer_id,amount,net_amount,tax_amount,reason,evidence_reference,requested_by,approved_by,status,created_at) VALUES($1,$2,$1,$3,$4,$4,11,10,1,'Historical VAT source','Historical source reference',1,2,$5,'2026-11-15')`,[id,'VAT-CREDIT-'+id,invoice,branch,state]);
 }
 await applyPostgresMigrations(db,schema);
 for(const [token,id]of [[owner,1],[manager,2]])await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(String(token)),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('uses original issued sales amounts, date boundaries and surname-only parties without counting purchase, draft or cancelled invoices',async()=>{
 const report=await read();assert.deepEqual(report.totals,{c:3,subtotal:'306',discount:'1',tax:'30',total:'335'});assert.deepEqual(report.invoices.map(row=>row.id),[1,9,2]);assert.equal(report.invoices[0].customer_name,'Surname only');assert.equal(report.byBranch.length,1);assert.equal(report.byBranch[0].total,'335');assert.equal(report.all,false);
});
it('counts standalone guest receipts once while a draft invoice does not hide a real POS sale',async()=>{
 assert.deepEqual((await read()).salesTax,{c:2,subtotal:'160',discount:'10',tax:'15',total:'165'});
});
it('retains exact long-lived totals and distinct branch identities even when branch names match',async()=>{
 const report=await read(owner,null);assert.equal(report.all,true);assert.equal(report.totals.subtotal,(BigInt(Number.MAX_SAFE_INTEGER)*BigInt(2)+BigInt(306)).toString());assert.equal(report.totals.total,(BigInt(Number.MAX_SAFE_INTEGER)*BigInt(2)+BigInt(335)).toString());assert.equal(report.byBranch.length,2);assert.deepEqual(report.byBranch.map(row=>row.branch_id).sort(),[1,2]);
});
it('keeps posted credit-note adjustments separate and flags historical notes with no ledger posting date',async()=>{
 const report=await read();assert.deepEqual(report.credits,{c:1,net:'10',tax:'1',total:'11',sourceDated:1});assert.equal(report.totals.total,'335');assert.equal((await read(owner,null)).credits.c,2);
});
it('pages the document list without truncating totals, validates dates and rechecks current branch and report permission',async()=>{
 const first=await read(manager,1,{perPage:'1'}),second=await read(manager,1,{perPage:'1',page:'2'});assert.equal(first.invoices.length,1);assert.equal(first.paging.total,3);assert.equal(second.invoices[0].id,9);assert.deepEqual(first.totals,second.totals);
 await assert.rejects(()=>read(manager,2),error=>(error as {status:number}).status===403);
 await assert.rejects(()=>postgresVatReport(db,schema,owner,null,'2026-02-30','2026-03-31'),error=>(error as {status:number}).status===400);
 await assert.rejects(()=>postgresVatReport(db,schema,owner,null,'2026-12-01','2026-11-01'),error=>(error as {status:number}).status===400);
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'reports.view','deny')`);
 try{await assert.rejects(()=>read(),error=>(error as {status:number}).status===403);}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=2 AND perm='reports.view'`);}
});
