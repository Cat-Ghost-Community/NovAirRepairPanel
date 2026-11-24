import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresCreatePurchaseOrder,postgresPurchaseOrders} from '../../src/lib/db/pg-purchasing';
import {listPostgresPurchaseOrders,detailPostgresPurchaseOrder} from '../../src/lib/db/pg-purchasing-read';
import {postgresFinancialConfig} from '../../src/lib/db/pg-financial-config';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native purchasing database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const token=randomBytes(24).toString('hex'),staff=randomBytes(24).toString('hex'),items=[{name:'Manually described required item',qty:1.5,unit_cost:100}],status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Purchasing parity','PPO'),(2,'Foreign purchasing branch','PPF')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Original purchasing owner','owner@purchasing-parity.invalid','unused','owner',1),(2,'Scoped reader','reader@purchasing-parity.invalid','unused','technician',2)`);
 await db.query(`INSERT INTO ${q('suppliers')}(id,name,is_archived) VALUES(1,'Registered supplier',0),(2,'Archived supplier',1)`);
 await applyPostgresMigrations(db,schema);
 await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,1,$2)`,[postgresSessionDigest(token),new Date(Date.now()+3600000).toISOString()]);
 await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,2,$2)`,[postgresSessionDigest(staff),new Date(Date.now()+3600000).toISOString()]);
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'purchasing.view','allow'),(2,'invoices.view','deny'),(2,'purchasing.manage','deny')`);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});

