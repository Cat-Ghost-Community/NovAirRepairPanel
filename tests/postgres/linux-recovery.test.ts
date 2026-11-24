import {it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,createCipheriv,randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {createLinuxPostgresRecovery,checkLinuxPostgresRecovery,rehearseLinuxPostgresRecovery,scrubLinuxPostgresRepository} from '../../src/lib/db/postgres-linux-recovery';

it('Linux: encrypted native backup restores original database, key and immutable uploads after source changes', {skip:process.platform!=='linux',timeout:600000},async()=>{
 const connection=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
 if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(connection).pathname!=='/'+database)throw Error('Disposable native recovery database required');
 const workspace=process.env.REPAID_TEST_WORKSPACE;if(!workspace)throw Error('Explicit private test workspace required');
 const root=fs.mkdtempSync(path.join(workspace,'linux-recovery-')),state=path.join(root,'state'),objects=path.join(root,'objects'),restores=path.join(root,'restores');
 for(const directory of [state,objects,restores])fs.mkdirSync(directory,{mode:0o700});
 const repository=path.join(root,'repository'),repositoryFile=path.join(root,'repository-location'),passwordFile=path.join(root,'repository-password');
 fs.writeFileSync(repositoryFile,repository,{mode:0o600});fs.writeFileSync(passwordFile,randomBytes(32).toString('hex'),{mode:0o600});
 const schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(table:string)=>'"'+schema+'"."'+table+'"',db=createPostgresDatabase({connectionString:connection,allowLocalPlaintext:true});
 const admin=new URL(connection);admin.pathname='/postgres';const key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),encrypted=Buffer.concat([cipher.update('original private credential'),cipher.final()]);
 const credential=['v2',iv.toString('base64'),encrypted.toString('base64'),cipher.getAuthTag().toString('base64')].join('.'),bytes=Buffer.from('Original immutable uploaded document'),objectKey=createHash('sha256').update(bytes).digest('hex');
 const prefix=path.join(objects,objectKey.slice(0,2));fs.mkdirSync(prefix,{mode:0o700});const objectFile=path.join(prefix,objectKey);fs.writeFileSync(objectFile,bytes,{mode:0o600});
 const settings:Record<string,string|undefined>={REPAID_PG_URL:connection,REPAID_PG_SCHEMA:schema,REPAID_PG_ALLOW_LOCAL_PLAINTEXT:'1',REPAID_ENCRYPTION_KEY:key.toString('hex'),REPAID_OBJECT_DIR:objects,REPAID_PG_RECOVERY_STATE:state,REPAID_PG_RECOVERY_RESTORE_DIR:restores,REPAID_PG_RESTORE_ADMIN_URL:admin.toString(),REPAID_PG_RESTORE_ALLOW_SHARED_CLUSTER:'1',RESTIC_REPOSITORY_FILE:repositoryFile,RESTIC_PASSWORD_FILE:passwordFile,RESTIC_REPOSITORY:undefined,RESTIC_PASSWORD:undefined,RESTIC_PASSWORD_COMMAND:undefined};
 const previous=Object.fromEntries(Object.keys(settings).map(name=>[name,process.env[name]]));
 try{
  for(const [name,value]of Object.entries(settings))if(value===undefined)delete process.env[name];else process.env[name]=value;
  const initialized=spawnSync(process.env.REPAID_RESTIC_BIN??'restic',['init'],{env:process.env,encoding:'utf8'});assert.equal(initialized.status,0,'Native Restic must be installed and able to initialize the new isolated fixture repository');
  await applyPostgresMigrations(db,schema,{targetVersion:1});
  await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Recovery branch','REC')`);
  await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Recovery owner','recovery@fixture.invalid','unused','owner',1)`);
  await db.query(`INSERT INTO ${q('customers')}(id,last_name,branch_id) VALUES(1,'Original customer',1)`);
  await db.query(`INSERT INTO ${q('devices')}(id,customer_id,type,branch_id) VALUES(1,1,'mobile',1)`);
  await db.query(`INSERT INTO ${q('repair_statuses')}(id,name) VALUES(1,'Recovery intake')`);
  await db.query(`INSERT INTO ${q('repair_tickets')}(id,number,branch_id,customer_id,device_id,status_id,security_value_enc) VALUES(1,'RECOVERY-1',1,1,1,1,$1)`,[credential]);
  await db.query(`INSERT INTO ${q('repair_attachments')}(ticket_id,filename,mime,size,data,object_key,object_sha256,uploaded_by) VALUES(1,'original.txt','text/plain',$1,$2,$3,$3,1)`,[bytes.length,Buffer.alloc(0),objectKey]);
  await db.query(`INSERT INTO ${q('backups')}(id,filename,status) VALUES(1,'previous-private-snapshot','prepared')`);
  await db.query(`INSERT INTO ${q('backup_preparations')}(id,user_id,pid,instance_id,runtime_scope,state,created_at) VALUES('recovery-preparation',1,123,'previous-process','previous-runtime','preparing',1)`);
  await db.query(`INSERT INTO ${q('backup_downloads')}(id,user_id,backup_id,snapshot_path,bytes,sha256,expires_at,state) VALUES('old-stream',1,1,'/private/previous.dump',1,$1,1900000000000,'streaming')`,['a'.repeat(64)]);
  await db.query(`INSERT INTO ${q('messages')}(id,channel,direction,body,status,user_id,branch_id) VALUES(1,'sms','out','Original queued message','queued',1,1)`);
  await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('sms_auto_send','1'),('sms_provider','smsir'),('sms_api_key',$1)`,[credential]);
  await applyPostgresMigrations(db,schema);
  await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,1,$2)`,[randomBytes(32).toString('hex'),new Date(Date.now()+3600000).toISOString()]);
  const backup=await createLinuxPostgresRecovery();assert.equal(backup.archived,true);assert.equal(backup.database_restore_verified,false);assert.equal(backup.objects,1);assert.equal((await checkLinuxPostgresRecovery()).fresh,true);
  assert.deepEqual(fs.readdirSync(state).filter(name=>name.startsWith('set-')),[],'Successful encrypted backup removes only its generated plaintext staging set');
  const marker=fs.readFileSync(path.join(state,'latest.json'),'utf8');
  await db.query(`UPDATE ${q('customers')} SET last_name='Changed after backup' WHERE id=1`);
  fs.writeFileSync(objectFile,Buffer.alloc(bytes.length,0));await assert.rejects(()=>createLinuxPostgresRecovery(),/corrupt/);assert.equal(fs.readFileSync(path.join(state,'latest.json'),'utf8'),marker,'Failed backup cannot refresh success marker');
  fs.renameSync(objects,objects+'-lost');delete process.env.REPAID_PG_URL;delete process.env.REPAID_ENCRYPTION_KEY;
  const recovered=await rehearseLinuxPostgresRecovery(backup.snapshot);assert.equal(recovered.restored,true);assert.equal(recovered.production_activated,false);assert.equal(recovered.sessions_invalidated,1);
  assert.equal(fs.readFileSync(path.join(recovered.restore_root,objects.slice(1),objectKey.slice(0,2),objectKey),'utf8'),bytes.toString());
  const recoveredUrl=new URL(connection);recoveredUrl.pathname='/'+recovered.database;const restored=createPostgresDatabase({connectionString:recoveredUrl.toString(),allowLocalPlaintext:true});
  try{
   assert.equal((await restored.query(`SELECT last_name FROM ${q('customers')} WHERE id=1`)).rows[0].last_name,'Original customer');assert.equal((await restored.query(`SELECT count(*) n FROM ${q('sessions')}`)).rows[0].n,'0');assert.equal((await restored.query(`SELECT security_value_enc FROM ${q('repair_tickets')} WHERE id=1`)).rows[0].security_value_enc,credential);
   assert.equal((await restored.query(`SELECT state FROM ${q('backup_preparations')} WHERE id='recovery-preparation'`)).rows[0].state,'abandoned');assert.equal((await restored.query(`SELECT state FROM ${q('backup_downloads')} WHERE id='old-stream'`)).rows[0].state,'interrupted');assert.equal((await restored.query(`SELECT status FROM ${q('backups')} WHERE id=1`)).rows[0].status,'interrupted');
   const message=(await restored.query(`SELECT body,status FROM ${q('messages')} WHERE id=1`)).rows[0];assert.equal(message.body,'Original queued message');assert.equal(message.status,'unknown');assert.equal((await restored.query(`SELECT value FROM ${q('settings')} WHERE key='sms_provider'`)).rows[0].value,'none');assert.equal(recovered.sms_reconciliation_required,1);
   await assert.rejects(()=>restored.query(`UPDATE ${q('messages')} SET status='queued' WHERE id=1`),error=>(error as {code?:string}).code==='55000','Native write fences must be restored after quarantine');
  }finally{await restored.close();}
  assert.equal((await db.query(`SELECT last_name FROM ${q('customers')} WHERE id=1`)).rows[0].last_name,'Changed after backup');assert.equal((await db.query(`SELECT count(*) n FROM ${q('sessions')}`)).rows[0].n,'1');
  assert.equal((await db.query(`SELECT status FROM ${q('messages')} WHERE id=1`)).rows[0].status,'queued');assert.equal((await db.query(`SELECT state FROM ${q('backup_downloads')} WHERE id='old-stream'`)).rows[0].state,'streaming');assert.equal((await db.query(`SELECT value FROM ${q('settings')} WHERE key='sms_provider'`)).rows[0].value,'smsir');
  assert.equal(fs.existsSync(objects),false,'Restore cannot recreate or write into the source object directory');assert.deepEqual(fs.readFileSync(path.join(objects+'-lost',objectKey.slice(0,2),objectKey)),Buffer.alloc(bytes.length,0));
  assert.equal((await scrubLinuxPostgresRepository()).repository_data_verified,true);
 }finally{for(const [name,value]of Object.entries(previous))if(value===undefined)delete process.env[name];else process.env[name]=value;await db.close();}
});
