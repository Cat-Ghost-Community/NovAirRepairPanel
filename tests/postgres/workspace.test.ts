import {after,before,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresWorkspaceData,writePostgresWorkspace} from '../../src/lib/db/pg-workspace';
import {DEFAULT_WORKSPACE} from '../../src/lib/workspace-shared';
import {verifyPostgresWorkspaceGuards} from '../../src/lib/db/pg-workspace-guards';
import {createPostgresInvoice,createPostgresCustomerReceipt} from '../../src/lib/db/pg-customer-finance';
import {PostgresAppointments} from '../../src/lib/db/pg-appointments';
import {createPostgresRepairIntake} from '../../src/lib/db/pg-repair-intake';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native workspace database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),other=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true});
const schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const owner=randomBytes(24).toString('hex'),manager=randomBytes(24).toString('hex'),technician=randomBytes(24).toString('hex'),foreign=randomBytes(24).toString('hex');
const status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Workspace one','S1'),(2,'Workspace two','S2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','owner@workspace.invalid','unused','owner',1),(2,'Manager','manager@workspace.invalid','unused','manager',1),(3,'Technician','technician@workspace.invalid','unused','technician',1),(4,'Foreign','foreign@workspace.invalid','unused','technician',2)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'One',1),(2,'Two',2)`);
 await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,model,branch_id) VALUES(1,1,'mobile','Workspace device',1),(2,2,'mobile','Foreign device',2),(3,1,'mobile','Workspace page device',1)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,category) VALUES(1,'New','open')`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,technician_id,estimated_completion) VALUES(1,'WS1',1,1,1,1,3,'Historical invalid date'),(2,'WS2',2,2,2,1,4,NULL),(3,'WS3',1,1,1,1,NULL,NULL)`);
 await db.query(`INSERT INTO ${q('notifications')}(user_id,title,body,branch_id) VALUES(3,'Own notice','Visible',1),(3,'Other branch','Hidden',2),(4,'Other account','Hidden',2)`);
 await applyPostgresMigrations(db,schema,{targetVersion:13});
 const originalQuery=db.query;
 db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('CREATE TRIGGER repaid_workspace_guard'))throw Error('Injected workspace DDL failure');return originalQuery(sql,values);}) as typeof db.query;
 try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected workspace/);}finally{db.query=originalQuery;}
 assert.equal((await db.query(`SELECT MAX(version) v FROM ${q('_repaid_migrations')}`)).rows[0].v,13);
 await applyPostgresMigrations(db,schema);
 for(const [token,id]of [[owner,1],[manager,2],[technician,3],[foreign,4]]as const)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await other.close();await db.close();}});

