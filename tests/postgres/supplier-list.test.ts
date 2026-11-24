import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresSupplierList} from '../../src/lib/db/pg-supplier-list';
import {PostgresSupplierPages} from '../../src/lib/db/pg-supplier-pages';
import {verifyPostgresSupplierListGuards} from '../../src/lib/db/pg-supplier-list-guards';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native supplier-planning database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:4},()=>randomBytes(24).toString('hex')),owner=tokens[1],manager=tokens[2],inventory=tokens[3],repo=new PostgresSupplierList(db,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Supply one','S1'),(2,'Supply two','S2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','supplier.owner@fixture.invalid','unused','owner',NULL),(2,'Manager','supplier.manager@fixture.invalid','unused','manager',1),(3,'Inventory','supplier.inventory@fixture.invalid','unused','inventory',2)`);
 await db.query(`INSERT INTO ${q('suppliers')}(id,name) VALUES(1,'Supplier one'),(2,'Supplier two')`);
 await db.query(`INSERT INTO ${q('parts')}(id,name,quantity_precision) VALUES(1,'Fractional cable',2),(2,'Whole unit',0)`);
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('vat_enabled','0')`);
 await applyPostgresMigrations(db,schema,{targetVersion:19});const query=db.query;
 db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('CREATE TRIGGER repaid_supplier_list_audit'))throw Error('Injected planning migration failure');return query(sql,values);}) as typeof db.query;
 try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected planning/);}finally{db.query=query;}
 assert.equal((await db.query(`SELECT max(version) v FROM ${q('_repaid_migrations')}`)).rows[0].v,19);
 assert.equal((await db.query(`SELECT count(*) n FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname='supplier_purchase_items' AND t.tgname='repaid_unported_write'`,[schema])).rows[0].n,'1');
 await applyPostgresMigrations(db,schema);for(let id=1;id<=3;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('creates and replays scoped planning items with exact quantities and immutable actor audit',async()=>{
 const body={name:'Cable order',part_id:1,qty:'0.5',est_cost:25,priority:'urgent'},created=await repo.mutate(manager,1,1,'POST',body,'planning-create-once');
 assert.deepEqual(await repo.mutate(manager,1,1,'POST',body,'planning-create-once'),created);const view=await repo.list(manager,1,1);assert.equal(view.items.length,1);assert.equal(view.items[0].qty,0.5);assert.equal(view.summary.est_total,'13');
 const audit=(await db.query(`SELECT * FROM ${q('audit_logs')} WHERE entity='supplier_purchase_item' AND entity_id=$1`,[created.id])).rows;assert.equal(audit.length,1);assert.equal(audit[0].user_id,'2');assert.equal(audit[0].branch_id,'1');
 await assert.rejects(()=>repo.mutate(manager,1,1,'POST',{...body,part_id:2},'planning-invalid-precision'),status(400));await assert.rejects(()=>repo.mutate(inventory,2,created.id,'PATCH',{qty:2},'planning-foreign-edit'),status(404));
});
it('converts once across independent connections without duplicate stock, invoices or financial events',async()=>{
 const foreign=await repo.mutate(inventory,2,1,'POST',{name:'Foreign planning',qty:2,est_cost:50},'planning-foreign-create');
 const input={expected_total:13},converted=await Promise.all([repo.convert(manager,1,1,input,'planning-convert-once'),new PostgresSupplierList(peer,schema).convert(manager,1,1,input,'planning-convert-once')]);assert.deepEqual(converted[0],converted[1]);assert.equal(converted[0].count,1);assert.equal(converted[0].total,13);
 const po=(await db.query(`SELECT * FROM ${q('purchase_orders')} WHERE id=$1`,[converted[0].id])).rows[0];assert.equal(po.status,'sent');assert.equal(po.created_by,'2');assert.equal(po.creator_username,'supplier.manager@fixture.invalid');assert.equal(po.urgency,'urgent');
 assert.equal((await db.query(`SELECT po_id FROM ${q('supplier_purchase_items')} WHERE id=$1`,[foreign.id])).rows[0].po_id,null);
 for(const table of ['inventory_movements','invoices','accounting_events'])assert.equal((await db.query(`SELECT count(*) n FROM ${q(table)}`)).rows[0].n,'0');
 await assert.rejects(()=>repo.convert(manager,1,1,{},'planning-new-empty-conversion'),status(409));
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'purchasing.manage','deny')`);try{await assert.rejects(()=>repo.convert(manager,1,1,input,'planning-convert-once'),status(403));}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=2 AND perm='purchasing.manage'`);}
});
it('rolls conversion back on a stale total and returns native page totals within branch scope',async()=>{
 const created=await repo.mutate(manager,1,2,'POST',{name:'Second vendor',qty:3,est_cost:10},'planning-second-vendor');
 await assert.rejects(()=>repo.convert(manager,1,2,{expected_total:31},'planning-stale-total'),status(409));assert.equal((await db.query(`SELECT po_id FROM ${q('supplier_purchase_items')} WHERE id=$1`,[created.id])).rows[0].po_id,null);
 const pages=new PostgresSupplierPages(db,schema),list=await pages.list(manager,1,{});assert.equal(list.total,2);assert.equal(list.suppliers.find(s=>s.id===1)?.po_count,1);const detail=await pages.detail(manager,1,1);assert.equal(detail.pos.length,1);assert.equal(detail.purchaseListCount,1);assert.equal(detail.purchaseTotal,BigInt(13));assert.equal((await pages.detail(inventory,2,1)).pos.length,0);
});
it('audits status/deletion changes and rejects provenance rewrites, raw writes and altered guards',async()=>{
 const created=await repo.mutate(owner,1,2,'POST',{name:'Completed planning'},'planning-state-create');await repo.mutate(owner,1,created.id,'PATCH',{status:'purchased'},'planning-state-done');const view=await repo.list(owner,1,2,true);assert(view.items.find(i=>i.id===created.id)?.done_at);
 await assert.rejects(()=>db.query(`UPDATE ${q('supplier_purchase_items')} SET qty=2 WHERE id=$1`,[created.id]));await assert.rejects(()=>db.query(`TRUNCATE ${q('supplier_purchase_items')}`));
 await repo.mutate(owner,1,created.id,'DELETE',{},'planning-delete-once');assert.equal((await db.query(`SELECT count(*) n FROM ${q('audit_logs')} WHERE entity='supplier_purchase_item' AND entity_id=$1 AND action='delete'`,[created.id])).rows[0].n,'1');
 await assert.rejects(()=>db.transaction(async()=>{await db.query(`CREATE OR REPLACE FUNCTION ${q('repaid_supplier_list_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS 'BEGIN RETURN NEW; END'`);await verifyPostgresSupplierListGuards(db,schema);}),/missing or altered/);assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});
