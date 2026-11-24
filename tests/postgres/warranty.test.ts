import {postgresWarrantyPage} from '../../src/lib/db/pg-warranty-page';
import {after,before,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresWarranties} from '../../src/lib/db/pg-warranty';
import {verifyPostgresWarrantyGuards} from '../../src/lib/db/pg-warranty-guards';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native warranty database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),other=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true});
const schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const owner=randomBytes(24).toString('hex'),manager=randomBytes(24).toString('hex'),reception=randomBytes(24).toString('hex'),foreign=randomBytes(24).toString('hex');
const service=new PostgresWarranties(db,schema),peer=new PostgresWarranties(other,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
const create=(key:string)=>service.create(owner,1,{customer_id:1,days:90,terms:'شرایط اصلی'},key);
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Warranty one','W1'),(2,'Warranty two','W2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','owner@warranty.invalid','unused','owner',1),(2,'Manager','manager@warranty.invalid','unused','manager',1),(3,'Reception','reception@warranty.invalid','unused','reception',1),(4,'Foreign','foreign@warranty.invalid','unused','manager',2)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Warranty customer',1),(2,'Foreign customer',2)`);
 await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1),(2,2,'mobile',2)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name) VALUES(1,'Warranty source intake')`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id) VALUES(1,'WARRANTY-SOURCE-1',1,1,1,1),(2,'WARRANTY-SOURCE-2',2,2,2,1)`);
 await db.query(`INSERT INTO ${q('warranties')}(id,customer_id,branch_id,start_date,end_date,days,terms) VALUES(500,1,1,'2026-01-01','2026-04-01',90,'Original historical evidence')`);
 await applyPostgresMigrations(db,schema,{targetVersion:12});
 const original=(await db.query(`SELECT * FROM ${q('warranties')} WHERE id=500`)).rows[0];
 const originalQuery=db.query;
 db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('CREATE TRIGGER repaid_warranty_guard'))throw Error('Injected warranty DDL failure');return originalQuery(sql,values);}) as typeof db.query;
 try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected warranty/);}finally{db.query=originalQuery;}
 assert.equal((await db.query(`SELECT MAX(version) v FROM ${q('_repaid_migrations')}`)).rows[0].v,12);
 assert.equal((await db.query('SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname=$2',[schema,'repaid_warranty_guard'])).rowCount,0);
 await applyPostgresMigrations(db,schema);assert.deepEqual((await db.query(`SELECT * FROM ${q('warranties')} WHERE id=500`)).rows[0],original);
 for(const [token,id]of [[owner,1],[manager,2],[reception,3],[foreign,4]]as const)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await other.close();await db.close();}});

it('creates scoped warranty once with exact Persian evidence and transactional audit',async()=>{
 const body={customer_id:1,days:90,terms:'شرایط اصلی'},saved=await service.create(owner,1,body,'warranty-create-once');
 assert.deepEqual(await peer.create(owner,1,body,'warranty-create-once'),saved);
 const listing=await service.list(manager,1,{status:'active',q:'Warranty'}),row=listing.warranties.find(w=>w.id===saved.id);
 assert.equal(row?.terms,'شرایط اصلی');assert.equal(row?.version,0);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('audit_logs')} WHERE entity='warranty' AND entity_id=$1`,[saved.id])).rows[0].n,'1');
 await assert.rejects(()=>service.create(owner,1,{...body,days:30},'warranty-create-once'),status(409));
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('accounting_journals')}`)).rows[0].n,'0');
});
it('isolates branches, validates source ownership and applies personal denies',async()=>{
 const saved=await create('warranty-branch');assert(!(await service.list(foreign,2)).warranties.some(w=>w.id===saved.id));
 await assert.rejects(()=>service.change(foreign,2,{id:saved.id,version:0,terms:'Foreign'},'warranty-foreign'),status(404));
 await assert.rejects(()=>service.create(manager,1,{customer_id:2},'warranty-foreign-customer'),status(404));
 await assert.rejects(()=>service.change(reception,1,{id:saved.id,version:0},'warranty-reception-manage'),status(403));
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'warranty.manage','deny')`);
 try{await assert.rejects(()=>service.change(manager,1,{id:saved.id,version:0},'warranty-personal-deny'),status(403));}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=2 AND perm='warranty.manage'`);}
});
it('rejects invalid periods and permits exactly one concurrent edit of a version',async()=>{
 await assert.rejects(()=>service.create(owner,1,{customer_id:1,start_date:'2026-02-30'},'warranty-invalid-date'),status(400));
 const saved=await create('warranty-version-source'),results=await Promise.allSettled([
  service.change(owner,1,{id:saved.id,version:0,terms:'First editor'},'warranty-edit-first'),
  peer.change(manager,1,{id:saved.id,version:0,terms:'Second editor'},'warranty-edit-second'),
 ]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const rejected=results.find(r=>r.status==='rejected');assert(rejected?.status==='rejected'&&status(409)(rejected.reason));
 assert.equal((await db.query(`SELECT version FROM ${q('warranties')} WHERE id=$1`,[saved.id])).rows[0].version,'1');
});
it('requires resolved claims and an archive reason; restores without losing source evidence',async()=>{
 const saved=await create('warranty-archive-source'),claim=await service.createClaim(manager,1,{warranty_id:saved.id,reason:'Original claim reason'},'warranty-claim-source');
 await assert.rejects(()=>service.change(owner,1,{id:saved.id,version:0,reason:'Archive request'},'warranty-open-archive',true),status(409));
 await assert.rejects(()=>service.changeClaim(manager,1,{claim_id:claim.id,version:0,status:'resolved'},'warranty-no-resolution'),status(400));
 await service.changeClaim(manager,1,{claim_id:claim.id,version:0,status:'resolved',resolution:'Repaired and verified'},'warranty-resolve-claim');
 await assert.rejects(()=>service.change(owner,1,{id:saved.id,version:0,reason:'x'},'warranty-no-archive-reason',true),status(400));
 await service.change(owner,1,{id:saved.id,version:0,reason:'Duplicate coverage archived'},'warranty-valid-archive',true);
 await assert.rejects(()=>service.createClaim(manager,1,{warranty_id:saved.id,reason:'Another claim'},'warranty-archived-claim'),status(409));
 assert((await service.list(manager,1,{archived:true})).warranties.some(w=>w.id===saved.id));
 await service.change(owner,1,{id:saved.id,version:1,action:'restore'},'warranty-restore');
 const row=(await db.query(`SELECT * FROM ${q('warranties')} WHERE id=$1`,[saved.id])).rows[0];assert.equal(row.terms,'شرایط اصلی');assert.equal(row.deleted_at,null);assert.equal(row.version,'2');
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('audit_logs')} WHERE entity='warranty' AND entity_id=$1`,[saved.id])).rows[0].n,'3');
});
it('serializes claim creation with archival, never leaving an open claim under archived coverage',async()=>{
 const saved=await create('warranty-race-source');
 const results=await Promise.allSettled([
  service.change(owner,1,{id:saved.id,version:0,reason:'Race archive request'},'warranty-race-archive',true),
  peer.createClaim(manager,1,{warranty_id:saved.id,reason:'Concurrent coverage claim'},'warranty-race-claim'),
 ]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('warranties')} w JOIN ${q('warranty_claims')} c ON c.warranty_id=w.id WHERE w.id=$1 AND w.deleted_at IS NOT NULL AND c.deleted_at IS NULL AND c.status IN ('open','investigating')`,[saved.id])).rows[0].n,'0');
});
it('archives and restores claims with immutable ownership and no financial side effects',async()=>{
 const saved=await create('warranty-claim-archive-parent'),claim=await service.createClaim(owner,1,{warranty_id:saved.id,reason:'Claim archive test',cost:1200},'warranty-claim-archive-source');
 await service.changeClaim(manager,1,{claim_id:claim.id,version:0,reason:'Duplicate claim evidence'},'warranty-claim-archive',true);
 await service.changeClaim(manager,1,{claim_id:claim.id,version:1,action:'restore'},'warranty-claim-restore');
 await assert.rejects(()=>service.changeClaim(manager,1,{claim_id:claim.id,version:2,warranty_id:500},'warranty-claim-relink'),status(400));
 const row=(await db.query(`SELECT * FROM ${q('warranty_claims')} WHERE id=$1`,[claim.id])).rows[0];assert.equal(row.warranty_id,String(saved.id));assert.equal(row.cost,'1200');assert.equal(row.reason,'Claim archive test');assert.equal(row.version,'2');
});
it('rejects direct deletion, source rewriting, missing actors and guard tampering',async()=>{
 const saved=await create('warranty-direct-source');
 for(const sql of [`DELETE FROM ${q('warranties')} WHERE id=${saved.id}`,`TRUNCATE ${q('warranty_claims')}`,`UPDATE ${q('warranties')} SET terms='Bypass',version=version+1 WHERE id=${saved.id}`])await assert.rejects(()=>db.query(sql));
 await assert.rejects(()=>db.transaction(async()=>{await db.query("SELECT set_config('repaid.warranty_actor','1',true)");await db.query(`UPDATE ${q('warranties')} SET customer_id=2,version=version+1 WHERE id=$1`,[saved.id]);}));
 await assert.rejects(()=>db.transaction(async()=>{await db.query(`ALTER TABLE ${q('warranties')} DISABLE TRIGGER repaid_warranty_guard`);await verifyPostgresWarrantyGuards(db,schema);}),/trigger missing or altered/);
 assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});

it('loads the existing warranty page model with scoped claims, counts and clamped pages',async()=>{
 const saved=await create('warranty-page-source');await service.createClaim(owner,1,{warranty_id:saved.id,reason:'Page model claim'},'warranty-page-claim');
 const page=await postgresWarrantyPage(db,schema,manager,1,{page:'999',perPage:'2'});
 assert.equal(page.page,page.totalPages);assert(page.warranties.length>0&&page.warranties.length<=2);assert(page.claims.some(c=>c.reason==='Page model claim'));assert(page.openClaims>0);assert.equal(page.canManage,true);
 const otherPage=await postgresWarrantyPage(db,schema,foreign,2,{});assert.equal(otherPage.claims.length,0);assert.equal(otherPage.total,0);assert.deepEqual(otherPage.customers.map(c=>c.id),[2]);
});
it('derives an owner’s company-wide warranty branch from its actual source and rejects mismatched sources',async()=>{
 const saved=await service.create(owner,null,{customer_id:2,ticket_id:2},'warranty-owner-source-branch');
 assert((await service.list(foreign,2)).warranties.some(w=>w.id===saved.id));
 assert(!(await service.list(manager,1)).warranties.some(w=>w.id===saved.id));
 await assert.rejects(()=>service.create(owner,null,{customer_id:1,ticket_id:2},'warranty-source-customer-mismatch'),status(404));
 await assert.rejects(()=>service.create(manager,1,{customer_id:2,ticket_id:2},'warranty-source-branch-denied'),status(404));
});
