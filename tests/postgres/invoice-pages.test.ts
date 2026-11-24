import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {createPostgresInvoice,confirmPostgresInvoice,updatePostgresDraftInvoice,updatePostgresInvoiceDueDate,postgresInvoicePosition} from '../../src/lib/db/pg-customer-finance';
import {PostgresInvoicePages} from '../../src/lib/db/pg-invoice-pages';
import {postgresInvoiceSource} from '../../src/lib/db/pg-invoice-source-http';
import {verifyPostgresInvoiceMetadataGuard} from '../../src/lib/db/pg-invoice-metadata-migration';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native invoice-page database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:4},()=>randomBytes(24).toString('hex')),owner=tokens[1],reception=tokens[2],foreign=tokens[3],status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected,pages=new PostgresInvoicePages(db,schema);
const line={kind:'service',ref_id:1,name:'Exact invoice service',qty:1,unit_price:101};
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Invoice one','I1'),(2,'Invoice two','I2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','invoice.owner@fixture.invalid','unused','owner',NULL),(2,'Reception','invoice.reception@fixture.invalid','unused','reception',1),(3,'Other reception','invoice.foreign@fixture.invalid','unused','reception',2)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Surname customer',1),(2,'Foreign customer',2)`);await db.query(`INSERT INTO ${q('services')}(id,name,price,cost) VALUES(1,'Exact invoice service',101,20)`);
 await db.query(`INSERT INTO ${q('sales')}(id,number,customer_id,branch_id,subtotal,discount,tax,total,paid,status) VALUES(1,'SOURCE-SALE-1',1,1,101,0,0,101,0,'credit')`);await db.query(`INSERT INTO ${q('sale_items')}(sale_id,kind,ref_id,name,qty,unit_price,cost,total) VALUES(1,'service',1,'Exact invoice service',1,101,20,101)`);
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('vat_enabled','0'),('business_name','Invoice fixture'),('print_paper','a5')`);
 await applyPostgresMigrations(db,schema,{targetVersion:20});const query=db.query;db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('CREATE OR REPLACE FUNCTION '+q('repaid_customer_finance_guard')))throw Error('Injected invoice metadata migration failure');return query(sql,values);}) as typeof db.query;
 try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected invoice metadata/);}finally{db.query=query;}assert.equal((await db.query(`SELECT max(version) v FROM ${q('_repaid_migrations')}`)).rows[0].v,20);
 await applyPostgresMigrations(db,schema);for(let id=1;id<=3;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('edits drafts once with create permission, preserves exact lines, and rejects catalog-price overrides',async()=>{
 const invoice=await createPostgresInvoice(db,schema,reception,1,{type:'sale',customer_id:1,items:[line]},'invoice-draft-original'),body={items:[{...line,qty:2}],due_date:'2030-01-31',notes:'Reviewed source note'};
 const updated=await updatePostgresDraftInvoice(db,schema,reception,1,invoice.id,body,'invoice-edit-once');assert.equal(updated.total,202);assert.deepEqual(await updatePostgresDraftInvoice(peer,schema,reception,1,invoice.id,body,'invoice-edit-once'),updated);
 await assert.rejects(()=>updatePostgresDraftInvoice(db,schema,reception,1,invoice.id,{items:[{...line,unit_price:102}]},'invoice-price-override'),status(403));
 await assert.rejects(()=>updatePostgresDraftInvoice(db,schema,foreign,2,invoice.id,body,'invoice-foreign-edit'),status(404));assert.equal((await db.query(`SELECT count(*) n FROM ${q('invoice_items')} WHERE invoice_id=$1`,[invoice.id])).rows[0].n,'1');
 await confirmPostgresInvoice(db,schema,reception,1,invoice.id,[],'invoice-reception-confirm');assert.equal((await postgresInvoicePosition(db,schema,invoice.id)).status,'issued');await assert.rejects(()=>updatePostgresDraftInvoice(db,schema,reception,1,invoice.id,body,'invoice-final-edit'),status(409));
 const document=await pages.detail(reception,1,invoice.id);assert.equal(document.inv.total,202);assert.equal(document.inv.last_name,'Surname customer');assert.equal(document.documentSettings.print_paper,'a5');assert.equal(document.shop,'Invoice fixture');assert.equal(document.items[0].qty,2);
});
it('changes due dates with an audit receipt while final monetary sources remain immutable',async()=>{
 const invoice=await createPostgresInvoice(db,schema,owner,1,{type:'sale',customer_id:1,items:[line],confirm:true},'invoice-due-original'),body={id:invoice.id,due_date:'2031-02-28'};
 const results=await Promise.all([updatePostgresInvoiceDueDate(db,schema,owner,1,body,'invoice-due-once'),updatePostgresInvoiceDueDate(peer,schema,owner,1,body,'invoice-due-once')]);assert.deepEqual(results[0],results[1]);
 assert.equal((await db.query(`SELECT due_date FROM ${q('invoices')} WHERE id=$1`,[invoice.id])).rows[0].due_date,body.due_date);assert.equal((await db.query(`SELECT count(*) n FROM ${q('audit_logs')} WHERE entity='invoice' AND entity_id=$1 AND action='edit'`,[invoice.id])).rows[0].n,'1');
 await assert.rejects(()=>db.query(`UPDATE ${q('invoices')} SET due_date='2032-01-01' WHERE id=$1`,[invoice.id]));await assert.rejects(()=>db.query(`UPDATE ${q('invoices')} SET total=1 WHERE id=$1`,[invoice.id]));await assert.rejects(()=>updatePostgresInvoiceDueDate(db,schema,reception,1,body,'invoice-denied-due'),status(403));await assert.rejects(()=>updatePostgresInvoiceDueDate(db,schema,owner,1,{...body,due_date:'2031-02-30'},'invoice-invalid-day'),status(400));
});
it('keeps source-linked draft values immutable and provides scoped searchable financial pages',async()=>{
 const source=await postgresInvoiceSource(db,schema,reception,1,1,'sale');assert('sale' in source);assert.equal(source.sale?.customer_name,'Surname customer');assert.equal(source.items[0].unit_price,101);
 const invoice=await createPostgresInvoice(db,schema,owner,1,{type:'sale',sale_id:1},'invoice-source-original');
 await assert.rejects(()=>updatePostgresDraftInvoice(db,schema,owner,1,invoice.id,{items:[{...line,unit_price:102}]},'invoice-source-tamper'),status(409));
 await updatePostgresDraftInvoice(db,schema,reception,1,invoice.id,{notes:'Source-preserving metadata'},'invoice-source-metadata');const view=await pages.list(reception,1,{q:'Surname',type:'sale'});assert(view.invoices.some(row=>row.id===invoice.id));assert.equal((await pages.list(foreign,2,{})).total,0);await assert.rejects(()=>pages.detail(foreign,2,invoice.id),status(404));
 await assert.rejects(()=>db.transaction(async()=>{await db.query(`CREATE OR REPLACE FUNCTION ${q('repaid_customer_finance_guard')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS 'BEGIN RETURN NEW; END'`);await verifyPostgresInvoiceMetadataGuard(db,schema);}),/missing or altered/);assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});
