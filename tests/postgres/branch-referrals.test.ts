import {after,before,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {PostgresBranchReferrals} from '../../src/lib/db/pg-branch-referrals';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {applyPostgresMigrations,verifyPostgresMigrations,POSTGRES_SCHEMA_VERSION} from '../../src/lib/db/pg-migrations';
import {listPostgresNotifications} from '../../src/lib/db/pg-notifications';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {postgresLiveChannel} from '../../src/lib/db/pg-live-migration';
import {PostgresTeam} from '../../src/lib/db/pg-team';
import {BRANCH_REFERRAL_PERMISSION} from '../../src/lib/perms-shared';
import {postgresRepairAccess} from '../../src/lib/db/pg-repair-workflow';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database) throw Error('Disposable PostgreSQL runner required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true});
const peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true});
const schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const service=new PostgresBranchReferrals(db,schema),parallel=new PostgresBranchReferrals(peer,schema);
const [origin,destination,outsider,technician,owner,admin]=Array.from({length:6},()=>randomBytes(24).toString('hex'));
const team=new PostgresTeam(db,schema);
const status=(n:number)=>(error:unknown)=>(error as {status?:number}).status===n;
const body={ticket_number:'BR-100',destination_branch_id:2,note:'Inspect the display assembly'};

before(async()=>{
  await applyPostgresMigrations(db,schema,{targetVersion:1});
  await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Origin','OR'),(2,'Destination ۲','DST'),(3,'Unrelated','OUT')`);
  await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES
    (1,'Origin manager','origin@referral.invalid','unused','repair_manager',1),
    (2,'Destination manager','dst@referral.invalid','unused','manager',2),
    (3,'Other manager','other@referral.invalid','unused','manager',3),
    (4,'Other technician','tech@referral.invalid','unused','technician',2),
    (5,'Owner','owner@referral.invalid','unused','owner',NULL),
    (6,'Admin','admin@referral.invalid','unused','admin',2)`);
  await db.query(`INSERT INTO ${q('customers')}(id,last_name,mobile,branch_id) VALUES(1,'Private customer','09123456789',1)`);
  await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1)`);
  await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,category) VALUES
    (1,'New','open'),(2,'Waiting for Diagnosis','waiting'),(3,'Diagnosing','active'),(4,'Estimate Prepared','active')`);
  await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,created_by)
    SELECT 99+id,'BR-'||(99+id),1,1,1,id,1 FROM ${q('repair_statuses')}`);
  await applyPostgresMigrations(db,schema,{targetVersion:POSTGRES_SCHEMA_VERSION-1});
  assert.deepEqual((await applyPostgresMigrations(db,schema)).applied,[POSTGRES_SCHEMA_VERSION]);
  for(const [index,token] of [origin,destination,outsider,technician,owner,admin].entries())await session(token,index+1);
});
async function session(token:string,user:number){
  await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),user,new Date(Date.now()+3600000).toISOString()]);
}

after(async()=>{
  await peer.close();
  try { await db.query('DROP SCHEMA "'+schema+'" CASCADE'); } finally { await db.close(); }
});

it('allows only owners by default and enforces exact owner delegation, scope and revocation',async()=>{
  assert.deepEqual((await service.list(owner,null,'all',1,null)).referrals,[]);
  await assert.rejects(()=>service.list(admin,null,'all',1,null),status(403));
  await assert.rejects(()=>service.create(origin,1,body,'branch-default-manager'),status(403));
  const permission={perm:BRANCH_REFERRAL_PERMISSION,effect:'allow'};
  await assert.rejects(()=>team.setPermissions(admin,{user_id:4,perms:[permission]},'no-admin-grant'),status(403));
  await team.setPermissions(owner,{user_id:4,perms:[permission]},'owner-can-grant');
  await session(technician,4);
  assert.equal((await service.list(technician,null,'all',1,null)).branchId,2);
  await assert.rejects(()=>service.list(technician,1,'all',1,null),status(403));
  await team.setPermissions(admin,{user_id:4,perms:[]},'admin-keeps-protected-grant');
  await session(technician,4);
  assert.equal((await service.list(technician,null,'all',1,null)).branchId,2);
  await team.setPermissions(owner,{user_id:4,perms:[]},'owner-can-revoke');
  await session(technician,4);
  await assert.rejects(()=>service.list(technician,null,'all',1,null),status(403));
  for(const [id,token] of [[1,origin],[2,destination],[3,outsider]] as const){
    await team.setPermissions(owner,{user_id:id,perms:[permission]},'owner-grant-branch-'+id);
    await session(token,id);
  }
});

