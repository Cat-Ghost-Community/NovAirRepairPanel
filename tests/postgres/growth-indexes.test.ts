import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native growth fixture required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true,statementTimeoutMs:120000}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const count=30000;
const queries=[
 {name:'purchase_items',sql:`SELECT COALESCE(SUM(qty),0) qty FROM ${q('purchase_order_items')} WHERE po_id=$1`,values:[count],index:'pg_purchase_item_parent'},
 {name:'purchase_feed',sql:`SELECT id,number,status,created_at FROM ${q('purchase_orders')} WHERE branch_id=$1 AND status=$2 ORDER BY created_at DESC,id DESC LIMIT 50`,values:[1,'sent'],index:'pg_purchase_branch_status_recent'},
 {name:'document_proof',sql:`SELECT 1 FROM ${q('operation_receipts')} WHERE actor_id=$1 AND branch_id=$2 AND operation=$3 AND result_json::jsonb->>'id'=$4`,values:[1,1,'purchase_order_create',String(count)],index:'pg_operation_result_id'},
 {name:'work_proof',sql:`SELECT 1 FROM ${q('operation_receipts')} WHERE actor_id=$1 AND branch_id=$2 AND operation=$3 AND result_json::jsonb->>'work_id'=$4`,values:[1,1,'repair.work.diagnosis',String(count)],index:'pg_operation_result_work'},
];
type Plan={Plan:Record<string,unknown>};
async function measure(sql:string,values:unknown[]){
 const plan=(await db.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ${sql}`,values)).rows[0]['QUERY PLAN'] as Plan[];
 return {plan,blocks:Number(plan[0].Plan['Shared Hit Blocks']??0)+Number(plan[0].Plan['Shared Read Blocks']??0),rows:Number(plan[0].Plan['Actual Rows'])};
}
let baseline:Awaited<ReturnType<typeof measure>>[],history:Record<string,unknown>[];
before(async()=>{
 // Synthetic retained legacy rows are loaded before native guards, as in the
 // migration rehearsal. No installed proof/history guard is disabled.
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Growth one','G1'),(2,'Growth two','G2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Growth owner','growth@fixture.invalid','unused','owner',1)`);
 await db.query(`INSERT INTO ${q('suppliers')}(id,name) VALUES(1,'Growth supplier')`);
 await db.query(`INSERT INTO ${q('purchase_orders')}(id,number,supplier_id,branch_id,date,status,items_total,total,created_by,created_at) SELECT g,'GROWTH-'||g,1,1+g%2,'2026-01-01',CASE WHEN g%100=0 THEN 'sent' ELSE 'draft' END,30,30,1,to_char('2026-01-01'::timestamp+g*interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM generate_series(1,$1::integer) g`,[count]);
 await db.query(`INSERT INTO ${q('purchase_order_items')}(po_id,name,qty,unit_cost,total) SELECT g,'Synthetic item '||line,1,10,10 FROM generate_series(1,$1::integer) g CROSS JOIN generate_series(1,3) line`,[count]);
 await db.query(`INSERT INTO ${q('operation_receipts')}(actor_id,branch_id,operation,operation_key,request_hash,result_json) SELECT 1,1,op,'growth-'||g||'-'||kind,repeat('a',64),CASE WHEN kind=1 THEN jsonb_build_object('id',g) ELSE jsonb_build_object('work_id',g,'ticket_id',g,'work_version',1) END::text FROM generate_series(1,$1::integer) g CROSS JOIN (VALUES(1,'purchase_order_create'),(2,'repair.work.diagnosis')) AS operations(kind,op)`,[count*2]);
 await applyPostgresMigrations(db,schema,{targetVersion:17});
 for(const name of ['purchase_orders','purchase_order_items','operation_receipts'])await db.query(`ANALYZE ${q(name)}`);
 history=(await db.query(`SELECT version,name,checksum FROM ${q('_repaid_migrations')} ORDER BY version`)).rows;
 baseline=[];for(const query of queries)baseline.push(await measure(query.sql,query.values));
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});

it('reproduces history-wide scans on populated native data without forcing the planner',()=>{
 for(const [index,query]of queries.entries()){assert(JSON.stringify(baseline[index].plan).includes('Seq Scan'),query.name);assert(baseline[index].blocks>100,query.name);}
});
it('rolls a failed index migration back atomically and leaves all applied migration identities unchanged',async()=>{
 const query=db.query;let injected=false;
 db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('CREATE INDEX pg_purchase_item_parent ')){injected=true;throw Error('Injected growth index failure');}return query(sql,values);}) as typeof db.query;
 try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected growth index failure/);}finally{db.query=query;}
 assert.equal(injected,true);assert.deepEqual((await db.query(`SELECT version,name,checksum FROM ${q('_repaid_migrations')} ORDER BY version`)).rows,history);
 assert.equal((await db.query("SELECT 1 FROM pg_indexes WHERE schemaname=$1 AND indexname IN ('pg_purchase_branch_recent','pg_purchase_branch_status_recent')",[schema])).rowCount,0);
 assert.equal((await applyPostgresMigrations(db,schema,{targetVersion:17})).replayed,true);
});
it('uses selective native indexes with fewer buffer accesses while preserving every existing receipt and migration identity',async t=>{
 assert.deepEqual((await applyPostgresMigrations(db,schema,{targetVersion:18})).applied,[18]);
 for(const [index,query]of queries.entries()){
  const after=await measure(query.sql,query.values),before=baseline[index];
  assert(JSON.stringify(after.plan).includes(query.index),query.name);assert.equal(after.rows,before.rows,query.name);assert(after.blocks<before.blocks,query.name);
  if(query.name!=='purchase_feed')assert(after.blocks*5<before.blocks,query.name);
  t.diagnostic(JSON.stringify({query:query.name,rows:after.rows,before_blocks:before.blocks,after_blocks:after.blocks}));
 }
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('operation_receipts')}`)).rows[0].n,String(count*4));
 assert.equal((await db.query(`SELECT COUNT(*) n,SUM(total)::text total FROM ${q('purchase_order_items')}`)).rows[0].total,String(count*30));
 assert.deepEqual((await db.query(`SELECT version,name,checksum FROM ${q('_repaid_migrations')} WHERE version<=17 ORDER BY version`)).rows,history);
 await applyPostgresMigrations(db,schema);
 assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);assert.equal((await applyPostgresMigrations(db,schema)).replayed,true);
});
it('detects a removed access path as schema drift rather than silently changing a running deployment',async()=>{
 await assert.rejects(()=>db.transaction(async()=>{await db.query('DROP INDEX "'+schema+'".pg_operation_result_work');await verifyPostgresMigrations(db,schema);}),/schema drift/);
 assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});
