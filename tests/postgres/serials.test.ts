import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresSerials} from '../../src/lib/db/pg-serials';
import {verifyPostgresSerialGuards} from '../../src/lib/db/pg-serial-guards';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native serial database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:5},()=>randomBytes(24).toString('hex')),owner=tokens[1],inventory=tokens[2],other=tokens[3],foreign=tokens[4],repo=new PostgresSerials(db,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Serial one','SR1'),(2,'Serial two','SR2')`);await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','serial.owner@fixture.invalid','unused','owner',NULL),(2,'Inventory','serial.staff@fixture.invalid','unused','inventory',1),(3,'Peer inventory','serial.peer@fixture.invalid','unused','inventory',1),(4,'Other branch','serial.foreign@fixture.invalid','unused','inventory',2)`);
 await db.query(`INSERT INTO ${q('inventory_locations')}(id,name,branch_id,is_default) VALUES(1,'Serial source',1,1),(2,'Serial foreign',2,1)`);await db.query(`INSERT INTO ${q('parts')}(id,name,track_serial,quantity_precision,avg_cost) VALUES(1,'Serialized unit',1,0,100)`);await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Serial buyer',1)`);await db.query(`INSERT INTO ${q('sales')}(id,number,customer_id,branch_id,subtotal,total,paid,status) VALUES(1,'SERIAL-SALE-1',1,1,100,100,100,'completed'),(2,'SERIAL-UNISSUED-1',1,1,100,100,0,'credit')`);
 await db.query(`INSERT INTO ${q('inventory_movements')}(part_id,location_id,qty,type,ref_type,ref_id,unit_cost,user_id,branch_id) VALUES(1,1,10,'purchase','fixture',1,100,1,1),(1,1,-1,'sale','sale',1,100,1,1)`);await db.query(`INSERT INTO ${q('inventory_stock')}(part_id,location_id,qty,reserved) VALUES(1,1,9,0)`);
 await applyPostgresMigrations(db,schema,{targetVersion:21});const query=db.query;db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('CREATE TRIGGER repaid_serial_audit'))throw Error('Injected serial migration failure');return query(sql,values);}) as typeof db.query;try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected serial/);}finally{db.query=query;}assert.equal((await db.query(`SELECT max(version) v FROM ${q('_repaid_migrations')}`)).rows[0].v,21);await applyPostgresMigrations(db,schema);
 for(let id=1;id<=4;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('registers once with scoped provenance without changing physical stock or creating receipts',async()=>{
 const input={part_id:1,serial:'SERIAL-ONCE',cost:100,location_id:1},created=await repo.mutate(inventory,1,'POST',input,'serial-register-once');assert.deepEqual(await repo.mutate(inventory,1,'POST',input,'serial-register-once'),created);
 assert.equal((await db.query(`SELECT count(*) n FROM ${q('audit_logs')} WHERE entity='serialized_part' AND entity_id=$1`,[created.id])).rows[0].n,'1');assert.equal((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE location_id=1`)).rows[0].qty,'9');assert.equal((await db.query(`SELECT count(*) n FROM ${q('payments')}`)).rows[0].n,'0');
 await assert.rejects(()=>repo.mutate(other,1,'POST',input,'serial-duplicate-identity'),status(409));await assert.rejects(()=>repo.mutate(foreign,2,'POST',input,'serial-foreign-create'),status(404));
 const list=await repo.list(inventory,1,new URLSearchParams('q=SERIAL-ONCE'));assert.equal(list.total,1);assert.equal(list.serials[0].cost,100);assert.equal((await repo.list(foreign,2,new URLSearchParams())).total,0);assert.equal((await repo.page(inventory,1)).locations.length,1);
});
it('does not assign more serials than physically issued units under concurrent requests',async()=>{
 const create=async(serial:string)=>repo.mutate(inventory,1,'POST',{part_id:1,serial,location_id:1},'serial-create-'+serial),a=await create('CAPACITY-A'),b=await create('CAPACITY-B');assert(a.id&&b.id);
 const results=await Promise.allSettled([repo.mutate(inventory,1,'PATCH',{id:a.id,action:'sell',sale_id:1},'serial-capacity-a'),new PostgresSerials(peer,schema).mutate(other,1,'PATCH',{id:b.id,action:'sell',sale_id:1},'serial-capacity-b')]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal(results.filter(result=>result.status==='rejected'&&result.reason.status===409).length,1);assert.equal((await db.query(`SELECT count(*) n FROM ${q('serialized_parts')} WHERE sale_id=1`)).rows[0].n,'1');
 const winner=results[0].status==='fulfilled'?a.id:b.id,loser=results[0].status==='fulfilled'?b.id:a.id;assert.equal((await repo.mutate(inventory,1,'PATCH',{id:winner,action:'sell',sale_id:1},'serial-source-duplicate')).duplicate,true);await assert.rejects(()=>repo.mutate(inventory,1,'PATCH',{id:loser,action:'sell',sale_id:2},'serial-without-issue'),status(409));
});
it('retains immutable identifiers and rejects direct transitions, deletion and altered guards',async()=>{
 await assert.rejects(()=>db.query(`UPDATE ${q('serialized_parts')} SET status='sold',sale_id=1 WHERE serial='SERIAL-ONCE'`));await assert.rejects(()=>db.query(`DELETE FROM ${q('serialized_parts')} WHERE serial='SERIAL-ONCE'`));await assert.rejects(()=>db.query(`TRUNCATE ${q('serialized_parts')}`));
 await assert.rejects(()=>db.transaction(async()=>{await db.query(`CREATE OR REPLACE FUNCTION ${q('repaid_serial_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS 'BEGIN RETURN NEW; END'`);await verifyPostgresSerialGuards(db,schema);}),/missing or altered/);assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);assert.equal((await repo.page(owner,null)).parts.length,1);
});
