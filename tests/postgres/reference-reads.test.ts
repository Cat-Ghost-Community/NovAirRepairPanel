import {changePostgresPartStock} from '../../src/lib/db/pg-inventory-commands';
import {mutatePostgresCustomer} from '../../src/lib/db/pg-operational-profiles';
import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {searchPostgresApplication} from '../../src/lib/db/pg-search';
import {listPostgresPartChoices,searchPostgresPartStock,pricePostgresPart,listPostgresInventory} from '../../src/lib/db/pg-inventory-read';
import {createPostgresInvoice} from '../../src/lib/db/pg-customer-finance';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native reference-read database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const owner=randomBytes(24).toString('hex'),manager=randomBytes(24).toString('hex'),technician=randomBytes(24).toString('hex'),foreign=randomBytes(24).toString('hex');
const status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Reference one','R1'),(2,'Reference two','R2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','owner@reference.invalid','unused','owner',1),(2,'Manager','manager@reference.invalid','unused','manager',1),(3,'Technician','technician@reference.invalid','unused','technician',1),(4,'Foreign','foreign@reference.invalid','unused','manager',2)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Searchable surname',1),(2,'Searchable foreign',2)`);
 await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,brand,model,branch_id) VALUES(1,1,'mobile','Brand','Searchable phone',1),(2,2,'mobile','Brand','Searchable foreign phone',2)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,category) VALUES(1,'New','open')`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,technician_id) VALUES(1,'REF-1',1,1,1,1,3),(2,'REF-2',1,1,1,1,2),(3,'REF-3',2,2,2,1,4)`);
 await db.query(`INSERT INTO ${q('branch_repair_workflows')}(branch_id,mode,revision,updated_by) VALUES(1,'managed',1,1)`);
 await db.query(`INSERT INTO ${q('suppliers')}(id,name) VALUES(1,'Searchable supplier')`);
 await db.query(`INSERT INTO ${q('parts')}(id,name,sku,barcode,category,price,purchase_price,avg_cost,min_stock,reorder_point,is_active) VALUES(1,'Shared connector','CONN-1','123456','Adapter',100,0,80,2,2,1),(2,'Empty connector','CONN-2','654321','Adapter',200,100,100,0,0,1),(3,'Inactive connector','CONN-3','999999','Archived',90,70,70,0,0,0)`);
 await db.query(`INSERT INTO ${q('inventory_locations')}(id,name,branch_id) VALUES(1,'One location',1),(2,'Two location',2)`);
 await applyPostgresMigrations(db,schema);
 for(const [token,id]of [[owner,1],[manager,2],[technician,3],[foreign,4]]as const)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),id,new Date(Date.now()+3600000).toISOString()]);
 await changePostgresPartStock(db,schema,owner,1,1,{type:'adjustment',qty:1.5,unit_cost:80,location_id:1},'reference-position-one');
 await changePostgresPartStock(db,schema,owner,2,1,{type:'adjustment',qty:7.25,unit_cost:80,location_id:2},'reference-position-two');
 await mutatePostgresCustomer(db,schema,owner,1,1,{action:'update',last_name:'Searchable surname',salutation:'ms'},'reference-customer-title-one');
 await mutatePostgresCustomer(db,schema,owner,2,2,{action:'update',last_name:'Searchable foreign',salutation:'mr'},'reference-customer-title-two');
 for(const permission of ['customers.view','devices.view','inventory.view','invoices.view','suppliers.view'])await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(3,$1,'deny')`,[permission]);
 await createPostgresInvoice(db,schema,owner,1,{type:'sale',customer_id:1,items:[{kind:'other',name:'Reference search service',qty:1,unit_price:110}],confirm:true},'reference-invoice-one');
 await createPostgresInvoice(db,schema,owner,2,{type:'sale',customer_id:2,items:[{kind:'other',name:'Reference search service',qty:1,unit_price:220}],confirm:true},'reference-invoice-two');
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});