it('captures the real account separately from the requester and accepts a manual item without a required delivery date',async()=>{
 const order=await postgresCreatePurchaseOrder(db,schema,token,1,'purchasing-parity-registered',{supplier_id:1,requester_name:'Different requester',urgency:'urgent',requirements:'شرح نیاز خرید دستی',expected_date:'',notes:'',items,creator_name:'Forged actor',creator_username:'forged@invalid'});
 const stored=(await db.query(`SELECT * FROM ${q('purchase_orders')} WHERE id=$1`,[order.id])).rows[0];
 assert.equal(stored.created_by,'1');assert.equal(stored.creator_name,'Original purchasing owner');assert.equal(stored.creator_username,'owner@purchasing-parity.invalid');assert.equal(stored.requester_name,'Different requester');assert.equal(stored.urgency,'urgent');assert.equal(stored.requirements,'شرح نیاز خرید دستی');assert.equal(stored.expected_date,null);assert.equal(stored.total,'150');
 const line=(await db.query(`SELECT * FROM ${q('purchase_order_items')} WHERE po_id=$1`,[order.id])).rows[0];assert.equal(line.part_id,null);assert.equal(line.name,items[0].name);assert.equal(Number(line.qty),1.5);
 await db.query(`UPDATE ${q('users')} SET name='Renamed account',email='renamed@purchasing-parity.invalid' WHERE id=1`);
 const listed=(await postgresPurchaseOrders(db,schema,token,1)).purchase_orders.find(p=>p.id===order.id);assert.equal(listed?.creator_display_name,'Original purchasing owner');assert.equal(listed?.creator_username,'owner@purchasing-parity.invalid');
 await assert.rejects(()=>db.query(`UPDATE ${q('purchase_orders')} SET requester_name='Rewritten requester' WHERE id=$1`,[order.id]),error=>(error as {code?:string}).code==='23514');
});
it('creates a custom supplier exactly once across competing retries and defaults the requester to the authenticated account',async()=>{
 const body={supplier_name:'Custom supplier from order',items,expected_date:null};
 const results=await Promise.all([postgresCreatePurchaseOrder(db,schema,token,1,'purchasing-parity-custom',body),postgresCreatePurchaseOrder(peer,schema,token,1,'purchasing-parity-custom',body)]);assert.deepEqual(results[0],results[1]);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('suppliers')} WHERE name=$1`,[body.supplier_name])).rows[0].n,'1');
 const row=(await db.query(`SELECT * FROM ${q('purchase_orders')} WHERE id=$1`,[results[0].id])).rows[0];assert.equal(row.requester_name,'Renamed account');assert.equal(row.urgency,'normal');assert.equal(row.requirements,null);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('audit_logs')} WHERE entity='supplier' AND entity_id=$1 AND "after"::jsonb->>'source'='purchase_order'`,[row.supplier_id])).rows[0].n,'1');
 await assert.rejects(()=>postgresCreatePurchaseOrder(db,schema,token,1,'purchasing-parity-custom',{...body,urgency:'high'}),status(409));
});
it('rejects conflicting, archived and invalid inputs before committing any new purchasing data',async()=>{
 const count=async()=> (await db.query(`SELECT (SELECT COUNT(*) FROM ${q('purchase_orders')}) orders,(SELECT COUNT(*) FROM ${q('suppliers')}) suppliers`)).rows[0],before=await count();
 for(const [index,fields]of [{supplier_id:1,supplier_name:'Conflicting supplier'},{supplier_id:2},{supplier_name:'',urgency:'urgent'},{supplier_id:1,urgency:'invalid'},{supplier_id:1,urgency:{}},{supplier_id:1,requester_name:'x'.repeat(121)},{supplier_id:1,requirements:'x'.repeat(4001)},{supplier_id:1,expected_date:'not-a-date'}].entries())await assert.rejects(()=>postgresCreatePurchaseOrder(db,schema,token,1,'purchasing-parity-invalid-'+index,{...fields,items}),status(400));
 assert.deepEqual(await count(),before);
});
it('rolls back a custom supplier, its audit, the order and its nonce after a late audit failure, then safely retries',async()=>{
 const body={supplier_name:'Supplier only on successful retry',items},counter=(await db.query(`SELECT value FROM ${q('counters')} WHERE key='po'`)).rows[0].value;
 await db.query(`CREATE FUNCTION ${q('purchasing_parity_fail')}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.entity='purchase_order' THEN RAISE EXCEPTION 'Injected purchasing audit failure'; END IF; RETURN NEW; END$$`);
 await db.query(`CREATE TRIGGER purchasing_parity_fail BEFORE INSERT ON ${q('audit_logs')} FOR EACH ROW EXECUTE FUNCTION ${q('purchasing_parity_fail')}()`);
 try{
  await assert.rejects(()=>postgresCreatePurchaseOrder(db,schema,token,1,'purchasing-parity-retry',body),/Injected purchasing audit failure/);
  assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('suppliers')} WHERE name=$1`,[body.supplier_name])).rows[0].n,'0');
  assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('operation_receipts')} WHERE operation_key='purchasing-parity-retry'`)).rows[0].n,'0');
  assert.equal((await db.query(`SELECT value FROM ${q('counters')} WHERE key='po'`)).rows[0].value,counter);
 }finally{await db.query(`DROP TRIGGER purchasing_parity_fail ON ${q('audit_logs')}`);await db.query(`DROP FUNCTION ${q('purchasing_parity_fail')}()`);}
 const order=await postgresCreatePurchaseOrder(db,schema,token,1,'purchasing-parity-retry',body);assert(order.id>0);assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('suppliers')} WHERE name=$1`,[body.supplier_name])).rows[0].n,'1');
});
it('reads the existing purchasing page model with exact quantities, deterministic pagination and branch isolation',async()=>{
 const foreign=await postgresCreatePurchaseOrder(db,schema,token,2,'purchasing-parity-foreign',{supplier_id:1,items});
 const local=await listPostgresPurchaseOrders(db,schema,token,1,{perPage:'1',page:'999',status:'draft',supplier:'1'});
 assert.equal(local.pos.length,1);assert.equal(local.page,local.totalPages);assert(local.total>0);assert(local.pos.every(p=>p.branch_id===1));assert.equal(local.pos[0].total_qty,1.5);assert.equal(local.pos[0].received_qty,0);
 const detail=await detailPostgresPurchaseOrder(db,schema,token,1,local.pos[0].id);assert(detail);assert.equal(detail.items[0].qty,1.5);assert.equal(detail.items[0].unit_cost,100);assert.equal(detail.po.creator_display_name,'Original purchasing owner');assert.equal(detail.linkedInvoice,null);assert.deepEqual(detail.receipts,[]);
 assert.equal(await detailPostgresPurchaseOrder(db,schema,token,1,foreign.id),null);
 const scoped=await listPostgresPurchaseOrders(db,schema,staff,2);assert.equal(scoped.pos.length,1);assert.equal(scoped.pos[0].id,foreign.id);
 assert.equal(await detailPostgresPurchaseOrder(db,schema,staff,2,detail.po.id),null);
 await assert.rejects(()=>listPostgresPurchaseOrders(db,schema,staff,1),status(403));
 await assert.rejects(()=>listPostgresPurchaseOrders(db,schema,token,1,{status:'invalid'}),status(400));
});
it('returns only effective financial form settings under current permissions and rejects malformed rates without success-shaped defaults',async()=>{
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('tax_rate','9.5'),('duty_rate','1.25'),('round_to','100'),('business_name','Financial form test'),('smsir_api_key','synthetic-not-a-real-key')`);
 const config=await postgresFinancialConfig(db,schema,token,1);assert.equal(config.tax_rate,9.5);assert.equal(config.duty_rate,1.25);assert.equal(config.round_to,100);assert.equal(config.vat_configured,true);assert.equal(config.business_name,'Financial form test');assert.equal(config.can_purchase,true);assert.equal(config.branch_id,1);assert(!JSON.stringify(config).includes('synthetic-not-a-real-key'));
 await assert.rejects(()=>postgresFinancialConfig(db,schema,staff,2),status(403));
 await db.query(`UPDATE ${q('settings')} SET value='invalid' WHERE key='tax_rate'`);await assert.rejects(()=>postgresFinancialConfig(db,schema,token,1),status(409));
 await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('vat_enabled','0')`);assert.equal((await postgresFinancialConfig(db,schema,token,1)).tax_rate,0);
 await db.query(`UPDATE ${q('settings')} SET value='NaN' WHERE key='duty_rate'`);await assert.rejects(()=>postgresFinancialConfig(db,schema,token,1),status(409));
});
