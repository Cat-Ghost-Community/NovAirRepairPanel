import {after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import fs from 'node:fs';
import {POSTGRES_BASELINE} from '../../src/lib/db/pg-production-schema';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations,verifyPostgresMigrations,POSTGRES_SCHEMA_VERSION} from '../../src/lib/db/pg-migrations';
import {PARITY_FENCED_TABLES} from '../../src/lib/db/pg-application-parity-migration';
import {PostgresCustomersRepository} from '../../src/lib/db/pg-customers';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable PostgreSQL rehearsal required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schemas:string[]=[];
function namespace(){const name='repaid_integration_'+randomBytes(12).toString('hex');schemas.push(name);return name;}
const relation=(schema:string,name:string)=>'"'+schema+'"."'+name+'"';
after(async()=>{try{for(const schema of schemas)await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await db.close();}});

it('covers the frozen native application schema without enabling unported writes at version twelve',async()=>{
 const schema=namespace(),result=await applyPostgresMigrations(db,schema,{targetVersion:12});
  const native=(await db.query('SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=$1',[schema])).rows;
  for(const table of POSTGRES_BASELINE.tables){
   for(const column of table.columns)assert(native.some(c=>c.table_name===table.name&&c.column_name===column.name),table.name+'.'+column.name+' missing from native schema');
  }
  for(const name of PARITY_FENCED_TABLES){assert(result.coverage.fenced_tables.includes(name));await assert.rejects(()=>db.query('DELETE FROM '+relation(schema,name)),error=>(error as {code?:string}).code==='55000');}
  assert.equal(result.application_wide_ready,false);await applyPostgresMigrations(db,schema);assert.equal((await verifyPostgresMigrations(db,schema)).verified,true);
});

it('preserves populated warranty evidence and all eleven frozen migration identities on upgrade',async()=>{
 const schema=namespace(),q=(name:string)=>relation(schema,name);await applyPostgresMigrations(db,schema,{targetVersion:1});
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Original branch','ORIGINAL')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Original owner','owner@parity.invalid','unused','owner',1)`);
 await db.query(`INSERT INTO ${q('customers')}(id,first_name,branch_id) VALUES(701,'Historical first-name-only contact',1)`);
 await db.query(`INSERT INTO ${q('warranties')}(id,customer_id,branch_id,start_date,end_date,days,terms) VALUES(301,701,1,'2026-01-01','2026-04-01',90,'Original unmodified coverage')`);
 await applyPostgresMigrations(db,schema,{targetVersion:11});
 const before=(await db.query(`SELECT * FROM ${q('warranties')} WHERE id=301`)).rows[0],history=(await db.query(`SELECT version,checksum FROM ${q('_repaid_migrations')} ORDER BY version`)).rows;
 const frozen=JSON.parse(fs.readFileSync('tests/fixtures/postgres-m11-checksums.json','utf8')) as {checksums:string[]};assert.deepEqual(history.map(row=>row.checksum),frozen.checksums);
 const upgraded=await applyPostgresMigrations(db,schema);assert.deepEqual(upgraded.applied,Array.from({length:POSTGRES_SCHEMA_VERSION-11},(_,index)=>index+12));
 const after=(await db.query(`SELECT * FROM ${q('warranties')} WHERE id=301`)).rows[0];for(const [key,value]of Object.entries(before))assert.deepEqual(after[key],value,key);
 assert.equal(after.version,'0');assert.equal(after.deleted_at,null);assert.deepEqual((await db.query(`SELECT version,checksum FROM ${q('_repaid_migrations')} WHERE version<=11 ORDER BY version`)).rows,history);
 assert.deepEqual((await applyPostgresMigrations(db,schema)).applied,[]);
});

it('rolls a failed parity migration back without partial new tables, columns or version records',async()=>{
 const schema=namespace(),q=(name:string)=>relation(schema,name);await applyPostgresMigrations(db,schema,{targetVersion:11});const query=db.query;
 db.query=(async(text:string,values?:unknown[])=>{if(text.startsWith('CREATE TABLE '+q('workspace_tasks')))throw Error('Injected parity migration failure');return query(text,values);}) as typeof db.query;
 try{await assert.rejects(()=>applyPostgresMigrations(db,schema),/Injected parity/);}finally{db.query=query;}
 assert.equal((await db.query(`SELECT MAX(version) version FROM ${q('_repaid_migrations')}`)).rows[0].version,11);
 assert.equal((await db.query('SELECT to_regclass($1) object',[q('managed_repair_cases')])).rows[0].object,null);
 assert.equal((await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema=$1 AND table_name='warranties' AND column_name='version'",[schema])).rowCount,0);
 assert.equal((await applyPostgresMigrations(db,schema,{targetVersion:11})).replayed,true);await applyPostgresMigrations(db,schema);
});

it('supports surname-only native intake and safely binds customer-type filters',async()=>{
 const schema=namespace(),q=(name:string)=>relation(schema,name);await applyPostgresMigrations(db,schema);
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Filter branch','FILTER')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Filter owner','filter@parity.invalid','unused','owner',1)`);
 const token=randomBytes(24).toString('hex');await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,1,$2)`,['sha256:'+createHash('sha256').update(token).digest('hex'),new Date(Date.now()+3600000).toISOString()]);
 const customers=new PostgresCustomersRepository(db,schema),regular=await customers.create(token,1,{last_name:'Surname only',salutation:'ms'},'surname-only-native'),colleague=await customers.create(token,1,{last_name:'Colleague',customer_type:'colleague'},'colleague-native');
 assert.equal((await customers.get(token,1,regular.id)).first_name,null);
 assert.deepEqual((await customers.list(token,1,{type:'colleague'})).customers.map(c=>c.id),[colleague.id]);
 assert.deepEqual((await customers.list(token,1,{type:'regular'})).customers.map(c=>c.id),[regular.id]);
});
