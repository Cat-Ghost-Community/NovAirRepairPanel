import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {PostgresSettings} from '../../src/lib/db/pg-settings';
import {decryptCredential} from '../../src/lib/secrets';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native settings database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"',tokens=Array.from({length:4},()=>randomBytes(24).toString('hex')),owner=tokens[1],manager=tokens[2],staff=tokens[3],repo=new PostgresSettings(db,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected,originalKey=process.env.REPAID_ENCRYPTION_KEY;
before(async()=>{
 process.env.REPAID_ENCRYPTION_KEY=randomBytes(32).toString('hex');await applyPostgresMigrations(db,schema,{targetVersion:1});await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Settings one','SET1')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','settings.owner@fixture.invalid','unused','owner',NULL),(2,'Manager','settings.manager@fixture.invalid','unused','manager',1),(3,'Staff','settings.staff@fixture.invalid','unused','technician',1)`);
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'settings.edit','allow')`);await applyPostgresMigrations(db,schema);for(let id=1;id<=3;id++)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[id]),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();if(originalKey===undefined)delete process.env.REPAID_ENCRYPTION_KEY;else process.env.REPAID_ENCRYPTION_KEY=originalKey;}});
it('saves settings atomically and replays across connections with one redacted audit',async()=>{
 const body={values:{business_name:'Native workshop',sms_provider:'smsir',sms_api_key:'synthetic-private-key',sms_auto_send:'0'}},results=await Promise.all([repo.save(owner,body,'settings-once'),new PostgresSettings(peer,schema).save(owner,body,'settings-once')]);assert.deepEqual(results[0],results[1]);const stored=String((await db.query(`SELECT value FROM ${q('settings')} WHERE key='sms_api_key'`)).rows[0].value);assert.notEqual(stored,body.values.sms_api_key);assert.equal(decryptCredential(stored),body.values.sms_api_key);
 const audit=(await db.query(`SELECT "before","after" FROM ${q('audit_logs')} WHERE entity='settings'`)).rows;assert.equal(audit.length,1);assert(!JSON.stringify(audit).includes(body.values.sms_api_key));assert(!String((await db.query(`SELECT result_json FROM ${q('operation_receipts')} WHERE operation_key='settings-once'`)).rows[0].result_json).includes(body.values.sms_api_key));
 await repo.save(owner,{values:{sms_api_key:'',business_name:'Renamed workshop'}},'settings-blank-key');assert.equal((await db.query(`SELECT value FROM ${q('settings')} WHERE key='sms_api_key'`)).rows[0].value,stored);
 await assert.rejects(()=>repo.save(owner,{values:{business_name:'Uncommitted name',print_margin:'99'}},'settings-invalid-batch'),status(400));assert.equal((await db.query(`SELECT value FROM ${q('settings')} WHERE key='business_name'`)).rows[0].value,'Renamed workshop');
});
it('enforces current settings permission, senior SMS authority and flag administration',async()=>{
 await repo.save(manager,{values:{currency_unit:'rial'}},'settings-delegated-company');await assert.rejects(()=>repo.save(manager,{values:{sms_provider:'none'}},'settings-forbidden-gateway'),status(403));await assert.rejects(()=>repo.save(staff,{values:{business_name:'No access'}},'settings-staff-denied'),status(403));
 await repo.save(owner,{flag:'hide.prices',value:true},'settings-flag-once',true);assert.equal((await repo.flags(manager)).flags['hide.prices'],true);await assert.rejects(()=>repo.flags(staff),status(403));await assert.rejects(()=>repo.save(manager,{flag:'hide.prices',value:false},'settings-flag-denied',true),status(403));
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(1,'settings.edit','deny')`);try{await assert.rejects(()=>repo.save(owner,{values:{business_name:'Native workshop',sms_provider:'smsir',sms_api_key:'synthetic-private-key',sms_auto_send:'0'}},'settings-once'),status(403));}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=1 AND perm='settings.edit'`);}
});
