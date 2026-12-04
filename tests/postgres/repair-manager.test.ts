import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {savePostgresWorkflow} from '../../src/lib/db/pg-repair-workflow';
import {assignPostgresRepairs,postgresAssignmentTechnicians} from '../../src/lib/db/pg-repair-assignment';
import {createPostgresRepairIntake} from '../../src/lib/db/pg-repair-intake';
import {mutatePostgresRepairWork} from '../../src/lib/db/pg-repair-work';
import {postgresRepairBoard} from '../../src/lib/db/pg-repair-read';
import {verifyPostgresRepairWorkflowGuards} from '../../src/lib/db/pg-repair-workflow-guards';
import {verifyPostgresRepairWorkGuards} from '../../src/lib/db/pg-repair-work-guards';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native repair-manager database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const tokens=Array.from({length:6},()=>randomBytes(24).toString('hex')),owner=tokens[1],repairManager=tokens[3],supervisor=tokens[5],status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
let revision=1,foreignRevision=1;
const intake=(key:string,branch=1)=>createPostgresRepairIntake(db,schema,owner,branch,{customer_id:branch,device_id:branch,problem:'Repair-manager assignment proof'},key);
const assignment=(id:number,target:number,version=0,expect:number|null=null,branch=1)=>({items:[{id,expect,version,workflow_revision:branch===1?revision:foreignRevision}],technician_id:target});
before(async()=>{
 await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Role one','RM1'),(2,'Role two','RM2')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','owner@repair-manager.invalid','unused','owner',1),(2,'Technician','technician@repair-manager.invalid','unused','technician',1),(3,'Repair Manager','manager@repair-manager.invalid','unused','repair_manager',1),(4,'Other Repair Manager','other@repair-manager.invalid','unused','repair_manager',2),(5,'Supervisor','supervisor@repair-manager.invalid','unused','technician',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'One customer',1),(2,'Two customer',2)`);
 await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,brand,model,branch_id) VALUES(1,1,'mobile','Test','Role one device',1),(2,2,'mobile','Test','Role two device',2)`);
 await db.query(`INSERT INTO ${q('branch_repair_workflows')}(branch_id,mode,revision,updated_by) VALUES(1,'legacy',1,1),(2,'legacy',1,1)`);
 await applyPostgresMigrations(db,schema,{targetVersion:16});
 const original=(await db.query(`SELECT p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname='pg_repair_assignment_update'`,[schema])).rows[0].prosrc,query=db.query;
 db.query=(async(sql:string,values?:unknown[])=>{if(sql.startsWith('CREATE OR REPLACE FUNCTION '+q('pg_repair_work_ticket_router')))throw Error('Injected repair-manager migration failure');return query(sql,values);}) as typeof db.query;
 try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected repair-manager/);}finally{db.query=query;}
 assert.equal((await db.query(`SELECT MAX(version) v FROM ${q('_repaid_migrations')}`)).rows[0].v,16);
 assert.equal((await db.query(`SELECT p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname='pg_repair_assignment_update'`,[schema])).rows[0].prosrc,original);
 await applyPostgresMigrations(db,schema);
 for(let id=1;id<=5;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
 revision=(await savePostgresWorkflow(db,schema,owner,{branch_id:1,mode:'managed',revision:1,supervisors:[5]},'role-workflow-one')).revision;
 foreignRevision=(await savePostgresWorkflow(db,schema,owner,{branch_id:2,mode:'managed',revision:1,supervisors:[]},'role-workflow-two')).revision;
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});