it('supports inter-branch handoffs through diagnosis and estimation while preserving intake ownership and status',async()=>{
 for(const [ticket,statusName] of [[101,'Waiting for Diagnosis'],[102,'Diagnosing'],[103,'Estimate Prepared']] as const){
  const {id}=await service.create(owner,null,{...body,ticket_number:'BR-'+ticket},'branch-stage-'+ticket);
  for(const [index,action] of ['accept','return','close'].entries()){
   await service.decide(owner,null,{id,version:index+1,action,note:'Owner verifies the handoff evidence'},'branch-stage-'+ticket+'-'+action);
  }
  const [record]=(await service.list(owner,null,'all',1,id)).referrals;
  assert.equal(record.ticketStatus,statusName);
  assert.deepEqual(record.events.map(event=>event.status),Array(4).fill(statusName));
  assert.equal((await db.query(`SELECT branch_id FROM ${q('repair_tickets')} WHERE id=$1`,[ticket])).rows[0].branch_id,'1');
 }
});

it('records a branch-scoped handoff with one notice, a privacy boundary and a complete return history',async()=>{
  const created=await service.create(origin,1,body,'branch-referral-create');
  assert.deepEqual(await service.create(origin,1,body,'branch-referral-create'),created);
  await assert.rejects(()=>service.create(origin,1,body,'branch-referral-duplicate'),status(409));
  await assert.rejects(()=>service.create(origin,1,{...body,destination_branch_id:1},'branch-referral-same'),status(400));
  await assert.rejects(()=>service.create(destination,2,body,'branch-referral-foreign-ticket'),status(404));
  await assert.rejects(()=>service.create(destination,null,{...body,source_branch_id:1},'branch-referral-foreign-source'),status(403));
  await assert.rejects(()=>service.create(owner,2,{...body,source_branch_id:1},'branch-referral-cross-selected'),status(403));
  assert.deepEqual((await service.list(origin,1,'all',1,null,{view:'action',search:'BR-۱۰۰'})).referrals,[]);
  assert.deepEqual((await service.list(destination,2,'inbound',1,null,{view:'action',search:'BR-۱۰۰'})).referrals.map(r=>r.id),[created.id]);
  assert.deepEqual((await service.list(destination,2,'inbound',1,null,{view:'action',search:'Destination ٢'})).referrals.map(r=>r.id),[created.id]);
  assert.deepEqual((await service.list(destination,2,'inbound',1,null,{view:'action',search:'%'})).referrals,[]);
  await assert.rejects(()=>service.list(destination,2,'inbound',1,null,{search:'BR-100\0'}),status(400));
  assert.deepEqual((await service.list(outsider,3,'all',1,created.id,{view:'all'})).referrals,[]);
  await assert.rejects(()=>service.list(technician,2,'all',1,null),status(403));
  assert.deepEqual((await service.list(outsider,3,'all',1,created.id)).referrals,[]);
  assert.deepEqual((await service.list(destination,2,'outbound',1,null)).referrals,[]);
  const [received]=(await service.list(destination,2,'inbound',1,created.id)).referrals;
  assert.equal(received.ticketId,null);
  assert.equal(received.ticketNumber,'BR-100');
  assert.equal(JSON.stringify(received).includes('09123456789'),false);
  const link='/repairs/branch-referrals?referral='+created.id;
  assert.equal((await listPostgresNotifications(db,schema,destination,2)).notifications.filter(row=>row.link===link).length,1);
  assert.equal((await listPostgresNotifications(db,schema,technician,2)).notifications.filter(row=>row.link===link).length,0);
  const accept={id:created.id,version:1,action:'accept',note:'Received safely at destination'};
  await assert.rejects(()=>service.decide(origin,1,accept,'branch-referral-wrong-side'),status(403));
  await assert.rejects(()=>service.decide(outsider,3,accept,'branch-referral-unrelated'),status(404));
  await assert.rejects(()=>service.decide(destination,2,{...accept,note:'   '},'branch-referral-no-note'),status(400));
  let markSource=()=>{};
  const sourceUpdated=new Promise<void>(resolve=>{markSource=resolve;});
  const stopListening=await peer.listen(postgresLiveChannel(schema),event=>{if(event==='repairs:1')markSource();},()=>{});
  const signal=AbortSignal.timeout(5000);
  const accepted=await (async()=>{
    try {
      const result=await service.decide(destination,2,accept,'branch-referral-accept');
      await Promise.race([sourceUpdated,new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))]);
      return result;
    } finally { stopListening(); }
  })();
  assert.deepEqual(await service.decide(destination,2,accept,'branch-referral-accept'),accepted);
  const workAtSource=()=>db.transaction(()=>postgresRepairAccess(db,schema,origin,1,100,{mutation:true,lock:true,permission:'repairs.edit'}));
  await assert.rejects(workAtSource,status(409));
  const performed={id:created.id,version:2,note:'Verified display repair in the destination'};
  await assert.rejects(()=>service.recordWork(origin,1,performed,'branch-source-work-denied'),status(403));
  const saved=await service.recordWork(destination,2,performed,'branch-destination-work');
  assert.deepEqual(await service.recordWork(destination,2,performed,'branch-destination-work'),saved);
  assert.equal((await service.list(origin,1,'all',1,created.id)).referrals[0].workNotes[0].note,performed.note);
  await assert.rejects(()=>service.decide(origin,1,{...performed,action:'withdraw'},'branch-no-withdraw-after-receipt'),status(409));
  await assert.rejects(()=>service.decide(destination,2,accept,'branch-referral-stale'),status(409));
  await service.decide(destination,2,{...accept,version:2,action:'return',note:'Display connector reseated'},'branch-referral-return');
  await assert.rejects(workAtSource,status(409));
  await assert.rejects(()=>service.recordWork(destination,2,performed,'branch-after-return-denied'),status(409));
  assert.deepEqual((await service.list(destination,2,'all',1,null,{view:'action'})).referrals,[]);
  assert.deepEqual((await service.list(origin,1,'outbound',1,null,{view:'action',search:'Destination'})).referrals.map(r=>r.id),[created.id]);
  await service.decide(origin,1,{...accept,version:3,action:'close',note:'Result reviewed by origin'},'branch-referral-close');
  assert.ok(await workAtSource());
  assert.deepEqual((await service.list(origin,1,'outbound',1,null,{view:'archive',search:'BR-100'})).referrals.map(r=>r.id),[created.id]);
  assert.deepEqual((await service.list(origin,1,'outbound',1,null,{view:'active',search:'BR-100'})).referrals,[]);
  assert.deepEqual((await service.list(destination,2,'outbound',2,created.id,{view:'active',search:'other'})).referrals.map(r=>r.id),[created.id]);
  const [closed]=(await service.list(origin,1,'outbound',1,null)).referrals;
  assert.equal(closed.ticketId,100);
  assert.deepEqual(closed.events.map(event=>[event.state,event.actor]),[
    ['pending','Origin manager'],['accepted','Destination manager'],
    ['returned','Destination manager'],['closed','Origin manager'],
  ]);
  assert.deepEqual((await db.query(`SELECT branch_id,status_id FROM ${q('repair_tickets')} WHERE id=100`)).rows[0],{branch_id:'1',status_id:'1'});
  await assert.rejects(()=>db.query(`UPDATE ${q('branch_repair_referral_events')} SET note='tampered' WHERE referral_id=$1`,[closed.id]));
  assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});

