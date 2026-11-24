import {it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {quarantineRestore} from '../../src/lib/db/postgres-linux-recovery';
import {PostgresRepairDelivery} from '../../src/lib/db/pg-repair-delivery';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {readPostgresDeploymentState,recordPostgresDeploymentState} from '../../src/lib/db/pg-deployment-state';

it('quarantines restored sessions, tracking links, signatures and SMS without weakening source guards',async()=>{
 const connection=process.env.REPAID_PG_TEST_URL??'',fixture=process.env.REPAID_PG_TEST_DATABASE??'';
 if(!/^repaid_test_[a-f0-9]{24}$/.test(fixture)||new URL(connection).pathname!=='/'+fixture)throw Error('Disposable native recovery database required');
 const adminUrl=new URL(connection);adminUrl.pathname='/postgres';
 const admin=createPostgresDatabase({connectionString:adminUrl.toString(),allowLocalPlaintext:true,statementTimeoutMs:120000}),name='repaid_opening_'+randomBytes(12).toString('hex'),target=new URL(connection);target.pathname='/'+name;
 let db:ReturnType<typeof createPostgresDatabase>|undefined;
 const schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(table:string)=>'"'+schema+'"."'+table+'"';
 try{
  await admin.query('CREATE DATABASE "'+name+'" TEMPLATE template0');db=createPostgresDatabase({connectionString:target.toString(),allowLocalPlaintext:true});
  await applyPostgresMigrations(db,schema,{targetVersion:1});
  await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Offline restored branch','OFF')`);
  await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','offline.owner@fixture.invalid','unused','owner',1)`);
  await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Original customer',1)`);
  await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1)`);
  await db.query(`INSERT INTO ${q('repair_statuses')}(id,name,allowed_next,customer_visible) VALUES(1,'Ready for Pickup','["Delivered"]',1)`);
  await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,security_value_enc) VALUES(1,'OFFLINE-1',1,1,1,1,'Original encrypted credential')`);
  await db.query(`INSERT INTO ${q('tracking_tokens')}(token_hash,ticket_id,expires_at) VALUES($1,1,$2)`,['a'.repeat(64),Date.now()+3600000]);
  await db.query(`INSERT INTO ${q('messages')}(id,channel,direction,body,status,user_id,branch_id) VALUES(1,'sms','out','Original queued message','queued',1,1)`);
  await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('sms_auto_send','1'),('sms_provider','smsir'),('public_base_url','https://offline.fixture.invalid')`);
  await applyPostgresMigrations(db,schema);
  const owner=randomBytes(24).toString('hex');
  await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,1,$2)`,[postgresSessionDigest(owner),new Date(Date.now()+3600000).toISOString()]);
  await new PostgresRepairDelivery(db,schema).request(owner,1,1);
  await assert.rejects(()=>quarantineRestore(db!,schema,fixture,'c'.repeat(64)),/newly owned restore/);
  assert.equal((await db.query(`SELECT token_hash FROM ${q('tracking_tokens')}`)).rowCount,2);
  const result=await quarantineRestore(db,schema,name,'c'.repeat(64));
  const quarantined=await readPostgresDeploymentState(db,schema);assert.equal(quarantined?.mode,'quarantined');assert.equal(quarantined?.database_name,name);assert.equal(quarantined?.source_sha256,'c'.repeat(64));
  assert.equal(result.sessions_invalidated,1);assert.equal(result.tracking_tokens_invalidated,2);assert.equal(result.signature_requests_expired,1);assert.equal(result.sms_reconciliation_required,1);
  assert.equal((await db.query(`SELECT token FROM ${q('sessions')}`)).rowCount,0);assert.equal((await db.query(`SELECT token_hash FROM ${q('tracking_tokens')}`)).rowCount,0);
  assert.equal(Number((await db.query(`SELECT expires_at FROM ${q('repair_delivery_requests')}`)).rows[0].expires_at),0);
  assert.equal((await db.query(`SELECT status FROM ${q('messages')}`)).rows[0].status,'unknown');
  assert.equal((await db.query(`SELECT security_value_enc FROM ${q('repair_tickets')}`)).rows[0].security_value_enc,'Original encrypted credential');
  await verifyPostgresMigrations(db,schema);
  await assert.rejects(()=>db!.query(`UPDATE ${q('repair_tickets')} SET delivery_signature='forged' WHERE id=1`));
  await assert.rejects(()=>db!.transaction(()=>recordPostgresDeploymentState(db!,schema,{mode:'active',sourceHash:'d'.repeat(64),reason:'Mismatching archive must not activate'})),/provenance/);
  await db.transaction(()=>recordPostgresDeploymentState(db!,schema,{mode:'active',sourceHash:'c'.repeat(64),reason:'Test-owned restored target promotion boundary'}));
  await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,1,$2)`,[postgresSessionDigest(owner),new Date(Date.now()+3600000).toISOString()]);
  await assert.rejects(()=>quarantineRestore(db!,schema,name,'c'.repeat(64)),/Active deployment/);
  assert.equal((await db.query(`SELECT token FROM ${q('sessions')}`)).rowCount,1,'An active target must be refused before invalidating its live sessions');
 }finally{
  await db?.close();
  try{await admin.query('DROP DATABASE IF EXISTS "'+name+'" WITH (FORCE)');}finally{await admin.close();}
 }
});