it('searches current branch profiles and invoices with surname-only titles and no null text',async()=>{
 const data=await searchPostgresApplication(db,schema,manager,1,'Searchable');assert(data.customers&&data.devices&&data.tickets&&data.invoices&&data.suppliers);
 assert.deepEqual(data.customers.map(c=>c.id),[1]);assert.deepEqual(data.devices.map(d=>d.id),[1]);assert.equal(data.tickets.length,2);assert.equal(data.invoices.length,1);assert.equal(data.suppliers.length,1);
 assert(data.customers[0].title.includes('Searchable surname'));assert(!data.customers[0].title.includes('null'));
 const company=await searchPostgresApplication(db,schema,owner,null,'Searchable');assert.equal(company.customers?.length,2);assert.equal(company.invoices?.length,2);
 const branchTwo=await searchPostgresApplication(db,schema,foreign,2,'Searchable');assert.deepEqual(branchTwo.customers?.map(c=>c.id),[2]);assert.deepEqual(branchTwo.tickets?.map(t=>t.id),[3]);
});
it('enforces assignment and personal permission rules rather than leaking through global search',async()=>{
 const data=await searchPostgresApplication(db,schema,technician,1,'Searchable');assert.deepEqual(data.tickets?.map(t=>t.id),[1]);
 for(const key of ['customers','devices','parts','invoices','suppliers']as const)assert.deepEqual(data[key],[]);
 await assert.rejects(()=>searchPostgresApplication(db,schema,manager,2,'Searchable'),status(403));
 assert.deepEqual(await searchPostgresApplication(db,schema,owner,null,''),{});
 await assert.rejects(()=>searchPostgresApplication(db,schema,undefined,null,''),status(401));
 await assert.rejects(()=>searchPostgresApplication(db,schema,owner,null,'x'.repeat(201)),status(400));
 const injected=await searchPostgresApplication(db,schema,owner,null,"' OR TRUE --");assert.deepEqual(injected.tickets,[]);assert.deepEqual(injected.customers,[]);
});
it('returns active catalog choices and exact stock totals for the selected branch',async()=>{
 assert.equal((await listPostgresPartChoices(db,schema,manager,1)).parts.length,2);
 assert.equal((await listPostgresPartChoices(db,schema,manager,1,'CONN-1')).parts[0].id,1);
 const one=await searchPostgresPartStock(db,schema,manager,1,'123456'),two=await searchPostgresPartStock(db,schema,foreign,2,'123456'),all=await searchPostgresPartStock(db,schema,owner,null,'123456');
 assert.equal(one.parts[0].stock,1.5);assert.equal(two.parts[0].stock,7.25);assert.equal(all.parts[0].stock,8.75);
 await assert.rejects(()=>searchPostgresPartStock(db,schema,technician,1,'connector'),status(403));
 await assert.rejects(()=>listPostgresPartChoices(db,schema,manager,1,'',201),status(400));
});
it('reads authoritative price references without accepting inactive, missing or foreign stock scopes',async()=>{
 const part=await pricePostgresPart(db,schema,manager,1,1);assert.equal(part.price,100);assert.equal(part.purchase_price,80);assert.equal(part.stock,1.5);
 assert.equal((await pricePostgresPart(db,schema,foreign,2,1)).stock,7.25);
 await assert.rejects(()=>pricePostgresPart(db,schema,manager,1,3),status(404));await assert.rejects(()=>pricePostgresPart(db,schema,manager,1,999),status(404));
 await assert.rejects(()=>pricePostgresPart(db,schema,manager,2,1),status(403));
});
it('paginates inventory with branch-specific low/out filters and the actual carrying-value policy',async()=>{
 const one=await listPostgresInventory(db,schema,manager,1,{filter:'low'});assert.deepEqual(one.parts.map(p=>p.id),[1]);assert.equal(one.parts[0].stock,1.5);assert.equal(one.totalValue,120);
 assert.equal((await listPostgresInventory(db,schema,foreign,2,{filter:'low'})).total,0);
 assert.deepEqual((await listPostgresInventory(db,schema,manager,1,{filter:'out'})).parts.map(p=>p.id),[2]);
 const all=await listPostgresInventory(db,schema,owner,null,{page:'999',perPage:'1',category:'Adapter'});assert.equal(all.page,2);assert.equal(all.totalPages,2);assert.equal(all.parts.length,1);assert.equal(all.totalValue,700);
 await assert.rejects(()=>listPostgresInventory(db,schema,manager,1,{filter:'unknown'}),status(400));
});
