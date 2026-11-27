import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {createPostgresPart} from '../../src/lib/db/pg-inventory-commands';
import {createPostgresSale,readPostgresPosCatalog,listPostgresSales} from '../../src/lib/db/pg-sales';
import {createPostgresInvoice,refundPostgresCustomerReceipt,postgresInvoicePosition} from '../../src/lib/db/pg-customer-finance';
import {PostgresSettings} from '../../src/lib/db/pg-settings';
import {PostgresTeam} from '../../src/lib/db/pg-team';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native POS database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:6},()=>randomBytes(24).toString('hex')),owner=tokens[1],staff=tokens[2],limited=tokens[3],foreign=tokens[4],noPayments=tokens[5],status=(value:number)=>(error:unknown)=>(error as {status?:number}).status===value;let part=0,guest=0;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'POS one','POS1'),(2,'POS two','POS2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','owner@pos.fixture.invalid','unused','owner',NULL),(2,'POS staff','staff@pos.fixture.invalid','unused','sales',1),(3,'No override','limited@pos.fixture.invalid','unused','sales',1),(4,'Foreign POS','foreign@pos.fixture.invalid','unused','sales',2),(5,'No cash permission','no-cash@pos.fixture.invalid','unused','sales',1)`);
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(3,'sales.edit','deny'),(5,'payments.create','deny')`);await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Actual POS customer',1),(2,'Foreign customer',2)`);await db.query(`INSERT INTO ${q('services')}(id,name,price,is_active) VALUES(1,'Actual catalog service',100,1)`);await db.query(`INSERT INTO ${q('inventory_locations')}(id,name,branch_id,is_default) VALUES(1,'POS warehouse one',1,1),(2,'POS warehouse two',2,1)`);await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('vat_enabled','1'),('tax_rate','10')`);
 await applyPostgresMigrations(db,schema);for(let user=1;user<=5;user++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[user]),user,new Date(Date.now()+3600000).toISOString()]);part=(await createPostgresPart(db,schema,owner,1,{name:'Actual POS part',price:101,purchase_price:40,opening_qty:10,quantity_precision:2},'pos-part-opening')).id;
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('commits one exact guest sale and physical issue across concurrent checkout retries without inventing a customer',async()=>{
 const body={customer_id:null,expected_branch_id:1,expected_total:249,method:'cash',items:[{kind:'part',ref_id:part,qty:'1.25',unit_price:101},{kind:'service',ref_id:1,name:'Ignored client label',qty:1,unit_price:100}]},results=await Promise.all([createPostgresSale(db,schema,staff,1,body,'pos-guest-once'),createPostgresSale(peer,schema,staff,1,body,'pos-guest-once')]);assert.deepEqual(results[0],results[1]);guest=results[0].id;assert.equal(results[0].total,249);
 const source=(await db.query(`SELECT customer_id,subtotal,tax,total,paid,status FROM ${q('sales')} WHERE id=$1`,[guest])).rows[0];assert.equal(source.customer_id,null);assert.equal(Number(source.subtotal),226);assert.equal(Number(source.tax),23);assert.equal(Number(source.paid),249);assert.equal(source.status,'completed');assert.equal((await db.query(`SELECT id FROM ${q('customers')}`)).rowCount,2);
 const receipt=(await db.query(`SELECT customer_id,amount,invoice_id,sale_id FROM ${q('payments')} WHERE sale_id=$1`,[guest])).rows;assert.equal(receipt.length,1);assert.equal(receipt[0].customer_id,null);assert.equal(Number(receipt[0].amount),249);assert.equal(receipt[0].invoice_id,null);
 assert.equal(Number((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].qty),8.75);const moves=(await db.query(`SELECT qty,source_line_id FROM ${q('inventory_movements')} WHERE ref_type='sale' AND ref_id=$1`,[guest])).rows;assert.equal(moves.length,1);assert.equal(Number(moves[0].qty),-1.25);assert.ok(moves[0].source_line_id);
 assert.equal((await db.query(`SELECT id FROM ${q('accounting_events')} WHERE source_type='sale' AND source_id=$1`,[String(guest)])).rowCount,1);assert.equal((await db.query(`SELECT id FROM ${q('accounting_journals')}`)).rowCount,0);await assert.rejects(()=>createPostgresInvoice(db,schema,owner,1,{type:'sale',sale_id:guest,confirm:true},'pos-no-guest-invoice'),status(409));await verifyPostgresMigrations(db,schema);
});
it('keeps a named POS receipt attached to its formal invoice without issuing stock, collecting cash or recognizing revenue twice',async()=>{
 const sale=await createPostgresSale(db,schema,staff,1,{customer_id:1,method:'card',expected_total:166,items:[{kind:'part',ref_id:part,qty:'0.5',unit_price:101},{kind:'labor',name:'Actual manual service',qty:1,unit_price:100}]},'pos-named-once'),moves=(await db.query(`SELECT * FROM ${q('inventory_movements')} ORDER BY id`)).rows,payments=(await db.query(`SELECT id FROM ${q('payments')}`)).rows;
 const invoice=await createPostgresInvoice(db,schema,owner,1,{type:'sale',sale_id:sale.id,confirm:true},'pos-formal-invoice');assert.equal(invoice.total,166);assert.equal(invoice.paid,166);assert.equal(invoice.status,'paid');assert.equal((await db.query(`SELECT invoice_id FROM ${q('payments')} WHERE sale_id=$1`,[sale.id])).rows[0].invoice_id,String(invoice.id));assert.deepEqual((await db.query(`SELECT * FROM ${q('inventory_movements')} ORDER BY id`)).rows,moves);assert.deepEqual((await db.query(`SELECT id FROM ${q('payments')}`)).rows,payments);
 const repeated=await createPostgresInvoice(db,schema,owner,1,{type:'sale',sale_id:sale.id,confirm:true},'pos-formal-invoice');assert.equal(repeated.id,invoice.id);const receipt=(await db.query(`SELECT id FROM ${q('payments')} WHERE sale_id=$1`,[sale.id])).rows[0];await refundPostgresCustomerReceipt(db,schema,owner,1,{payment_id:Number(receipt.id),amount:10,method:'card',reason:'Documented synthetic refund'},'pos-named-partial-refund');assert.equal((await postgresInvoicePosition(db,schema,invoice.id)).net_paid,156);const state=(await db.query(`SELECT paid,status FROM ${q('sales')} WHERE id=$1`,[sale.id])).rows[0];assert.equal(Number(state.paid),156);assert.equal(state.status,'credit');
});
it('rejects stale totals, foreign parties, quantity precision, price/discount overrides and revoked cash authority atomically',async()=>{
 const counts=async()=>({sales:(await db.query(`SELECT count(*) n FROM ${q('sales')}`)).rows[0].n,payments:(await db.query(`SELECT count(*) n FROM ${q('payments')}`)).rows[0].n,moves:(await db.query(`SELECT count(*) n FROM ${q('inventory_movements')}`)).rows[0].n}),before=await counts(),base={items:[{kind:'part',ref_id:part,qty:1,unit_price:101}]};
 await assert.rejects(()=>createPostgresSale(db,schema,staff,1,{...base,expected_total:1},'pos-stale-total'),status(409));await assert.rejects(()=>createPostgresSale(db,schema,limited,1,{items:[{...base.items[0],unit_price:1}]},'pos-price-denied'),status(403));await assert.rejects(()=>createPostgresSale(db,schema,limited,1,{...base,discount:1},'pos-discount-denied'),status(403));await assert.rejects(()=>createPostgresSale(db,schema,staff,1,{...base,customer_id:2},'pos-foreign-party'),status(404));await assert.rejects(()=>createPostgresSale(db,schema,foreign,1,base,'pos-foreign-branch'),status(403));await assert.rejects(()=>createPostgresSale(db,schema,noPayments,1,base,'pos-no-cash-permission'),status(403));await assert.rejects(()=>createPostgresSale(db,schema,staff,1,{items:[{...base.items[0],qty:'0.001'}]},'pos-quantity-precision'),status(400));assert.deepEqual(await counts(),before);
});
it('rolls source rows, actual stock, receipts, events and request identities back on late failure and retries the original request once',async()=>{
 const body={items:[{kind:'part',ref_id:part,qty:1,unit_price:101}],method:'cash'},before=(await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].qty,original=db.query;
 db.query=(async(text:string,values?:unknown[])=>{if(text.startsWith(`INSERT INTO ${q('audit_logs')}`)&&values?.[2]==='sale')throw Error('Injected POS audit failure');return original(text,values);}) as typeof db.query;
 try{await assert.rejects(()=>createPostgresSale(db,schema,staff,1,body,'pos-atomic-retry'),/Injected POS audit failure/);}finally{db.query=original;}assert.equal((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].qty,before);const result=await createPostgresSale(db,schema,staff,1,body,'pos-atomic-retry');assert.deepEqual(await createPostgresSale(db,schema,staff,1,body,'pos-atomic-retry'),result);
 await assert.rejects(()=>db.query(`UPDATE ${q('sales')} SET total=1 WHERE id=$1`,[result.id]));await assert.rejects(()=>db.query(`DELETE FROM ${q('sale_items')} WHERE sale_id=$1`,[result.id]));await verifyPostgresMigrations(db,schema);
});
it('serializes competing POS deductions from independent actors without an oversold part or orphan cash receipt',async()=>{
 const body={items:[{kind:'part',ref_id:part,qty:5,unit_price:101}],method:'cash'},results=await Promise.allSettled([createPostgresSale(db,schema,staff,1,body,'pos-stock-race-one'),createPostgresSale(peer,schema,limited,1,body,'pos-stock-race-two')]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);const failure=results.find(result=>result.status==='rejected');assert.ok(failure?.status==='rejected'&&status(409)(failure.reason));assert.equal(Number((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[part])).rows[0].qty),2.25);assert.equal((await db.query(`SELECT id FROM ${q('sales')} WHERE total=556`)).rowCount,1);
});
it('reads scoped, bounded real catalogs and sale history without replacing branch stock with company-wide quantities',async()=>{
 const local=await readPostgresPosCatalog(db,schema,staff,1,'Actual POS part'),other=await readPostgresPosCatalog(db,schema,foreign,2,'Actual POS part');assert.equal(local.parts.length,1);assert.ok(local.parts[0].stock>0);assert.equal(other.parts[0].stock,0);assert.equal(local.taxRate,10);assert.ok((await listPostgresSales(db,schema,staff,1)).sales.length>=3);assert.equal((await listPostgresSales(db,schema,foreign,2)).sales.length,0);
});
it('accepts sales granted by an additional role through the native checkout guards',async()=>{
 const team=new PostgresTeam(db,schema);
 const account=(await db.query(`INSERT INTO ${q('users')}(name,email,password_hash,role,branch_id) VALUES('Repair and sales','repair.sales@pos.fixture.invalid','unused','technician',1) RETURNING id`)).rows[0];
 const token=randomBytes(24).toString('hex');
 await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),account.id,new Date(Date.now()+3600000).toISOString()]);
 const body={items:[{kind:'service',ref_id:1,name:'Actual catalog service',qty:1,unit_price:100}],method:'cash'};
 await assert.rejects(()=>createPostgresSale(db,schema,token,1,body,'pos-technician-only'),status(403));
 await team.patch(owner,Number(account.id),{roles:['technician','sales'],expected_role_revision:0},'pos-grant-sales-membership');
 assert.ok((await readPostgresPosCatalog(db,schema,token,1,'Actual POS part')).parts.length>0);
 const sale=await createPostgresSale(db,schema,token,1,body,'pos-multirole-sale');
 assert.equal(sale.total,110);
 await team.patch(owner,Number(account.id),{roles:['technician'],expected_role_revision:1},'pos-revoke-sales-membership');
 await assert.rejects(()=>createPostgresSale(db,schema,token,1,body,'pos-revoked-sale'),status(403));
 await assert.rejects(()=>createPostgresSale(db,schema,token,1,body,'pos-multirole-sale'),status(403));
});
it('enforces hidden-price access on both catalog and sale-history routes while preserving full owner access',async()=>{
 await new PostgresSettings(db,schema).save(owner,{flag:'hide.prices',value:true},'pos-hide-prices',true);await assert.rejects(()=>readPostgresPosCatalog(db,schema,staff,1),status(403));await assert.rejects(()=>listPostgresSales(db,schema,staff,1),status(403));assert.ok((await listPostgresSales(db,schema,owner,1)).sales.length>0);await verifyPostgresMigrations(db,schema);
});
