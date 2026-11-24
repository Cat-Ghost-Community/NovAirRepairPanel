import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {build} from 'esbuild';
import {createPostgresDatabase,type PostgresDatabase} from '../../src/lib/db/postgres';
import {bootstrapPostgresOwner,postgresOwnerInput} from '../../src/lib/db/pg-bootstrap';
import {authenticatePostgres,requirePostgresIdentity} from '../../src/lib/db/pg-app-auth';
import {postgresRelation} from '../../src/lib/db/postgres-auth';
import {verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresDeploymentOperation} from '../../scripts/postgres-deployment';
import {DEFAULT_STATUSES} from '../../src/lib/repair-status-definitions';
import {readPostgresDeploymentState,recordPostgresDeploymentState} from '../../src/lib/db/pg-deployment-state';
const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable PostgreSQL installation runner required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true,statementTimeoutMs:300000}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true,statementTimeoutMs:300000}),schemas:string[]=[],fresh=()=>{const schema='repaid_integration_'+randomBytes(12).toString('hex');schemas.push(schema);return schema;},owner={email:'first-owner@installation.invalid',password:'Private "quoted\' $` installation password',name:'مدیر نصب واقعی'},environment=(schema:string)=>({...process.env,REPAID_DATABASE_ENGINE:'postgres',REPAID_PG_URL:url,REPAID_PG_SCHEMA:schema,REPAID_PG_ALLOW_LOCAL_PLAINTEXT:'1'});
let tools='';
before(async()=>{const workspace=process.env.REPAID_TEST_WORKSPACE;if(!workspace)throw Error('Private installation test workspace required');tools=fs.mkdtempSync(path.join(workspace,'postgres-bootstrap-tools-'));await build({entryPoints:{bootstrap:'scripts/bootstrap.ts',deployment:'scripts/deployment-operations.ts'},outdir:tools,outExtension:{'.js':'.cjs'},platform:'node',target:'node24',format:'cjs',bundle:true,external:['pg-native'],tsconfig:'tsconfig.json',logLevel:'silent'});});
after(async()=>{try{for(const schema of schemas)await db.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('atomically installs an authentic PostgreSQL owner, all real workflow defaults and a branch-owned warehouse without demo records or a synthetic accounting opening',async()=>{
 const schema=fresh(),q=(name:string)=>postgresRelation(schema,name);assert.deepEqual(await postgresDeploymentOperation('inspect',[],environment(schema)),{exists:false,engine:'postgres',users:0,schema_sha256:null});
 const setup=await bootstrapPostgresOwner(db,schema,owner);assert.equal(setup.engine,'postgres');assert.equal(setup.default_statuses,DEFAULT_STATUSES.length);await verifyPostgresMigrations(db,schema);
 const activation=await readPostgresDeploymentState(db,schema);assert.equal(activation?.mode,'active');assert.equal(activation?.database_name,name);assert.equal(activation?.source_sha256,null);
 assert.equal((await db.transaction(()=>recordPostgresDeploymentState(db,schema,{mode:'active',reason:'Repeat original installation verification'}))).id,activation?.id);
 await assert.rejects(()=>db.query(`UPDATE ${q('pg_deployment_states')} SET reason='Rewritten activation history'`),/immutable/);
 await assert.rejects(()=>db.query(`DELETE FROM ${q('pg_deployment_states')}`),/immutable/);
 await assert.rejects(()=>db.query(`TRUNCATE ${q('pg_deployment_states')}`),/immutable/);
 await assert.rejects(()=>db.query(`INSERT INTO ${q('pg_deployment_states')}(mode,database_name,reason) VALUES('active','forged_database','Forged deployment identity')`),/actual database migration owner/);
 const token=await authenticatePostgres(db,schema,owner.email,owner.password),identity=await requirePostgresIdentity(db,schema,token,'settings.edit',setup.branch_id);assert.equal(identity.session.user.role,'owner');assert.equal(identity.session.user.name,owner.name);
 const statuses=(await db.query(`SELECT name,allowed_next,sort FROM ${q('repair_statuses')} ORDER BY sort`)).rows;assert.deepEqual(statuses.map(row=>row.name),DEFAULT_STATUSES.map(status=>status.name));assert.deepEqual(statuses.map(row=>JSON.parse(String(row.allowed_next))),DEFAULT_STATUSES.map(status=>status.next));assert.equal((await db.query(`SELECT branch_id FROM ${q('inventory_locations')} WHERE is_default=1`)).rows[0].branch_id,String(setup.branch_id));
 for(const table of ['customers','devices','repair_tickets','invoices','payments','accounting_opening_documents','accounting_journals'])assert.equal((await db.query(`SELECT count(*) n FROM ${q(table)}`)).rows[0].n,'0');
 const inspected=await postgresDeploymentOperation('inspect',['--integrity','--require-existing'],environment(schema));assert.equal(inspected?.exists,true);assert(inspected&&'integrity' in inspected);assert.equal(inspected.integrity,'validated_constraints_and_ledger');assert.equal(inspected?.users,1);await assert.rejects(()=>bootstrapPostgresOwner(db,schema,{...owner,password:'A different non-overwriting credential'}),/existing schema/);await authenticatePostgres(db,schema,owner.email,owner.password);
});
it('rolls schema, initial identities and every migration back on a late bootstrap failure, then permits a genuine retry',async()=>{
 const schema=fresh();const fault:PostgresDatabase={...db,query:async(...args:Parameters<PostgresDatabase['query']>)=>{if(args[0].includes('INSERT INTO')&&args[0].includes('audit_logs'))throw Error('Injected original bootstrap audit failure');return db.query(...args);}};
 await assert.rejects(()=>bootstrapPostgresOwner(fault,schema,owner),/Injected/);assert.equal((await db.query('SELECT 1 FROM pg_namespace WHERE nspname=$1',[schema])).rows.length,0);await bootstrapPostgresOwner(db,schema,owner);await verifyPostgresMigrations(db,schema);
});
it('serializes competing initializations and refuses unmanaged schemas without adopting or altering their evidence',async()=>{
 const schema=fresh(),results=await Promise.allSettled([bootstrapPostgresOwner(db,schema,owner),bootstrapPostgresOwner(peer,schema,owner)]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal((await db.query(`SELECT count(*) n FROM ${postgresRelation(schema,'users')}`)).rows[0].n,'1');
 const unmanaged=fresh();await db.query('CREATE SCHEMA "'+unmanaged+'"');await db.query('CREATE TABLE "'+unmanaged+'".original_evidence(value text)');await db.query('INSERT INTO "'+unmanaged+'".original_evidence VALUES($1)',['retained']);await assert.rejects(()=>bootstrapPostgresOwner(db,unmanaged,owner),/existing schema/);assert.deepEqual((await db.query('SELECT value FROM "'+unmanaged+'".original_evidence')).rows,[{value:'retained'}]);
});
it('bootstraps through the real private-stdin deployment command without opening historical local storage, leaking credentials or overwriting an owner on repetition',()=>{
 const schema=fresh(),data=fs.mkdtempSync(path.join(tools,'private-data-')),env={...environment(schema),REPAID_DATA_DIR:data,REPAID_ENCRYPTION_KEY:randomBytes(32).toString('hex')},input=Buffer.from(owner.email+'\0'+owner.password+'\0'+owner.name+'\0'),run=()=>spawnSync(process.execPath,[path.join(tools,'deployment.cjs'),'bootstrap'],{env,input,encoding:'utf8',timeout:90000,windowsHide:true});
 const first=run();assert.equal(first.status,0,first.stderr);assert(first.stdout.includes('PostgreSQL owner initialized'));assert(!first.stdout.includes(owner.password)&&!first.stderr.includes(owner.password));const again=run();assert.notEqual(again.status,0);assert(!again.stdout.includes(owner.password)&&!again.stderr.includes(owner.password));assert.deepEqual(fs.readdirSync(data),[]);
 const inspected=spawnSync(process.execPath,[path.join(tools,'deployment.cjs'),'inspect','--require-existing','--integrity'],{env,encoding:'utf8',timeout:90000,windowsHide:true});assert.equal(inspected.status,0,inspected.stderr);assert.equal(JSON.parse(inspected.stdout).engine,'postgres');assert.deepEqual(fs.readdirSync(data),[]);
});
it('rejects invalid credentials, missing database integrity evidence and malformed TLS options before initialization',async()=>{
 assert.throws(()=>postgresOwnerInput({...owner,email:'not-email'}));assert.throws(()=>postgresOwnerInput({...owner,password:'short'}));assert.throws(()=>postgresOwnerInput({...owner,name:'a\0b'}));const schema=fresh();await assert.rejects(()=>postgresDeploymentOperation('inspect',['--integrity'],environment(schema)),/Missing/);await assert.rejects(()=>postgresDeploymentOperation('inspect',[],{...environment(schema),REPAID_PG_ALLOW_LOCAL_PLAINTEXT:'yes'}),/configuration/);assert.equal((await db.query('SELECT 1 FROM pg_namespace WHERE nspname=$1',[schema])).rows.length,0);
});
