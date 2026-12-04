import {after,before,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {PostgresBranchReferrals} from '../../src/lib/db/pg-branch-referrals';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {applyPostgresMigrations,verifyPostgresMigrations,POSTGRES_SCHEMA_VERSION} from '../../src/lib/db/pg-migrations';
import {listPostgresNotifications} from '../../src/lib/db/pg-notifications';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {postgresLiveChannel} from '../../src/lib/db/pg-live-migration';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database) throw Error('Disposable PostgreSQL runner required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true});
const peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true});
const schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const service=new PostgresBranchReferrals(db,schema),parallel=new PostgresBranchReferrals(peer,schema);
const [origin,destination,outsider,technician]=Array.from({length:4},()=>randomBytes(24).toString('hex'));
const status=(n:number)=>(error:unknown)=>(error as {status?:number}).status===n;
const body={ticket_number:'BR-100',destination_branch_id:2,note:'Inspect the display assembly'};

before(async()=>{
  await applyPostgresMigrations(db,schema,{targetVersion:1});
  await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Origin','OR'),(2,'Destination','DST'),(3,'Unrelated','OUT')`);
  await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES
    (1,'Origin manager','origin@referral.invalid','unused','repair_manager',1),
    (2,'Destination manager','dst@referral.invalid','unused','manager',2),
    (3,'Other manager','other@referral.invalid','unused','manager',3),
    (4,'Other technician','tech@referral.invalid','unused','technician',2)`);
  await db.query(`INSERT INTO ${q('customers')}(id,last_name,mobile,branch_id) VALUES(1,'Private customer','09123456789',1)`);
  await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1)`);
  await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,category) VALUES(1,'New','open')`);
  await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,created_by) VALUES(100,'BR-100',1,1,1,1,1)`);
  await applyPostgresMigrations(db,schema,{targetVersion:POSTGRES_SCHEMA_VERSION-1});
  assert.deepEqual((await applyPostgresMigrations(db,schema)).applied,[POSTGRES_SCHEMA_VERSION]);
  for(const [index,token] of [origin,destination,outsider,technician].entries()){
    await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(token),index+1,new Date(Date.now()+3600000).toISOString()]);
  }
});

after(async()=>{
  await peer.close();
  try { await db.query('DROP SCHEMA "'+schema+'" CASCADE'); } finally { await db.close(); }
});

it('records a branch-scoped handoff with one notice, a privacy boundary and a complete return history',async()=>{
  const created=await service.create(origin,1,body,'branch-referral-create');
  assert.deepEqual(await service.create(origin,1,body,'branch-referral-create'),created);
  await assert.rejects(()=>service.create(origin,1,body,'branch-referral-duplicate'),status(409));
  await assert.rejects(()=>service.create(origin,1,{...body,destination_branch_id:1},'branch-referral-same'),status(400));
  await assert.rejects(()=>service.create(destination,2,body,'branch-referral-foreign-ticket'),status(404));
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
  const accepted=await service.decide(destination,2,accept,'branch-referral-accept');
  assert.deepEqual(await service.decide(destination,2,accept,'branch-referral-accept'),accepted);
  await assert.rejects(()=>service.decide(destination,2,accept,'branch-referral-stale'),status(409));
  await service.decide(destination,2,{...accept,version:2,action:'return',note:'Display connector reseated'},'branch-referral-return');
  await service.decide(origin,1,{...accept,version:3,action:'close',note:'Result reviewed by origin'},'branch-referral-close');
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
