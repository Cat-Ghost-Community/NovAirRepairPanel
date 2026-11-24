import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest,loadPostgresIdentity} from '../../src/lib/db/pg-app-auth';
import {PostgresTeam} from '../../src/lib/db/pg-team';
import {operationHash} from '../../src/lib/operation-identity';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable native team database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),team=new PostgresTeam(db,schema),other=new PostgresTeam(peer,schema),q=(table:string)=>'"'+schema+'"."'+table+'"';
const tokens=Array.from({length:7},()=>randomBytes(24).toString('hex')),owner=tokens[1],secondOwner=tokens[2],admin=tokens[3],manager=tokens[4],technician=tokens[5],foreign=tokens[6],status=(code:number)=>(error:unknown)=>(error as {status?:number}).status===code;
const previousEncryption=process.env.REPAID_ENCRYPTION_KEY;
before(async()=>{
 process.env.REPAID_ENCRYPTION_KEY=randomBytes(32).toString('hex');
 await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Team one','T1'),(2,'Team two','T2')`);
 for(const [id,role,branch]of [[1,'owner',1],[2,'owner',null],[3,'admin',null],[4,'manager',1],[5,'technician',1],[6,'technician',2]] as const)await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES($1,$2,$3,'unused',$4,$5)`,[id,'Team '+id,'team'+id+'@fixture.invalid',role,branch]);
 await applyPostgresMigrations(db,schema);for(let id=1;id<=6;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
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
it('revokes employment sessions and blocks unauthorized owner edits',async()=>{
 await assert.rejects(()=>team.patch(admin,1,{name:'Unauthorized owner change'},'team-edit-owner-denied'),status(403));await team.patch(owner,5,{branch_id:2,role:'repair_manager'},'team-employment-change');assert.equal(await loadPostgresIdentity(db,schema,technician),null);
 const row=(await db.query(`SELECT branch_id,role FROM ${q('users')} WHERE id=5`)).rows[0];assert.equal(row.branch_id,'2');assert.equal(row.role,'repair_manager');
});
it('cannot concurrently deactivate both active owners',async()=>{
 const results=await Promise.allSettled([team.patch(owner,1,{is_active:false},'team-disable-owner-one'),other.patch(secondOwner,2,{is_active:false},'team-disable-owner-two')]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal((await db.query(`SELECT count(*) n FROM ${q('users')} WHERE role='owner' AND is_active=1`)).rows[0].n,'1');
});