it('shows only assigned branch work and current-account notifications without financial permission leaks',async()=>{
 const data=await postgresWorkspaceData(db,schema,technician,1);
 assert.deepEqual(data.repairs.map(r=>r.id),[1]);assert.deepEqual(data.notifications.map(n=>n.title),['Own notice']);assert.equal(data.notificationCount,1);
 assert.equal(data.access.finance,false);assert.equal(data.invoices.length,0);assert(!data.links.some(link=>link.id==='invoices'));
 assert.deepEqual((await postgresWorkspaceData(db,schema,foreign,2)).repairs.map(r=>r.id),[2]);
 const management=await postgresWorkspaceData(db,schema,manager,1);assert(management.repairs.some(r=>r.id===3));assert(!management.repairs.some(r=>r.id===2));
 assert.equal((await postgresWorkspaceData(db,schema,owner,null)).user.role,'owner');
});
it('counts branch invoices and omits retained appointment records from the workspace',async()=>{
 const first=await createPostgresInvoice(db,schema,owner,1,{type:'sale',customer_id:1,items:[{kind:'other',name:'Workspace documented service',qty:1,unit_price:1000}],confirm:true},'workspace-real-invoice-one');
 const second=await createPostgresInvoice(db,schema,owner,2,{type:'sale',customer_id:2,items:[{kind:'other',name:'Other branch documented service',qty:1,unit_price:500}],confirm:true},'workspace-real-invoice-two');
 await createPostgresCustomerReceipt(db,schema,owner,1,{invoice_id:first.id,amount:200,method:'cash'},'workspace-partial-payment');
 await createPostgresCustomerReceipt(db,schema,owner,2,{invoice_id:second.id,amount:500,method:'cash'},'workspace-full-payment');
 await createPostgresInvoice(db,schema,owner,1,{type:'sale',customer_id:1,items:[{kind:'other',name:'Draft excluded from obligations',qty:1,unit_price:1500}],confirm:false},'workspace-draft-invoice');
 const appointments=new PostgresAppointments(db,schema),preferred_at=new Date(Date.now()+86400000).toISOString().slice(0,16);
 await appointments.create(owner,1,{customer_id:1,preferred_at},'workspace-appointment-one');await appointments.create(owner,2,{customer_id:2,preferred_at},'workspace-appointment-two');
 const one=await postgresWorkspaceData(db,schema,manager,1);assert.equal(one.invoiceCount,1);assert.deepEqual(one.invoices.map(i=>i.id),[first.id]);assert(!one.links.some(link=>link.href==='/appointments'));
 const two=await postgresWorkspaceData(db,schema,owner,2);assert.equal(two.invoiceCount,0);
 const all=await postgresWorkspaceData(db,schema,owner,null);assert.equal(all.invoiceCount,1);assert(!Object.hasOwn(all,'appointments'));
 assert.equal((await postgresWorkspaceData(db,schema,technician,1)).invoiceCount,0);
});
it('returns exactly five repairs per full page and clamps a stale page',async()=>{
 const cases=[];
 for(let i=0;i<6;i++)cases.push(await createPostgresRepairIntake(db,schema,owner,1,{customer_id:1,device_id:3,problem:'Fixture for pagination'},'workspace-pagination-'+i));
 const first=await postgresWorkspaceData(db,schema,manager,1,{q:'Workspace page'}),last=await postgresWorkspaceData(db,schema,manager,1,{q:'Workspace page',page:'999'});
 assert.equal(first.repairs.length,5);assert.equal(first.repairTotal,6);assert.equal(last.page,2);assert.equal(last.pages,2);assert.equal(last.repairs.length,1);
 assert.deepEqual(new Set([...first.repairs,...last.repairs].map(row=>row.id)),new Set(cases.map(row=>row.id)));
});
it('keeps personal tasks private even from the owner and replays duplicate commands once',async()=>{
 const payload={action:'create_task',title:'پیگیری شخصی',due_date:'2027-01-01',priority:'urgent'};
 const results=await Promise.all([writePostgresWorkspace(db,schema,technician,payload,'workspace-task-once'),writePostgresWorkspace(other,schema,technician,payload,'workspace-task-once')]);
 assert.deepEqual(results[0],results[1]);const id=results[0].id;
 const own=await postgresWorkspaceData(db,schema,technician,1);assert.equal(own.tasks.filter(t=>t.id===id).length,1);assert.equal(own.tasks.find(t=>t.id===id)?.title,'پیگیری شخصی');
 assert(!(await postgresWorkspaceData(db,schema,owner,null)).tasks.some(t=>t.id===id));
 await assert.rejects(()=>writePostgresWorkspace(db,schema,owner,{action:'delete_task',id,version:0},'workspace-owner-foreign'),status(404));
 await assert.rejects(()=>writePostgresWorkspace(db,schema,technician,{...payload,title:'Changed payload'},'workspace-task-once'),status(409));
});
it('requires the current task version and isolates completion and deletion',async()=>{
 const saved=await writePostgresWorkspace(db,schema,technician,{action:'create_task',title:'Complete task'},'workspace-toggle-source');
 await writePostgresWorkspace(db,schema,technician,{action:'toggle_task',id:saved.id,version:0},'workspace-toggle');
 await assert.rejects(()=>writePostgresWorkspace(db,schema,technician,{action:'delete_task',id:saved.id,version:0},'workspace-delete-stale'),status(409));
 const task=(await postgresWorkspaceData(db,schema,technician,1)).tasks.find(t=>t.id===saved.id);assert.equal(task?.done,1);assert.equal(task?.version,1);
 await writePostgresWorkspace(db,schema,technician,{action:'delete_task',id:saved.id,version:1},'workspace-delete-current');
 assert(!(await postgresWorkspaceData(db,schema,technician,1)).tasks.some(t=>t.id===saved.id));
});
it('versions and validates preferences independently for every account',async()=>{
 const input={action:'preferences',version:0,preferences:{...DEFAULT_WORKSPACE,sort:'recent',pins:['chat']}};
 await writePostgresWorkspace(db,schema,technician,input,'workspace-prefs-save');
 const own=await postgresWorkspaceData(db,schema,technician,1);assert.equal(own.preferenceVersion,1);assert.equal(own.preferences.sort,'recent');assert.deepEqual(own.pinned.map(p=>p.id),['chat']);
 assert.equal((await postgresWorkspaceData(db,schema,owner,null)).preferenceVersion,0);
 await assert.rejects(()=>writePostgresWorkspace(other,schema,technician,{...input,preferences:DEFAULT_WORKSPACE},'workspace-prefs-stale'),status(409));
 await assert.rejects(()=>writePostgresWorkspace(db,schema,technician,{action:'preferences',version:1,preferences:{pins:['unknown']}},'workspace-prefs-invalid'),status(400));
});
it('serializes the open-task cap across independent connections, including reopening',async()=>{
 await db.transaction(async()=>{await db.query("SELECT set_config('repaid.workspace_actor','4',true)");for(let i=0;i<99;i++)await db.query(`INSERT INTO ${q('workspace_tasks')}(user_id,title) VALUES(4,$1)`,['Capacity '+i]);});
 const outcomes=await Promise.allSettled([
  writePostgresWorkspace(db,schema,foreign,{action:'create_task',title:'Hundredth task'},'workspace-cap-one'),
  writePostgresWorkspace(other,schema,foreign,{action:'create_task',title:'Competing task'},'workspace-cap-two'),
 ]);assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await postgresWorkspaceData(db,schema,foreign,2)).taskCount,100);
 const task=(await postgresWorkspaceData(db,schema,foreign,2)).tasks[0];
 await writePostgresWorkspace(db,schema,foreign,{action:'toggle_task',id:task.id,version:0},'workspace-cap-complete');
 await writePostgresWorkspace(db,schema,foreign,{action:'create_task',title:'Replacement task'},'workspace-cap-replacement');
 await assert.rejects(()=>writePostgresWorkspace(db,schema,foreign,{action:'toggle_task',id:task.id,version:1},'workspace-cap-reopen'));
 assert.equal((await postgresWorkspaceData(db,schema,foreign,2)).taskCount,100);
});
it('rechecks permission on replay and rejects invalid dates and account impersonation',async()=>{
 const input={action:'create_task',title:'Replay permission test'};await writePostgresWorkspace(db,schema,technician,input,'workspace-replay-deny');
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(3,'dashboard.view','deny')`);
 try{await assert.rejects(()=>writePostgresWorkspace(other,schema,technician,input,'workspace-replay-deny'),status(403));}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=3 AND perm='dashboard.view'`);}
 await assert.rejects(()=>writePostgresWorkspace(db,schema,technician,{action:'create_task',title:'Bad date',due_date:'2026-02-30'},'workspace-invalid-date'),status(400));
 await assert.rejects(()=>db.query(`INSERT INTO ${q('workspace_tasks')}(user_id,title) VALUES(3,'Missing actor')`));
 await assert.rejects(()=>db.transaction(async()=>{await db.query("SELECT set_config('repaid.workspace_actor','1',true)");await db.query(`INSERT INTO ${q('workspace_tasks')}(user_id,title) VALUES(3,'Impersonation')`);}));
 await assert.rejects(()=>db.query(`TRUNCATE ${q('workspace_tasks')}`));
 await assert.rejects(()=>db.transaction(async()=>{await db.query(`ALTER TABLE ${q('workspace_tasks')} DISABLE TRIGGER repaid_workspace_guard`);await verifyPostgresWorkspaceGuards(db,schema);}),/trigger missing or altered/);
 assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});
