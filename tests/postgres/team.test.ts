import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest,loadPostgresIdentity} from '../../src/lib/db/pg-app-auth';
import {PostgresTeam} from '../../src/lib/db/pg-team';
import {operationHash} from '../../src/lib/operation-identity';
import {hasPerm} from '../../src/lib/perms-shared';
import {authorizePostgresScope} from '../../src/lib/db/postgres-auth';
import {PostgresPanelAccess} from '../../src/lib/db/pg-panel-access';
import {hasPageAccess,hasSidebarAccess} from '../../src/lib/page-permissions';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native team database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),team=new PostgresTeam(db,schema),other=new PostgresTeam(peer,schema),q=(table:string)=>'"'+schema+'"."'+table+'"';
const tokens=Array.from({length:7},()=>randomBytes(24).toString('hex')),owner=tokens[1],secondOwner=tokens[2],admin=tokens[3],manager=tokens[4],technician=tokens[5],foreign=tokens[6],status=(code:number)=>(error:unknown)=>(error as {status?:number}).status===code;
const previousEncryption=process.env.REPAID_ENCRYPTION_KEY;
before(async()=>{
 process.env.REPAID_ENCRYPTION_KEY=randomBytes(32).toString('hex');
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Team one','T1'),(2,'Team two','T2')`);
 for(const [id,role,branch]of [[1,'owner',1],[2,'owner',null],[3,'admin',null],[4,'manager',1],[5,'technician',1],[6,'technician',2]] as const)await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES($1,$2,$3,'unused',$4,$5)`,[id,'Team '+id,'team'+id+'@fixture.invalid',role,branch]);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(7,'Assigned worker','assigned@fixture.invalid','unused','technician',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Fixture customer',1)`);
 await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1)`);
 await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,category,is_open) VALUES(1,'New','open',1)`);
 await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,technician_id,created_by) VALUES(1,'TEAM-FIXTURE',1,1,1,1,7,1)`);
 await applyPostgresMigrations(db,schema);for(let id=1;id<=6;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
});
it('persists audited owner-only sidebar rules with personal exceptions and version checks',async()=>{
 const repo=new PostgresPanelAccess(db,schema);
 const role={scope:'role',subject:'technician',version:0,rules:{'/dashboard':'block','/suppliers':'allow','/repairs/assignment':'allow'}};
 await assert.rejects(()=>repo.save(admin,role,'panel-admin-denied'),status(403));
 await assert.rejects(()=>repo.read(admin,'role','technician',null),status(403));
 await assert.rejects(()=>repo.save(owner,{...role,subject:'owner'},'panel-owner-exempt'),status(400));
 await assert.rejects(()=>repo.save(owner,{...role,rules:{'/unknown':'allow'}},'panel-unknown-section'),status(400));
 const saved=await repo.save(owner,role,'panel-role-save');
 assert.deepEqual(await repo.save(owner,role,'panel-role-save'),saved);
 await assert.rejects(()=>repo.save(owner,role,'panel-role-stale'),status(409));
 const permissions=async(token:string)=>(await loadPostgresIdentity(db,schema,token))?.permissions??[];
 const defaults=await permissions(technician);
 assert.equal(hasPageAccess(defaults,'/dashboard'),false);
 assert.equal(hasSidebarAccess(defaults,'/suppliers'),true);
 assert.equal(hasPerm(defaults,'suppliers.edit'),false);
 assert.equal(hasSidebarAccess(defaults,'/repairs/assignment'),false);
 const personal={scope:'user',subject:'5',version:0,rules:{'/dashboard':'allow','/suppliers':'hide'}};
 await repo.save(owner,personal,'panel-personal-save');
 const individual=await permissions(technician);
 assert.equal(hasSidebarAccess(individual,'/dashboard'),true);
 assert.equal(hasSidebarAccess(individual,'/suppliers'),false);
 assert.equal(hasPageAccess(individual,'/suppliers'),true);
 assert.equal(hasPageAccess(individual,'/dashboard'),true);
 assert.equal(hasPageAccess(await permissions(foreign),'/dashboard'),false);
 assert.equal(hasPageAccess(await permissions(owner),'/dashboard'),true);
 assert.equal((await repo.read(owner,'role','technician',null) as {version:number}).version,1);
 const search=await repo.read(owner,'search',null,'team5@fixture.invalid') as {users:{id:number}[]};
 assert.deepEqual(search.users.map(user=>user.id),[5]);
 assert.equal((await db.query(`SELECT count(*) n FROM ${q('audit_logs')} WHERE entity='panel_access'`)).rows[0].n,'2');
 await repo.save(owner,{...role,version:1,rules:{}},'panel-role-reset');
 await repo.save(owner,{...personal,version:1,rules:{}},'panel-personal-reset');
 assert.equal(hasSidebarAccess(await permissions(technician),'/dashboard'),true);
});
it('requires reassignment before disabling or moving a single-role technician',async()=>{
 await assert.rejects(()=>team.patch(owner,7,{is_active:false},'team-disable-assigned'),status(409));
 await assert.rejects(()=>team.patch(owner,7,{branch_id:2},'team-move-assigned'),status(409));
 const worker=(await db.query(`SELECT branch_id,is_active FROM ${q('users')} WHERE id=7`)).rows[0];
 assert.deepEqual(worker,{branch_id:'1',is_active:'1'});
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();if(previousEncryption===undefined)delete process.env.REPAID_ENCRYPTION_KEY;else process.env.REPAID_ENCRYPTION_KEY=previousEncryption;}});
it('creates repair managers once with current administrator checks and redacted audit',async()=>{
 const body={name:'New repair manager',email:'new.manager@fixture.invalid',password:'private-fixture-password',role:'repair_manager',branch_id:1},created=await team.create(owner,body,'team-create-once');assert.deepEqual(await team.create(owner,body,'team-create-once'),created);
 const stored=(await db.query(`SELECT password_hash,role FROM ${q('users')} WHERE id=$1`,[created.id])).rows[0];assert.match(stored.password_hash,/^scrypt\$/);assert.equal(stored.role,'repair_manager');
 const audit=JSON.stringify((await db.query(`SELECT "after" FROM ${q('audit_logs')} WHERE entity='user' AND entity_id=$1`,[created.id])).rows);assert.ok(!audit.includes(body.password));assert.ok(!audit.includes(stored.password_hash));
 assert.notEqual((await db.query(`SELECT request_hash FROM ${q('operation_receipts')} WHERE operation='user.create' AND operation_key='team-create-once'`)).rows[0].request_hash,operationHash(body),'Receipt must not retain a fast unkeyed password verifier');
 await assert.rejects(()=>team.create(manager,{...body,email:'no@fixture.invalid'},'team-manager-denied'),status(403));await assert.rejects(()=>team.create(admin,{...body,email:'owner@fixture.invalid',role:'owner'},'team-owner-denied'),status(403));await assert.rejects(()=>team.create(owner,{...body,email:'branch@fixture.invalid',branch_id:null},'team-branch-required'),status(400));
});
it('serializes duplicate emails across connections without inserting extra accounts',async()=>{
 const body={name:'Duplicate account',email:'duplicate@fixture.invalid',password:'private-fixture-password',branch_id:1};const results=await Promise.allSettled([team.create(owner,body,'team-email-one'),other.create(secondOwner,body,'team-email-two')]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal((await db.query(`SELECT count(*) n FROM ${q('users')} WHERE email=$1`,[body.email])).rows[0].n,'1');
});
it('scopes staff reads and revokes current sessions when permissions change',async()=>{
 assert.ok((await team.choices(technician,1)).users.every(user=>user.branch_id===1));await assert.rejects(()=>team.choices(technician,2),status(403));await assert.rejects(()=>team.permissions(manager,1,6),status(404));await assert.rejects(()=>team.setPermissions(owner,{user_id:1,perms:[]},'team-self-denied'),status(403));await assert.rejects(()=>team.setPermissions(admin,{user_id:1,perms:[]},'team-admin-owner-denied'),status(403));
 await assert.rejects(()=>team.setPermissions(owner,{user_id:5,perms:[{perm:'settings.edit',effect:'allow'},{perm:'settings.edit',effect:'deny'}]},'team-duplicate-denied'),status(400));
 const body={user_id:6,perms:[{perm:'chat.view',effect:'deny'}]};await team.setPermissions(owner,body,'team-permissions-once');assert.equal(await loadPostgresIdentity(db,schema,foreign),null);assert.deepEqual(await team.setPermissions(owner,body,'team-permissions-once'),{done:true,count:1});assert.equal((await db.query(`SELECT count(*) n FROM ${q('user_permissions')} WHERE user_id=6`)).rows[0].n,'1');
});
it('keeps company-wide reassignment choices separate from the scoped staff list',async()=>{
 const scoped=await team.page(owner,1,{status:'inactive'});
 assert.deepEqual(scoped.branches.map(row=>row.id),[1]);
 assert.deepEqual(scoped.assignableBranches.map(row=>row.id).sort(),[1,2]);
 assert.equal(scoped.branchStaff.get(1),scoped.activeCount);
 assert.deepEqual((await team.page(manager,1,{})).assignableBranches,[]);
});
it('revokes employment sessions and blocks unauthorized owner edits',async()=>{
 await assert.rejects(()=>team.patch(admin,1,{name:'Unauthorized owner change'},'team-edit-owner-denied'),status(403));await team.patch(owner,5,{branch_id:2,role:'repair_manager'},'team-employment-change');assert.equal(await loadPostgresIdentity(db,schema,technician),null);
 const row=(await db.query(`SELECT branch_id,role FROM ${q('users')} WHERE id=5`)).rows[0];assert.equal(row.branch_id,'2');assert.equal(row.role,'repair_manager');
});
it('preserves owner authority and version-controls additional technician membership',async()=>{
 const original=await loadPostgresIdentity(db,schema,owner);
 assert.deepEqual(original?.session.user.roles,['owner']);
 await assert.rejects(()=>team.patch(admin,1,{roles:['owner','technician'],expected_role_revision:0},'owner-roles-forbidden'),status(403));
 await assert.rejects(()=>team.patch(secondOwner,2,{roles:['owner','technician'],expected_role_revision:0},'owner-technician-branch'),status(400));
 await assert.rejects(()=>team.patch(owner,1,{roles:['owner','admin'],expected_role_revision:0},'owner-admin-conflict'),status(400));
 const change={roles:['technician','owner'],expected_role_revision:0};
 await team.patch(owner,1,change,'owner-technician-add');
 assert.deepEqual(await team.patch(owner,1,change,'owner-technician-add'),{ok:true});
 await assert.rejects(()=>team.patch(owner,1,{roles:['owner'],expected_role_revision:0},'owner-stale-roles'),status(409));
 const identity=await loadPostgresIdentity(db,schema,owner);
 assert.deepEqual(identity?.session.user.roles,['owner','technician']);
 assert.equal((await authorizePostgresScope(db,schema,owner,'settings.edit',2)).branchId,2);
 assert.ok((await team.choices(owner,1,'technician')).users.some(user=>user.id===1));
 assert.ok(!(await team.choices(owner,2,'technician')).users.some(user=>user.id===1));
 const teamRow=(await team.page(owner,null,{})).users.find(user=>user.id===1);
 assert.deepEqual(teamRow?.roles,['owner','technician']);
 assert.equal(teamRow?.role_revision,1);
 await assert.rejects(()=>db.query(`UPDATE ${q('users')} SET additional_roles=ARRAY['technician','technician'] WHERE id=1`),{code:'23514'});
 await assert.rejects(()=>db.query(`UPDATE ${q('users')} SET branch_id=NULL WHERE id=1`),{code:'23514'});
});
it('combines staff permissions, respects personal denies, and removes access from open sessions',async()=>{
 const created=await team.create(owner,{name:'Inventory Accountant',email:'inventory.accountant@fixture.invalid',password:'private-fixture-password',roles:['inventory','accountant'],branch_id:1},'composite-staff-create');
 assert.deepEqual(created.roles,['accountant','inventory']);
 const token=randomBytes(24).toString('hex');
 await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),created.id,new Date(Date.now()+3600000).toISOString()]);
 assert.ok(hasPerm((await loadPostgresIdentity(db,schema,token))!.permissions,'inventory.manage'));
 assert.ok(hasPerm((await loadPostgresIdentity(db,schema,token))!.permissions,'invoices.edit'));
 await assert.rejects(()=>authorizePostgresScope(db,schema,token,'inventory.manage',2),status(403));
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES($1,'inventory.manage','deny')`,[created.id]);
 await assert.rejects(()=>authorizePostgresScope(db,schema,token,'inventory.manage',1),status(403));
 await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=$1`,[created.id]);
 await team.patch(owner,created.id,{roles:['accountant'],expected_role_revision:0},'composite-staff-revoke');
 assert.ok(await loadPostgresIdentity(db,schema,token));
 await assert.rejects(()=>authorizePostgresScope(db,schema,token,'inventory.manage',1),status(403));
 assert.equal((await authorizePostgresScope(db,schema,token,'invoices.edit',1)).branchId,1);
});
it('rejects concurrent stale role edits across independent pools',async()=>{
 const first={roles:['manager','technician'],expected_role_revision:0};
 const second={roles:['manager','accountant'],expected_role_revision:0};
 const results=await Promise.allSettled([
  team.patch(owner,4,first,'team-concurrent-role-first'),
  other.patch(secondOwner,4,second,'team-concurrent-role-second'),
 ]);
 assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
 assert.ok(results.some(result=>result.status==='rejected'&&status(409)(result.reason)));
 const expected=results[0].status==='fulfilled'?first.roles:second.roles;
 assert.deepEqual((await loadPostgresIdentity(db,schema,manager))?.session.user.roles,expected);
 assert.equal((await db.query(`SELECT role_revision FROM ${q('users')} WHERE id=4`)).rows[0].role_revision,'1');
});
it('cannot concurrently deactivate both active owners',async()=>{
 const results=await Promise.allSettled([team.patch(owner,1,{is_active:false},'team-disable-owner-one'),other.patch(secondOwner,2,{is_active:false},'team-disable-owner-two')]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal((await db.query(`SELECT count(*) n FROM ${q('users')} WHERE role='owner' AND is_active=1`)).rows[0].n,'1');
});