it('serializes competing responses and permits a fresh referral after rejection or withdrawal',async()=>{
  const created=await service.create(origin,1,body,'branch-referral-create-two');
  const respond={id:created.id,version:1,note:'Capacity constraints documented'};
  const race=await Promise.allSettled([
    service.decide(destination,2,{...respond,action:'reject'},'branch-referral-reject'),
    parallel.decide(destination,2,{...respond,action:'reject'},'branch-referral-reject-competing'),
  ]);
  assert.equal(race.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(race.filter(result=>result.status==='rejected'&&status(409)(result.reason)).length,1);
  const again=await service.create(origin,1,body,'branch-referral-create-three');
  await service.decide(origin,1,{...respond,id:again.id,action:'withdraw'},'branch-referral-withdraw');
  const pending=await service.create(origin,1,body,'branch-referral-create-four');
  assert.notEqual(pending.id,again.id);
  await assert.rejects(()=>db.query(`UPDATE ${q('branch_repair_referrals')} SET state='withdrawn',version=version+1 WHERE id=$1`,[pending.id]));
  assert.equal((await service.list(origin,1,'outbound',1,pending.id)).referrals[0].state,'pending');
});

it('broadcasts only committed invalidations across PostgreSQL connections and never includes record data',async()=>{
  const updates:string[]=[];
  let wake=()=>{};
  const received=new Promise<void>(resolve=>{wake=resolve;});
  const stop=await db.listen(postgresLiveChannel(schema),payload=>{updates.push(payload);wake();},()=>{});
  const event=(branch:number)=>peer.query(`INSERT INTO ${q('audit_logs')}(user_id,branch_id,action,entity,entity_id)
    VALUES(1,$1,'probe','live_verification',55)`,[branch]);
  const timeout=AbortSignal.timeout(5000);
  try {
    await assert.rejects(()=>peer.transaction(async()=>{await event(1);throw Error('rollback probe');}),/rollback probe/);
    await event(2);
    await Promise.race([received,new Promise((_,reject)=>timeout.addEventListener('abort',()=>reject(timeout.reason),{once:true}))]);
    assert.deepEqual(updates,['operations:2']);
  } finally { stop(); }
});
