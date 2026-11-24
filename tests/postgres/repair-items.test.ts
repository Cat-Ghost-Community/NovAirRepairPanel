import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {createPostgresPart} from '../../src/lib/db/pg-inventory-commands';
import {mutatePostgresRepairItems} from '../../src/lib/db/pg-repair-items';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native repair cost database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:4},()=>randomBytes(24).toString('hex')),owner=tokens[1],technician=tokens[2],reception=tokens[3],status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;let part=0;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Repair costs','RC1')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','items.owner@fixture.invalid','unused','owner',NULL),(2,'Technician','items.technician@fixture.invalid','unused','technician',1),(3,'Reception','items.reception@fixture.invalid','unused','reception',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Cost customer',1)`);await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1)`);await db.query(`INSERT INTO ${q('repair_statuses')}(id,name) VALUES(1,'Received')`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,technician_id) VALUES(1,'ITEMS-1',1,1,1,1,2)`);
 await db.query(`INSERT INTO ${q('ticket_items')}(id,ticket_id,kind,name,qty,unit_price,consumed) VALUES(100,1,'labor','Original unconsumed quote',1,100,0)`);
 await db.query(`INSERT INTO ${q('inventory_locations')}(id,name,branch_id,is_default) VALUES(1,'Repair warehouse',1,1)`);
 await applyPostgresMigrations(db,schema);for(let id=1;id<=3;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
 part=(await createPostgresPart(db,schema,owner,1,{name:'Actual repair part',price:101,purchase_price:40,opening_qty:10,quantity_precision:2},'repair-items-part')).id;
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});
it('records exact catalog lines and one physical issue across durable retries',async()=>{
 const body={items:[{kind:'part',ref_id:part,qty:'1.25'},{kind:'labor',name:'Synthetic service',qty:'0.5',unit_price:101}]},first=await mutatePostgresRepairItems(db,schema,technician,1,1,body,'repair-items-once');assert.equal(first.item_ids?.length,2);assert.deepEqual(await mutatePostgresRepairItems(db,schema,technician,1,1,body,'repair-items-once'),first);
 assert.equal(Number((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].qty),8.75);
 const movement=(await db.query(`SELECT qty,unit_cost FROM ${q('inventory_movements')} WHERE ref_type='ticket_item' AND ref_id=$1`,[first.item_ids![0]])).rows;assert.equal(movement.length,1);assert.equal(Number(movement[0].qty),-1.25);assert.equal(Number(movement[0].unit_cost),40);
 await assert.rejects(()=>mutatePostgresRepairItems(db,schema,technician,1,1,{...body,changed:true},'repair-items-once'),status(409));
 await assert.rejects(()=>mutatePostgresRepairItems(db,schema,technician,1,1,{},'repair-consumed-remove',first.item_ids![0]),status(409));
 await verifyPostgresMigrations(db,schema);
});
it('rolls all cost lines and warehouse changes back on insufficient stock or missing price override authority',async()=>{
 const count=(await db.query(`SELECT count(*) n FROM ${q('ticket_items')}`)).rows[0].n;
 await assert.rejects(()=>mutatePostgresRepairItems(db,schema,technician,1,1,{items:[{kind:'labor',name:'Must roll back',unit_price:10},{kind:'part',ref_id:part,qty:100}]},'repair-stock-shortage'),status(409));
 await assert.rejects(()=>mutatePostgresRepairItems(db,schema,technician,1,1,{kind:'part',ref_id:part,qty:1,unit_price:1},'repair-price-override'),status(403));
 await assert.rejects(()=>mutatePostgresRepairItems(db,schema,reception,1,1,{kind:'labor',name:'Unauthorized fee',unit_price:10},'repair-no-cost-permission'),status(403));
 assert.equal((await db.query(`SELECT count(*) n FROM ${q('ticket_items')}`)).rows[0].n,count);assert.equal(Number((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].qty),8.75);
});
it('removes an unconsumed original quote once, retaining its source audit and never inventing a stock receipt',async()=>{
 const before=(await db.query(`SELECT count(*) n FROM ${q('inventory_movements')}`)).rows[0].n,result=await mutatePostgresRepairItems(db,schema,owner,1,1,{},'repair-quote-remove',100);assert.deepEqual(await mutatePostgresRepairItems(db,schema,owner,1,1,{},'repair-quote-remove',100),result);
 assert.equal((await db.query(`SELECT id FROM ${q('ticket_items')} WHERE id=100`)).rowCount,0);assert.equal((await db.query(`SELECT count(*) n FROM ${q('inventory_movements')}`)).rows[0].n,before);assert.equal((await db.query(`SELECT id FROM ${q('audit_logs')} WHERE entity='ticket_item' AND entity_id=100 AND action='remove'`)).rowCount,1);
 await assert.rejects(()=>db.query(`UPDATE ${q('ticket_items')} SET unit_price=1 WHERE ticket_id=1`));
});
