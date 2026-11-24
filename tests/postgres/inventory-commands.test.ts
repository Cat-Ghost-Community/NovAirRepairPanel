import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {createPostgresPart,changePostgresPartStock} from '../../src/lib/db/pg-inventory-commands';
import {detailPostgresPart,pricePostgresPart} from '../../src/lib/db/pg-inventory-read';
import {verifyPostgresLedgerEvidence} from '../../src/lib/db/postgres-ledger-proof';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native inventory command database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),other=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const owner=randomBytes(24).toString('hex'),manager=randomBytes(24).toString('hex'),foreign=randomBytes(24).toString('hex'),technician=randomBytes(24).toString('hex');
const status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
before(async()=>{
 await applyPostgresMigrations(db,schema);
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Inventory one','I1'),(2,'Inventory two','I2'),(3,'No warehouse','I3')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','owner@inventory.invalid','unused','owner',1),(2,'Manager','manager@inventory.invalid','unused','manager',1),(3,'Foreign','foreign@inventory.invalid','unused','manager',2),(4,'Technician','technician@inventory.invalid','unused','technician',1)`);
 await db.query(`INSERT INTO ${q('inventory_locations')}(id,name,branch_id,is_default) VALUES(1,'One warehouse',1,1),(2,'Two warehouse',2,1)`);
 for(const [token,id]of [[owner,1],[manager,2],[foreign,3],[technician,4]]as const)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await other.close();await db.close();}});

it('creates a catalog item and explicit opening stock exactly once with immutable movement and accounting evidence',async()=>{
 const input={name:'قطعهٔ جدید',sku:'OPEN-1',price:100,purchase_price:80,opening_qty:2.5,quantity_precision:1};
 const results=await Promise.all([createPostgresPart(db,schema,owner,1,input,'inventory-create-opening'),createPostgresPart(other,schema,owner,1,input,'inventory-create-opening')]);assert.deepEqual(results[0],results[1]);const id=results[0].id;
 assert.equal((await pricePostgresPart(db,schema,owner,1,id)).stock,2.5);
 const movement=(await db.query(`SELECT * FROM ${q('inventory_movements')} WHERE part_id=$1`,[id])).rows;assert.equal(movement.length,1);assert.equal(movement[0].unit_cost,'80');assert.equal(movement[0].ref_type,'part_opening');assert.equal(movement[0].ref_id,String(id));
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('accounting_events')} WHERE source_type='stock' AND source_id=$1`,[String(movement[0].id)])).rows[0].n,'1');
 const detail=await detailPostgresPart(db,schema,manager,1,id);assert(detail);assert.equal(detail.totalStock,2.5);assert.equal(detail.movements.length,1);assert.equal(detail.locations.length,1);
 assert.equal((await detailPostgresPart(db,schema,foreign,2,id))?.movements.length,0);
 await assert.rejects(()=>db.query(`UPDATE ${q('inventory_movements')} SET qty=1 WHERE id=$1`,[movement[0].id]));
 assert.equal((await verifyPostgresLedgerEvidence(db,schema)).valid,true);
});
it('serializes catalog SKU conflicts across actors without duplicate items',async()=>{
 const payload={name:'Concurrent catalog',sku:'CONCURRENT-SKU'};
 const results=await Promise.allSettled([createPostgresPart(db,schema,owner,1,payload,'inventory-sku-owner'),createPostgresPart(other,schema,manager,1,payload,'inventory-sku-manager')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);const failure=results.find(r=>r.status==='rejected');assert(failure?.status==='rejected'&&status(409)(failure.reason));
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('parts')} WHERE sku='CONCURRENT-SKU'`)).rows[0].n,'1');
});
it('rejects invalid precision, missing explicit opening cost, unauthorized actors and missing warehouses',async()=>{
 await assert.rejects(()=>createPostgresPart(db,schema,owner,1,{name:'Bad precision',opening_qty:1.25,purchase_price:10,quantity_precision:1},'inventory-bad-precision'),status(400));
 await assert.rejects(()=>createPostgresPart(db,schema,owner,1,{name:'No opening cost',opening_qty:1},'inventory-no-opening-cost'),status(400));
 await assert.rejects(()=>createPostgresPart(db,schema,technician,1,{name:'Denied'},'inventory-create-denied'),status(403));
 await assert.rejects(()=>createPostgresPart(db,schema,owner,3,{name:'Warehouse missing',sku:'NO-WAREHOUSE',opening_qty:1,purchase_price:10},'inventory-no-warehouse'),status(409));
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('parts')} WHERE sku='NO-WAREHOUSE'`)).rows[0].n,'0');
});
it('moves stock with exact scoped history, idempotent receipts and no hidden branch transfer',async()=>{
 const saved=await createPostgresPart(db,schema,owner,1,{name:'Movement test',sku:'MOVE-1',opening_qty:3,purchase_price:100},'inventory-movement-source');
 const input={type:'damage',qty:1,location_id:1,note:'Documented damage'};
 await changePostgresPartStock(db,schema,manager,1,saved.id,input,'inventory-damage-once');await changePostgresPartStock(other,schema,manager,1,saved.id,input,'inventory-damage-once');
 assert.equal((await pricePostgresPart(db,schema,manager,1,saved.id)).stock,2);
 await assert.rejects(()=>changePostgresPartStock(db,schema,manager,1,saved.id,{type:'purchase',qty:1,location_id:2,unit_cost:100},'inventory-foreign-warehouse'),status(404));
 await assert.rejects(()=>changePostgresPartStock(db,schema,manager,1,saved.id,{type:'purchase',qty:1},'inventory-purchase-no-cost'),status(400));
 await assert.rejects(()=>changePostgresPartStock(db,schema,manager,1,saved.id,{type:'transfer_out',qty:1},'inventory-direct-transfer'),status(400));
 await changePostgresPartStock(db,schema,owner,null,saved.id,{type:'purchase',qty:1,location_id:2,unit_cost:120},'inventory-owner-second-branch');
 assert.equal((await pricePostgresPart(db,schema,foreign,2,saved.id)).stock,1);assert.equal((await pricePostgresPart(db,schema,manager,1,saved.id)).stock,2);
});
it('serializes competing deductions under the shared stock lock and prevents negative balances',async()=>{
 const saved=await createPostgresPart(db,schema,owner,1,{name:'Deductions test',opening_qty:1,purchase_price:30},'inventory-deduction-source');
 const results=await Promise.allSettled([changePostgresPartStock(db,schema,owner,1,saved.id,{type:'loss',qty:1,location_id:1},'inventory-loss-one'),changePostgresPartStock(other,schema,manager,1,saved.id,{type:'loss',qty:1,location_id:1},'inventory-loss-two')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal((await pricePostgresPart(db,schema,owner,1,saved.id)).stock,0);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('inventory_movements')} WHERE part_id=$1 AND type='loss'`,[saved.id])).rows[0].n,'1');
});
it('rolls catalog, movement, source event, counter and operation receipt back when audit persistence fails',async()=>{
 const tables=['parts','inventory_stock','inventory_movements','accounting_events','operation_receipts','audit_logs','counters'];
 const counts=async()=>Promise.all(tables.map(async table=>(await db.query(`SELECT COUNT(*) n FROM ${q(table)}`)).rows[0].n));
 const before=await counts(),counterBefore=(await db.query(`SELECT key,value FROM ${q('counters')} ORDER BY key`)).rows,query=db.query;let injected=false;
 db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('INSERT INTO '+q('audit_logs'))){injected=true;throw Error('Injected inventory audit failure');}return query(sql,values);}) as typeof db.query;
 try{await assert.rejects(()=>createPostgresPart(db,schema,owner,1,{name:'Rollback stock',opening_qty:2,purchase_price:20},'inventory-audit-rollback'),/Injected inventory audit/);}finally{db.query=query;}
 assert.equal(injected,true);assert.deepEqual(await counts(),before);assert.deepEqual((await db.query(`SELECT key,value FROM ${q('counters')} ORDER BY key`)).rows,counterBefore);assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});