it('lists the repair manager as an eligible assignee without requiring an extra supervisor grant',async()=>{
 const eligible=await postgresAssignmentTechnicians(db,schema,repairManager,1);assert(eligible.technicians.some(t=>t.id===3));assert(!eligible.technicians.some(t=>t.id===4));
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('repair_workflow_supervisors')} WHERE user_id=3`)).rows[0].n,'0');
 const restricted=await postgresAssignmentTechnicians(db,schema,supervisor,1);assert(!restricted.technicians.some(t=>t.id===5));assert(restricted.technicians.some(t=>t.id===3));
 const company=await postgresAssignmentTechnicians(db,schema,owner,null);assert(company.technicians.some(t=>t.id===4));
});
it('loads bounded board previews with branch scope, current work versions and assignment visibility',async()=>{
 const local=await intake('role-board-local'),foreign=await intake('role-board-foreign',2);
 await assignPostgresRepairs(db,schema,owner,1,assignment(local.id,2),'role-board-assign');
 const board=await postgresRepairBoard(db,schema,owner,1,{view:'overview',q:'Repair-manager'});
 // Search the common problem through the API is deliberately unsupported here;
 // use the unique intake number to test exactly the board search contract.
 assert.equal(board.total,0);
 const found=await postgresRepairBoard(db,schema,owner,1,{q:local.number});
 assert.equal(found.total,1);assert.equal(found.tickets.length,1);assert.equal(found.tickets[0].id,local.id);assert.equal(found.tickets[0].work_version,0);assert(!found.tickets.some(t=>t.id===foreign.id));
 const assigned=await postgresRepairBoard(db,schema,tokens[2],1,{view:'list'});assert(assigned.tickets.some(t=>t.id===local.id));assert(assigned.tickets.every(t=>t.technician_id===2||t.technician2_id===2));
 assert(assigned.tickets.every(t=>t.balance===null));
 const hidden=await postgresRepairBoard(db,schema,tokens[2],1,{q:foreign.number});assert.equal(hidden.total,0);
 await assert.rejects(()=>postgresRepairBoard(db,schema,owner,1,{tech:'bad'}),status(400));
});
it('self-assigns once with authoritative history and performs assigned diagnosis work through the active router',async()=>{
 const ticket=await intake('role-self-intake'),body=assignment(ticket.id,3);
 const results=await Promise.all([assignPostgresRepairs(db,schema,repairManager,1,body,'role-self-assignment'),assignPostgresRepairs(peer,schema,repairManager,1,body,'role-self-assignment')]);assert.deepEqual(results[0],results[1]);assert.equal(results[0].summary.ok,1);
 const row=(await db.query(`SELECT * FROM ${q('repair_assignments')} WHERE ticket_id=$1`,[ticket.id])).rows;assert.equal(row.length,1);assert.equal(row[0].user_id,'3');assert.equal(row[0].to_user_id,'3');assert.equal(row[0].actor_name,'Repair Manager');
 const started=await mutatePostgresRepairWork(db,schema,repairManager,1,ticket.id,'start',{expected_work_version:0,version:1,workflow_revision:revision},'role-self-work-start');assert.equal(started.ok,true);
 const diagnosed=await mutatePostgresRepairWork(db,schema,repairManager,1,ticket.id,'diagnosis',{expected_work_version:started.work_version,diagnosis:'Documented repair-manager diagnosis'},'role-self-diagnosis');assert.equal(diagnosed.ok,true);
 const timer=await mutatePostgresRepairWork(db,schema,repairManager,1,ticket.id,'time.start',{expected_work_version:diagnosed.work_version},'role-self-timer-start');
 assert.equal((await db.query(`SELECT user_id FROM ${q('time_entries')} WHERE id=$1`,[timer.id])).rows[0].user_id,'3');
 const finished=await mutatePostgresRepairWork(db,schema,repairManager,1,ticket.id,'time.finish',{expected_work_version:timer.work_version,previous_entry_id:timer.id},'role-self-timer-finish');assert.equal(finished.ok,true);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${q('time_entries')} WHERE ticket_id=$1 AND ended_at IS NULL`,[ticket.id])).rows[0].n,'0');
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(3,'repairs.assign','deny')`);
 try{await assert.rejects(()=>assignPostgresRepairs(peer,schema,repairManager,1,body,'role-self-assignment'),status(403));}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=3 AND perm='repairs.assign'`);}
});
it('preserves the technician supervisor self-assignment restriction and branch boundaries',async()=>{
 const ticket=await intake('role-supervisor-intake');await assert.rejects(()=>assignPostgresRepairs(db,schema,supervisor,1,assignment(ticket.id,5),'role-supervisor-self'),status(403));
 await assert.rejects(()=>assignPostgresRepairs(db,schema,repairManager,2,assignment(ticket.id,4,0,null,2),'role-foreign-manager'),status(403));
 assert.equal((await db.query(`SELECT technician_id FROM ${q('repair_tickets')} WHERE id=$1`,[ticket.id])).rows[0].technician_id,null);
});
it('allows the owner to assign across branches and permits repair managers as helpers',async()=>{
 const abroad=await intake('role-owner-cross-branch-intake',2);assert.equal((await assignPostgresRepairs(db,schema,owner,null,assignment(abroad.id,4,0,null,2),'role-owner-cross-branch')).summary.ok,1);
 const local=await intake('role-helper-intake');assert.equal((await assignPostgresRepairs(db,schema,owner,1,{...assignment(local.id,2),helper_id:3},'role-manager-helper')).summary.ok,1);
 const row=(await db.query(`SELECT technician_id,technician2_id FROM ${q('repair_tickets')} WHERE id=$1`,[local.id])).rows[0];assert.equal(row.technician_id,'2');assert.equal(row.technician2_id,'3');
});
it('rejects a disabled assignee and detects alterations to either forward-updated guard',async()=>{
 const ticket=await intake('role-inactive-target-intake',2);await db.query(`UPDATE ${q('users')} SET is_active=0 WHERE id=4`);
 try{assert.equal((await assignPostgresRepairs(db,schema,owner,null,assignment(ticket.id,4,0,null,2),'role-inactive-target')).summary.failed,1);}finally{await db.query(`UPDATE ${q('users')} SET is_active=1 WHERE id=4`);}
 await assert.rejects(()=>db.transaction(async()=>{await db.query(`CREATE OR REPLACE FUNCTION ${q('pg_repair_assignment_update')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS 'BEGIN RETURN NEW; END'`);await verifyPostgresRepairWorkflowGuards(db,schema);}),/missing or altered/);
 await assert.rejects(()=>db.transaction(async()=>{await db.query(`CREATE OR REPLACE FUNCTION ${q('pg_repair_work_ticket_router')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS 'BEGIN RETURN NEW; END'`);await verifyPostgresRepairWorkGuards(db,schema);}),/missing or altered/);
 assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});
