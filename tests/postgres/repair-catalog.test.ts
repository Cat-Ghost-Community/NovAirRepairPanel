import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresRepairCatalog} from '../../src/lib/db/pg-repair-catalog';
import {verifyPostgresRepairCatalogGuards} from '../../src/lib/db/pg-repair-catalog-guards';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native repair-catalog database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(table:string)=>'"'+schema+'"."'+table+'"',owner=randomBytes(24).toString('hex'),tech=randomBytes(24).toString('hex'),catalog=new PostgresRepairCatalog(db,schema),other=new PostgresRepairCatalog(peer,schema);
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Catalog branch','CAT')`);await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','catalog.owner@fixture.invalid','unused','owner',1),(2,'Tech','catalog.tech@fixture.invalid','unused','technician',1)`);
 await applyPostgresMigrations(db,schema,{targetVersion:18});const query=db.query;let injected=false;
 db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('CREATE FUNCTION '+q('repaid_repair_catalog_audit'))){injected=true;throw Error('Injected catalog migration failure');}return query(sql,values);}) as typeof db.query;
 try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected catalog/);}finally{db.query=query;}
 assert.equal(injected,true);assert.equal((await db.query(`SELECT MAX(version) v FROM ${q('_repaid_migrations')}`)).rows[0].v,18);assert.equal((await db.query("SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname='repaid_repair_catalog_guard'",[schema])).rowCount,0);
 await applyPostgresMigrations(db,schema);for(const [token,id]of [[owner,1],[tech,2]])await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(String(token)),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('creates services once with immutable audit and serializes duplicate names',async()=>{
 const body={name:'Catalog service',price:125,cost:20},created=await catalog.mutate(owner,'services','POST',body,'catalog-service-once');assert.deepEqual(await catalog.mutate(owner,'services','POST',body,'catalog-service-once'),created);assert.equal((await db.query(`SELECT count(*) n FROM ${q('audit_logs')} WHERE entity='service' AND entity_id=$1`,[created.id])).rows[0].n,'1');
 const duplicate={name:'Parallel service',price:100},results=await Promise.allSettled([catalog.mutate(owner,'services','POST',duplicate,'catalog-parallel-one'),other.mutate(owner,'services','POST',duplicate,'catalog-parallel-two')]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
 await assert.rejects(()=>catalog.mutate(tech,'services','POST',body,'catalog-denied-role'),error=>(error as {status:number}).status===403);
});
it('records tariff provenance and enforces exact amounts in raw native writes',async()=>{
 const created=await catalog.mutate(owner,'tariffs','POST',{device_type:'mobile',title:'Display labor',labor_price:101},'catalog-tariff-create');await catalog.mutate(owner,'tariffs','PATCH',{labor_price:202},'catalog-tariff-patch',created.id);
 const tariff=(await db.query(`SELECT labor_price,created_by,updated_by FROM ${q('repair_tariffs')} WHERE id=$1`,[created.id])).rows[0];assert.deepEqual(tariff,{labor_price:'202',created_by:'1',updated_by:'1'});
 await assert.rejects(()=>db.query(`INSERT INTO ${q('services')}(name) VALUES('No actor')`),error=>(error as {code:string}).code==='23514');
 await assert.rejects(()=>db.transaction(async()=>{await db.query("SELECT set_config('repaid.catalog_actor','1',true)");await db.query(`INSERT INTO ${q('services')}(name,price) VALUES('Negative',-1)`);}),error=>(error as {code:string}).code==='23514');
 await assert.rejects(()=>db.query(`TRUNCATE ${q('repair_templates')}`),error=>(error as {code:string}).code==='23514');assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});
it('atomically reorders complete intake catalogs and archives questions instead of losing history',async()=>{
 const first=await catalog.mutate(owner,'questions','POST',{label:'First question',type:'text'},'catalog-question-first'),second=await catalog.mutate(owner,'questions','POST',{label:'Second question',type:'boolean'},'catalog-question-second');
 await assert.rejects(()=>catalog.mutate(owner,'questions','PATCH',{order:[first.id]},'catalog-order-stale'),error=>(error as {status:number}).status===409);
 await catalog.mutate(owner,'questions','PATCH',{order:[second.id,first.id]},'catalog-order-save');await catalog.mutate(owner,'questions','DELETE',{id:first.id},'catalog-question-archive');
 const active=await catalog.list(tech,'questions',new URLSearchParams());assert.equal(active.questions?.length,1);const all=await catalog.list(tech,'questions',new URLSearchParams('all=1'));assert.equal(all.questions?.length,2);assert.equal(all.questions?.[0].id,second.id);
});
it('detects altered catalog guard definitions',async()=>{
 await db.query(`ALTER TABLE ${q('services')} DISABLE TRIGGER repaid_repair_catalog_guard`);await assert.rejects(()=>verifyPostgresRepairCatalogGuards(db,schema),/trigger/);await db.query(`ALTER TABLE ${q('services')} ENABLE TRIGGER repaid_repair_catalog_guard`);assert.equal((await verifyPostgresRepairCatalogGuards(db,schema)).verified,true);
});
