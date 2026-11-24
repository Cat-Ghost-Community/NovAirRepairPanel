import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {createPostgresPart} from '../../src/lib/db/pg-inventory-commands';
import {PostgresInventoryTools} from '../../src/lib/db/pg-inventory-tools';
import {PostgresInventoryExcel} from '../../src/lib/db/pg-inventory-excel';
import type {InventorySpreadsheetRow} from '../../src/lib/inventory-excel';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native inventory-tool database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:4},()=>randomBytes(24).toString('hex')),owner=tokens[1],inventory=tokens[2],technician=tokens[3],tools=new PostgresInventoryTools(db,schema),excel=new PostgresInventoryExcel(db,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;let part:number;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Inventory one','IT1'),(2,'Inventory two','IT2')`);await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','inventorytools.owner@fixture.invalid','unused','owner',NULL),(2,'Inventory','inventorytools.staff@fixture.invalid','unused','inventory',1),(3,'Technician','inventorytools.tech@fixture.invalid','unused','technician',1)`);
 await db.query(`INSERT INTO ${q('inventory_locations')}(id,name,branch_id,is_default) VALUES(1,'Source',1,1),(2,'Destination',1,0),(3,'Other branch',2,1)`);await applyPostgresMigrations(db,schema);for(let id=1;id<=3;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
 part=(await createPostgresPart(db,schema,owner,1,{name:'Tool fixture part',price:100,purchase_price:100,opening_qty:10,quantity_precision:2,category:'Tools'},'inventory-tools-part')).id;
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('audits exact bulk price changes once and retains historical inventory carrying cost',async()=>{
 const body={action:'bulk_price',percent:'12.5',category:'Tools'},results=await Promise.all([tools.run(inventory,1,body,'inventory-price-once'),new PostgresInventoryTools(peer,schema).run(inventory,1,body,'inventory-price-once')]);assert.deepEqual(results[0],results[1]);assert('affected' in results[0]);assert.equal(results[0].affected,1);const row=(await db.query(`SELECT price,avg_cost FROM ${q('parts')} WHERE id=$1`,[part])).rows[0];assert.equal(row.price,'113');assert.equal(row.avg_cost,'100');assert.equal((await db.query(`SELECT count(*) n FROM ${q('audit_logs')} WHERE action='bulk_price_item' AND entity_id=$1`,[part])).rows[0].n,'1');await assert.rejects(()=>tools.run(technician,1,body,'inventory-price-denied'),status(403));
});
it('conserves both stock legs and cost, supports owner cross-branch transfers, and rolls back insufficient stock',async()=>{
 const body={action:'transfer',part_id:part,from_location:1,to_location:2,qty:'2.5'},result=await tools.run(inventory,1,body,'inventory-transfer-once');assert('id' in result);assert.deepEqual(await tools.run(inventory,1,body,'inventory-transfer-once'),result);
 const legs=(await db.query(`SELECT qty,unit_cost FROM ${q('inventory_movements')} WHERE ref_type='inventory_transfer' AND ref_id=$1 ORDER BY qty`,[result.id])).rows;assert.equal(legs.length,2);assert.deepEqual(legs.map(row=>Number(row.qty)),[-2.5,2.5]);assert(legs.every(row=>row.unit_cost==='100'));
 await assert.rejects(()=>tools.run(inventory,1,{...body,to_location:3},'inventory-transfer-foreign'),status(404));await tools.run(owner,null,{...body,to_location:3,qty:1},'inventory-owner-cross-branch');await assert.rejects(()=>tools.run(inventory,1,{...body,qty:1000},'inventory-transfer-insufficient'),status(409));
 assert.equal((await db.query(`SELECT count(*) n FROM ${q('inventory_transfers')}`)).rows[0].n,'2');assert.equal(Number((await db.query(`SELECT SUM(qty) n FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].n),10);assert.equal((await tools.page(inventory,1)).locations.length,2);
});
it('imports a workbook atomically with replay protection, per-part audit and no physical stock rewrite',async()=>{
 const row:InventorySpreadsheetRow={id:part,price:250,purchase_price:90,min_stock:0.5,barcode:'001234',row:2},identity={sha256:createHash('sha256').update('synthetic valid file').digest('hex'),bytes:42},result=await excel.import(inventory,1,[row],identity,'inventory-excel-once');assert.equal(result.updated,1);assert.deepEqual(await excel.import(inventory,1,[row],identity,'inventory-excel-once'),result);
 const stored=(await db.query(`SELECT price,purchase_price,avg_cost,min_stock,barcode FROM ${q('parts')} WHERE id=$1`,[part])).rows[0];assert.equal(stored.price,'250');assert.equal(stored.avg_cost,'100');assert.equal(Number(stored.min_stock),0.5);assert.equal(stored.barcode,'001234');assert.equal((await db.query(`SELECT count(*) n FROM ${q('audit_logs')} WHERE action='import_item' AND entity_id=$1`,[part])).rows[0].n,'1');
 await assert.rejects(()=>excel.import(inventory,1,[{...row,price:500,min_stock:0.001}],{...identity,sha256:createHash('sha256').update('invalid file').digest('hex')},'inventory-excel-invalid'),status(400));assert.equal((await db.query(`SELECT price FROM ${q('parts')} WHERE id=$1`,[part])).rows[0].price,'250');assert.equal(Number((await db.query(`SELECT SUM(qty) n FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].n),10);
 const exported=await excel.export(inventory,1);assert.equal(exported.rows[0].stock,9);assert.equal((await excel.export(owner,null)).rows[0].stock,10);
});
