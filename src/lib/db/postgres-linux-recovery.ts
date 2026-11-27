import {verifyPostgresRepairDeliveryGuards} from './pg-repair-delivery-guards';
import {verifyPostgresSmsGuards} from './pg-sms-guards';
import fs from 'node:fs';
import path from 'node:path';
import {hostname} from 'node:os';
import {parseEnv} from 'node:util';
import {createHash,createDecipheriv,randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {StringDecoder} from 'node:string_decoder';
import {createPostgresDatabase,type PostgresDatabase} from './postgres';
import {productionNamespace} from './pg-production-schema';
import {postgresRelation} from './postgres-auth';
import {postgresSchemaEvidence,verifyPostgresMigrations,applyPostgresMigrations} from './pg-migrations';
import {readPostgresDeploymentState,recordPostgresDeploymentState} from './pg-deployment-state';
import {verifyPostgresLedgerEvidence} from './postgres-ledger-proof';
import {normalizeRestoredPostgresLedgerConstraints} from './postgres-ledger';
import {openPrivateFile,syncPrivateDirectory} from '../private-storage';
import {requireStorageSpace} from '../storage-budget';

export class LinuxRecoveryError extends Error {}

const TAG='repaid-postgres-v1',HEX=/^[a-f0-9]{64}$/,SET=/^set-[a-f0-9]{24}$/;
type ObjectEvidence={key:string;size:number};
export type LinuxRecoveryManifest={format:1;set:string;created_at:string;schema:string;schema_version:number;server:{address:string;port:number;version:number};schema_sha256:string;dump_sha256:string;secrets_sha256:string;object_root:string;tables:{name:string;rows:string}[];objects:ObjectEvidence[]};
type Marker={format:1;snapshot:string;repository:string;set_path:string;created_at:string};
type Configuration={state:string;objects?:string;schema:string;environment:NodeJS.ProcessEnv;source?:URL;ca?:string;plain:boolean};

const backupPolicyKeys=new Set([
 'RESTIC_REPOSITORY_FILE','RESTIC_PASSWORD_FILE','REPAID_BACKUP_REQUIRE_OFFSITE','REPAID_BACKUP_RETENTION','REPAID_BACKUP_MAX_AGE_SECONDS',
 'AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','AWS_SESSION_TOKEN','AWS_REGION','AWS_DEFAULT_REGION','AWS_PROFILE','AWS_SHARED_CREDENTIALS_FILE',
 'AZURE_ACCOUNT_NAME','AZURE_ACCOUNT_KEY','AZURE_ACCOUNT_SAS','B2_ACCOUNT_ID','B2_ACCOUNT_KEY','GOOGLE_PROJECT_ID','GOOGLE_APPLICATION_CREDENTIALS',
 'RESTIC_REST_USERNAME','RESTIC_REST_PASSWORD','RCLONE_CONFIG','SSH_AUTH_SOCK',
]);

/** Repository policy cannot override managed PostgreSQL endpoints or storage paths. */
export function parseLinuxBackupPolicy(input:string){
 const values=parseEnv(input);
 for(const key of Object.keys(values))if(!backupPolicyKeys.has(key))throw new LinuxRecoveryError('Unsupported setting in private backup policy');
 for(const key of ['REPAID_BACKUP_REQUIRE_OFFSITE','REPAID_BACKUP_RETENTION']){
  if(values[key]!=null&&!['0','1'].includes(values[key]))throw new LinuxRecoveryError('Backup policy switches must be 0 or 1');
 }
 if(values.REPAID_BACKUP_MAX_AGE_SECONDS!==undefined){
  const age=Number(values.REPAID_BACKUP_MAX_AGE_SECONDS);
  if(!Number.isSafeInteger(age)||age<300||age>604800)throw new LinuxRecoveryError('Backup freshness policy must be between 300 and 604800 seconds');
 }
 return values;
}

export function linuxRecoveryPath(value:unknown):string{
 if(typeof value!=='string'||!value.startsWith('/')||value==='/'||value.endsWith('/')||value!==path.posix.normalize(value)||/[\x00-\x1f\x7f\\*?\[\]]/.test(value))throw new LinuxRecoveryError('Canonical absolute Linux path required');
 return value;
}
export function parseLinuxRecoveryManifest(value:unknown):LinuxRecoveryManifest{
 if(!value||typeof value!=='object')throw new LinuxRecoveryError('Recovery manifest required');
 const m=value as LinuxRecoveryManifest;
 if(m.format!==1||!SET.test(m.set)||!HEX.test(m.schema_sha256)||!HEX.test(m.dump_sha256)||!HEX.test(m.secrets_sha256)||!Number.isFinite(Date.parse(m.created_at)))throw new LinuxRecoveryError('Invalid recovery identity');
 productionNamespace(m.schema);linuxRecoveryPath(m.object_root);
 if(!Number.isSafeInteger(m.schema_version)||m.schema_version<18||!m.server||typeof m.server.address!=='string'||!m.server.address||!Number.isSafeInteger(m.server.port)||m.server.port<1||m.server.port>65535||!Number.isSafeInteger(m.server.version)||m.server.version<170000)throw new LinuxRecoveryError('Invalid source server or schema version evidence');
 if(!Array.isArray(m.tables)||!m.tables.length||m.tables.length>1000||!Array.isArray(m.objects)||m.objects.length>1000000)throw new LinuxRecoveryError('Invalid recovery catalog size');
 const tables=new Set<string>(),objects=new Set<string>();
 for(const row of m.tables){if(!row||typeof row.name!=='string'||!/^[_a-z][_a-z0-9]{0,62}$/.test(row.name)||typeof row.rows!=='string'||!/^\d+$/.test(row.rows)||tables.has(row.name))throw new LinuxRecoveryError('Invalid recovery table evidence');tables.add(row.name);}
 for(const object of m.objects){if(!object||typeof object.key!=='string'||!HEX.test(object.key)||!Number.isSafeInteger(object.size)||object.size<0||objects.has(object.key))throw new LinuxRecoveryError('Invalid recovery object evidence');objects.add(object.key);}
 return m;
}
export function successfulResticSnapshot(messages:unknown[],exitCode:number){
 if(exitCode!==0)throw new LinuxRecoveryError('Incomplete encrypted snapshot');
 const summaries=messages.filter((m):m is Record<string,unknown>=>!!m&&typeof m==='object'&&(m as Record<string,unknown>).message_type==='summary');
 if(messages.some(m=>!!m&&typeof m==='object'&&(m as Record<string,unknown>).message_type==='error')||summaries.length!==1||summaries[0].dry_run===true||typeof summaries[0].snapshot_id!=='string'||!HEX.test(summaries[0].snapshot_id))throw new LinuxRecoveryError('Encrypted snapshot completion evidence missing');
 return summaries[0].snapshot_id;
}
export function checkLinuxRecoveryAge(created:string,maxAge:number,now=Date.now()){
 const time=Date.parse(created);
 if(!Number.isFinite(time)||!Number.isSafeInteger(maxAge)||maxAge<60||maxAge>604800||time>now+300000||now-time>maxAge*1000)throw new LinuxRecoveryError('Recovery point missing, future-dated or stale');
}
export function verifyLinuxRecoveryCredential(payload:string,key:string){
 if(!payload.startsWith('v2.'))return;
 try{
  if(!/^[a-f0-9]{64}$/i.test(key)||payload.length>1048576)throw new LinuxRecoveryError();
  const parts=payload.split('.');if(parts.length!==4)throw new LinuxRecoveryError();
  const iv=Buffer.from(parts[1],'base64'),tag=Buffer.from(parts[3],'base64');if(iv.length!==12||tag.length!==16)throw new LinuxRecoveryError();
  const decipher=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);decipher.setAuthTag(tag);decipher.update(Buffer.from(parts[2],'base64'));decipher.final();
 }catch{throw new LinuxRecoveryError('Original application encryption key does not authenticate stored credentials');}
}
function disjoint(a:string,b:string){return a!==b&&!a.startsWith(b+'/')&&!b.startsWith(a+'/');}
function ordinary(filename:string,kind:'file'|'directory',privateMode=false){
 linuxRecoveryPath(filename);let prefix='';
 for(const component of filename.slice(1).split('/')){prefix+='/'+component;const stat=fs.lstatSync(prefix);if(stat.isSymbolicLink())throw new LinuxRecoveryError('Symlinked recovery path refused');}
 const stat=fs.lstatSync(filename);
 if(kind==='file'?!stat.isFile():!stat.isDirectory())throw new LinuxRecoveryError('Ordinary recovery path required');
 if(privateMode&&((stat.mode&0o077)!==0||stat.uid!==process.getuid?.()))throw new LinuxRecoveryError('Recovery storage must be private and owned by the service identity');
 return stat;
}
function privateInput(filename:string){
 const stat=ordinary(filename,'file');
 // Root-owned systemd environment/key files may be readable by the service group.
 if((stat.mode&0o037)!==0||![0,process.getuid?.()].includes(stat.uid)||stat.size===0)throw new LinuxRecoveryError('Private recovery credential file required');
 return filename;
}
function url(value:string|undefined){
 let parsed:URL;try{parsed=new URL(value??'');}catch{throw new LinuxRecoveryError('Explicit PostgreSQL recovery connection required');}
 if(!['postgres:','postgresql:'].includes(parsed.protocol)||!parsed.hostname||!parsed.username||!parsed.pathname.slice(1)||parsed.search||parsed.hash)throw new LinuxRecoveryError('PostgreSQL recovery URL must not contain overrides');
 return parsed;
}
function configuration(sourceRequired=false,postgresRequired=sourceRequired):Configuration{
 if(process.platform!=='linux')throw new LinuxRecoveryError('Production recovery commands run exclusively on Linux');
 const state=linuxRecoveryPath(process.env.REPAID_PG_RECOVERY_STATE);ordinary(state,'directory',true);
 const schema=process.env.REPAID_PG_SCHEMA??'repaid';productionNamespace(schema);
 const policy=process.env.REPAID_PG_BACKUP_POLICY?linuxRecoveryPath(process.env.REPAID_PG_BACKUP_POLICY):undefined;
 const policyExists=policy&&fs.lstatSync(policy,{throwIfNoEntry:false});
 const environment:NodeJS.ProcessEnv={...process.env,...(policyExists?parseLinuxBackupPolicy(fs.readFileSync(privateInput(policy),'utf8')):{}),RESTIC_CACHE_DIR:path.join(state,'cache')};
 if(environment.RESTIC_PASSWORD||environment.RESTIC_PASSWORD_COMMAND||environment.RESTIC_REPOSITORY)throw new LinuxRecoveryError('Use private Restic repository/password files exclusively');
 privateInput(linuxRecoveryPath(environment.RESTIC_REPOSITORY_FILE));privateInput(linuxRecoveryPath(environment.RESTIC_PASSWORD_FILE));
 const repository=fs.readFileSync(environment.RESTIC_REPOSITORY_FILE!,'utf8').trim();
 if(!repository.startsWith('/')&&!/^(s3|sftp|rest|azure|gs|b2|rclone|swift):/.test(repository))throw new LinuxRecoveryError('Explicit absolute or remote repository required');
 if(environment.REPAID_BACKUP_REQUIRE_OFFSITE==='1'&&repository.startsWith('/'))throw new LinuxRecoveryError('Backup policy requires a remote encrypted Restic repository');
 if(repository.startsWith('/')&&!disjoint(state,linuxRecoveryPath(repository)))throw new LinuxRecoveryError('Encrypted repository must be separate from recovery work');
 let objects:string|undefined;
 if(sourceRequired||process.env.REPAID_OBJECT_DIR){objects=linuxRecoveryPath(process.env.REPAID_OBJECT_DIR);if(sourceRequired)ordinary(objects,'directory');if(!disjoint(state,objects)||repository.startsWith('/')&&!disjoint(objects,repository))throw new LinuxRecoveryError('Recovery/object/repository directories must be separate');}
 const plain=process.env.REPAID_PG_ALLOW_LOCAL_PLAINTEXT==='1';
 if(process.env.REPAID_PG_ALLOW_LOCAL_PLAINTEXT&&!['0','1'].includes(process.env.REPAID_PG_ALLOW_LOCAL_PLAINTEXT))throw new LinuxRecoveryError('Invalid recovery transport configuration');
 const ca=process.env.REPAID_PG_CA_FILE;if(postgresRequired&&!plain){if(!ca)throw new LinuxRecoveryError('Explicit PostgreSQL trusted CA file required');const trust=ordinary(linuxRecoveryPath(ca),'file');if((trust.mode&0o022)!==0||![0,process.getuid?.()].includes(trust.uid))throw new LinuxRecoveryError('PostgreSQL trusted CA file must not be writable by other users');}
 return {state,objects,schema,environment,plain,ca,source:sourceRequired?url(process.env.REPAID_PG_URL):undefined};
}
function database(c:Configuration,connection:URL){return createPostgresDatabase({connectionString:connection.toString(),allowLocalPlaintext:c.plain,caFile:c.ca,maxConnections:1,statementTimeoutMs:300000,idleTransactionTimeoutMs:300000});}
export function postgresRecoveryToolEnvironment(base:Record<string,string|undefined>,connection:URL,plain:boolean,ca?:string):NodeJS.ProcessEnv{
 const local=['127.0.0.1','localhost','[::1]'].includes(connection.hostname);
 if(plain&&!local)throw new LinuxRecoveryError('Plaintext recovery connections require loopback');
 // libpq service/options/database overrides must not redirect the backup or its restore.
 const environment=Object.fromEntries(Object.entries(base).filter(([key])=>!key.startsWith('PG')&&!key.startsWith('REPAID_')));
 return {...environment,NODE_ENV:'production',PGHOST:connection.hostname.replace(/^\[|\]$/g,''),PGPORT:connection.port||'5432',PGUSER:decodeURIComponent(connection.username),PGPASSWORD:decodeURIComponent(connection.password),PGDATABASE:decodeURIComponent(connection.pathname.slice(1)),PGCONNECT_TIMEOUT:'10',PGSSLMODE:plain?'disable':'verify-full',...(ca?{PGSSLROOTCERT:ca}:{}),PGAPPNAME:'repaid-linux-recovery',PGOPTIONS:'-c statement_timeout=0 -c lock_timeout=10000 -c timezone=UTC'};
}
function tool(name:'restic'|'pg_dump'|'pg_restore'){
 const setting=process.env[name==='restic'?'REPAID_RESTIC_BIN':name==='pg_dump'?'REPAID_PG_DUMP_BIN':'REPAID_PG_RESTORE_BIN'];
 if(!setting)return name;
 linuxRecoveryPath(setting);if(!fs.statSync(setting).isFile())throw new LinuxRecoveryError('Recovery executable unavailable');return setting;
}
async function command(name:'restic'|'pg_dump'|'pg_restore',args:string[],environment:NodeJS.ProcessEnv,options:{jsonLines?:boolean;hash?:boolean;limit?:number}={}){
 const messages:unknown[]=[],hash=createHash('sha256'),decoder=new StringDecoder('utf8');let output='',bytes=0,parseError=false,interrupted=false;
 const child=spawn(tool(name),args,{env:environment,stdio:['ignore','pipe','pipe']});
 // Never forward tool diagnostics: database URLs, repository credentials and customer filenames may occur there.
 child.stderr.resume();
 let forced:ReturnType<typeof setTimeout>|undefined;
 const terminate=()=>{interrupted=true;child.kill('SIGTERM');if(!forced){forced=setTimeout(()=>child.kill('SIGKILL'),10000);forced.unref();}};
 const timer=setTimeout(terminate,3600000);timer.unref();
 process.once('SIGTERM',terminate);process.once('SIGINT',terminate);
 if(options.jsonLines){const lines=createInterface({input:child.stdout});lines.on('line',line=>{if(line.length>1048576){parseError=true;terminate();return;}try{const message=JSON.parse(line);if(message.message_type==='summary'||message.message_type==='error')messages.push(message);if(messages.length>1000){parseError=true;terminate();}}catch{parseError=true;terminate();}});}
 else child.stdout.on('data',(chunk:Buffer)=>{if(options.hash)hash.update(chunk);else{bytes+=chunk.length;if(bytes>(options.limit??1048576)){parseError=true;terminate();}else output+=decoder.write(chunk);}});
 try{
  const code=await new Promise<number>((resolve,reject)=>{child.once('error',()=>reject(new LinuxRecoveryError(name+' could not start')));child.once('close',code=>resolve(code??-1));});
  const operation=name==='restic'?'restic '+(args.find(value=>['cat','dump','backup','restore','check'].includes(value))??'command'):name;
  if(parseError)throw new LinuxRecoveryError(operation+' returned invalid completion evidence');
  if(interrupted)throw new LinuxRecoveryError(operation+' interrupted or timed out; recovery not verified');
  if(code!==0)throw new LinuxRecoveryError(operation+' failed (exit '+code+'); recovery not verified');
  output+=decoder.end();
  return {code,output,messages,sha256:hash.digest('hex')};
 }finally{clearTimeout(timer);if(forced)clearTimeout(forced);process.removeListener('SIGTERM',terminate);process.removeListener('SIGINT',terminate);}
}
async function restic(c:Configuration,args:string[],options:Parameters<typeof command>[3]={}){return command('restic',args,{...Object.fromEntries(Object.entries(c.environment).filter(([key])=>!key.startsWith('REPAID_')&&!key.startsWith('PG'))),NODE_ENV:c.environment.NODE_ENV},options);}
function save(filename:string,value:unknown){const fd=openPrivateFile(filename);try{fs.writeFileSync(fd,JSON.stringify(value));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}syncPrivateDirectory(path.dirname(filename));}
async function hashFile(filename:string){ordinary(filename,'file');const hash=createHash('sha256');for await(const bytes of fs.createReadStream(filename))hash.update(bytes);return hash.digest('hex');}
function jsonFile(filename:string){const stat=ordinary(filename,'file');if(stat.size>268435456)throw new LinuxRecoveryError('Recovery metadata exceeds supported capacity');return JSON.parse(fs.readFileSync(filename,'utf8'));}
async function locked<T>(c:Configuration,work:()=>Promise<T>){
 const lock=path.join(c.state,'.lock');fs.mkdirSync(lock,{mode:0o700});
 try{save(path.join(lock,'owner.json'),{pid:process.pid,started_at:new Date().toISOString()});return await work();}
 finally{fs.unlinkSync(path.join(lock,'owner.json'));fs.rmdirSync(lock);}
}
async function catalog(db:PostgresDatabase,schema:string){
 const tables=(await db.query<{tablename:string}>('SELECT tablename FROM pg_tables WHERE schemaname=$1 ORDER BY tablename',[schema])).rows;
 if(!tables.length||tables.length>1000)throw new LinuxRecoveryError('Application table catalog missing or too large');
 const counts:{name:string;rows:string}[]=[];
 for(const table of tables)counts.push({name:table.tablename,rows:String((await db.query(`SELECT count(*) n FROM ${postgresRelation(schema,table.tablename)}`)).rows[0].n)});
 return counts;
}
async function objectCatalog(db:PostgresDatabase,schema:string){
 const objects=new Map<string,ObjectEvidence>();
 for(const table of ['repair_attachments','chat_attachments']){
  let after='0';
  for(;;){const rows=(await db.query(`SELECT id,object_key,object_sha256,size FROM ${postgresRelation(schema,table)} WHERE id>$1 AND object_key IS NOT NULL ORDER BY id LIMIT 1000`,[after])).rows;if(!rows.length)break;
   for(const row of rows){const key=String(row.object_key),size=Number(row.size);if(!HEX.test(key)||key!==row.object_sha256||!Number.isSafeInteger(size)||size<0||objects.has(key)&&objects.get(key)!.size!==size)throw new LinuxRecoveryError('Invalid source object evidence');objects.set(key,{key,size});after=String(row.id);if(objects.size>1000000)throw new LinuxRecoveryError('Object recovery catalog exceeds supported capacity');}
  }
 }
 return [...objects.values()].sort((a,b)=>a.key.localeCompare(b.key));
}
async function verifyEncryption(db:PostgresDatabase,schema:string,key:string){
 let after='0';
 for(;;){const rows=(await db.query(`SELECT id,security_value_enc FROM ${postgresRelation(schema,'repair_tickets')} WHERE id>$1 AND security_value_enc LIKE 'v2.%' ORDER BY id LIMIT 1000`,[after])).rows;if(!rows.length)break;for(const row of rows){verifyLinuxRecoveryCredential(String(row.security_value_enc),key);after=String(row.id);}}
 const settings=await db.query(`SELECT value FROM ${postgresRelation(schema,'settings')} WHERE key='sms_api_key'`);for(const row of settings.rows)verifyLinuxRecoveryCredential(String(row.value),key);
 for(const [table,field] of [['account_totp','secret'],['account_totp','pending_secret'],['notification_push_subscriptions','subscription']] as const){
  const relation=postgresRelation(schema,table);
  if(!(await db.query('SELECT to_regclass($1) name',[relation])).rows[0]?.name)continue;
  const rows=(await db.query(`SELECT to_jsonb(source_row)->>$1 value FROM ${relation} source_row WHERE to_jsonb(source_row)->>$1 IS NOT NULL`,[field])).rows;
  for(const row of rows)verifyLinuxRecoveryCredential(String(row.value),key);
 }
}
export async function verifyLinuxRecoveryObjects(root:string,objects:ObjectEvidence[]){
 ordinary(root,'directory');
 for(const object of objects)if(!HEX.test(object.key)||!Number.isSafeInteger(object.size)||object.size<0)throw new LinuxRecoveryError('Invalid recovery object evidence');
 for(const object of objects){const filename=path.join(root,object.key.slice(0,2),object.key),stat=ordinary(filename,'file');if(stat.size!==object.size||await hashFile(filename)!==object.key)throw new LinuxRecoveryError('Recovery object missing or corrupt');}
 return objects.length;
}
async function repositoryId(c:Configuration){const value=JSON.parse((await restic(c,['cat','config'])).output);if(typeof value.id!=='string'||!HEX.test(value.id))throw new LinuxRecoveryError('Encrypted repository identity unavailable');return value.id as string;}
function readMarker(c:Configuration){const m=jsonFile(path.join(c.state,'latest.json')) as Marker;if(m.format!==1||!HEX.test(m.snapshot)||!HEX.test(m.repository)||!SET.test(path.posix.basename(linuxRecoveryPath(m.set_path))))throw new LinuxRecoveryError('Invalid recovery completion marker');return m;}
async function snapshotManifest(c:Configuration,snapshot:string){
 if(!HEX.test(snapshot))throw new LinuxRecoveryError('Explicit full encrypted snapshot ID required');
 const info=JSON.parse((await restic(c,['cat','snapshot',snapshot])).output) as {paths:string[];tags:string[]};
 if(!Array.isArray(info.tags)||!info.tags.includes(TAG)||!Array.isArray(info.paths)||info.paths.length!==2)throw new LinuxRecoveryError('Snapshot is not an application recovery set');
 const setPaths=info.paths.filter(p=>typeof p==='string'&&SET.test(path.posix.basename(p)));if(setPaths.length!==1)throw new LinuxRecoveryError('Ambiguous recovery set path');const setPath=linuxRecoveryPath(setPaths[0]);
 const text=(await restic(c,['dump',snapshot,setPath+'/manifest.json'],{limit:268435456})).output,m=parseLinuxRecoveryManifest(JSON.parse(text));
 if(path.posix.basename(setPath)!==m.set||!info.paths.includes(m.object_root)||!disjoint(setPath,m.object_root))throw new LinuxRecoveryError('Snapshot paths differ from recovery manifest');
 return {manifest:m,setPath};
}
async function verifyRestoreCluster(c:Configuration,connection:URL,manifest:LinuxRecoveryManifest){
 const admin=database(c,connection);
 try{const server=(await admin.query<{address:string;port:number}>('SELECT inet_server_addr()::text address,inet_server_port() port')).rows[0];
  const configured=process.env.REPAID_PG_URL?url(process.env.REPAID_PG_URL):undefined,local=(value:string)=>['127.0.0.1','localhost','[::1]','::1'].includes(value);
  // After promotion the two managed clusters exchange source/restore duties.
  // Compare the current source endpoint, not the historical archive's port.
  const same=configured&&local(configured.hostname)&&local(server.address)?Number(configured.port||5432)===server.port:server.address===manifest.server.address&&server.port===manifest.server.port;
  if(same&&process.env.REPAID_PG_RESTORE_ALLOW_SHARED_CLUSTER!=='1')throw new LinuxRecoveryError('Restore drill requires a separate PostgreSQL cluster; shared-cluster tests require explicit configuration');
 }finally{await admin.close();}
}
export async function quarantineRestore(db:PostgresDatabase,schema:string,name:string,sourceHash:string){
 if(!/^[a-f0-9]{64}$/.test(sourceHash))throw new LinuxRecoveryError('Verified recovery dump digest required');
 if(!/^repaid_opening_[a-f0-9]{24}$/.test(name)||String((await db.query('SELECT current_database() name')).rows[0].name)!==name)throw new LinuxRecoveryError('Recovery quarantine requires the newly owned restore database');
 const q=(table:string)=>postgresRelation(schema,table),before=(await postgresSchemaEvidence(db,schema)).digest;
 return db.transaction(async()=>{
  const hasDeploymentState=Boolean((await db.query('SELECT 1 FROM information_schema.tables WHERE table_schema=$1 AND table_name=$2',[schema,'pg_deployment_states'])).rowCount);
  if(hasDeploymentState){const previous=await readPostgresDeploymentState(db,schema);if(previous?.mode==='active'&&previous.database_name===name)throw new LinuxRecoveryError('Active deployment cannot be reused as an offline restore copy');}
  // Only these exact unported write fences are suspended, transactionally, on
  // the new offline copy. Source guards, foreign keys and history stay intact.
  // A future native port must extend this recovery protocol, never bypass its
  // new domain guards automatically. Failure rolls back both data and DDL.
  await verifyPostgresSmsGuards(db,schema);
  await verifyPostgresRepairDeliveryGuards(db,schema);
  const tables=['backup_preparations','backup_downloads','backups','messages','_repaid_recovery_activation'];
  const guards=(await db.query(`SELECT c.relname,t.tgenabled,p.proname,pn.nspname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname=ANY($2::text[]) AND t.tgname='repaid_unported_write' AND NOT t.tgisinternal`,[schema,tables])).rows;
  if(guards.length!==tables.length||guards.some(row=>row.tgenabled!=='O'||row.proname!=='repaid_unported_write_fence'||row.nspname!==schema))throw new LinuxRecoveryError('Recovery quarantine guard protocol requires review for this schema');
  for(const table of tables)await db.query('ALTER TABLE '+q(table)+' DISABLE TRIGGER repaid_unported_write');
  const sessions=(await db.query('DELETE FROM '+q('sessions'))).rowCount??0;
  const preparations=(await db.query(`UPDATE ${q('backup_preparations')} SET state='abandoned' WHERE state='preparing'`)).rowCount??0;
  await db.query(`UPDATE ${q('backups')} b SET status=CASE WHEN EXISTS(SELECT 1 FROM ${q('backup_downloads')} d WHERE d.backup_id=b.id AND d.state='streaming') THEN 'interrupted' ELSE 'expired' END WHERE EXISTS(SELECT 1 FROM ${q('backup_downloads')} d WHERE d.backup_id=b.id AND d.state IN ('prepared','streaming'))`);
  const downloads=(await db.query(`UPDATE ${q('backup_downloads')} SET state=CASE WHEN state='streaming' THEN 'interrupted' ELSE 'expired' END WHERE state IN ('prepared','streaming')`)).rowCount??0;
  let recoveryJobs=0;
  if((await db.query(`SELECT 1 FROM information_schema.tables WHERE table_schema=$1 AND table_name='pg_recovery_jobs'`,[schema])).rowCount){
   await db.query(`SELECT set_config('repaid.recovery_restore','quarantine',true)`);
   recoveryJobs=(await db.query(`UPDATE ${q('pg_recovery_jobs')} SET state='reviewed',operator_reference='Restored private rehearsal; external execution disabled',finished_at=$1 WHERE state IN ('queued','running','needs_review')`,[new Date().toISOString()])).rowCount??0;
  }
  await db.query(`INSERT INTO ${q('settings')}(key,value) VALUES('sms_auto_send','0'),('sms_provider','none') ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`);
  await db.query("SELECT set_config('repaid.delivery_action','recovery',true),set_config('repaid.tracking_action','recovery',true)");
  const trackingTokens=(await db.query('DELETE FROM '+q('tracking_tokens'))).rowCount??0;
  const signatures=(await db.query(`UPDATE ${q('repair_delivery_requests')} SET expires_at=0 WHERE fulfilled_at IS NULL AND expires_at>0`)).rowCount??0;
  await db.query("SELECT set_config('repaid.sms_action','recovery',true)");
  const sms=(await db.query(`UPDATE ${q('messages')} SET status='unknown',processing_at=NULL,dispatch_claim=NULL,last_error='Restored backup: reconcile provider evidence before any resend' WHERE channel='sms' AND direction='out' AND status IN ('queued','sending','failed')`)).rowCount??0;
  await db.query(`INSERT INTO ${q('_repaid_recovery_activation')}(source_sha256,created_at,operator_reference,reason,sessions_invalidated,downloads_invalidated,preparations_abandoned) VALUES($1,$2,current_user,$3,$4,$5,$6)`,[sourceHash,new Date().toISOString(),'Offline Linux restore drill; external operations quarantined; production not activated; tracking tokens invalidated: '+trackingTokens,sessions,downloads,preparations]);
  if(hasDeploymentState)await recordPostgresDeploymentState(db,schema,{mode:'quarantined',sourceHash,reason:'Verified restored copy; external operations quarantined; production not activated'});
  for(const table of tables)await db.query('ALTER TABLE '+q(table)+' ENABLE TRIGGER repaid_unported_write');
  if((await postgresSchemaEvidence(db,schema)).digest!==before)throw new LinuxRecoveryError('Recovery quarantine changed installed guards');
  return {sessions_invalidated:sessions,downloads_invalidated:downloads,preparations_abandoned:preparations,recovery_jobs_quarantined:recoveryJobs,signature_requests_expired:signatures,tracking_tokens_invalidated:trackingTokens,sms_reconciliation_required:sms,sms_gateway_disabled:true};
 });
}

/** Consistent logical recovery point. Files are published immutably before DB
 * references; no object garbage collection or repository pruning is performed. */
export async function createLinuxPostgresRecovery(){
 const c=configuration(true);
 return locked(c,async()=>{
  const id='set-'+randomBytes(12).toString('hex'),setPath=path.join(c.state,id);fs.mkdirSync(setPath,{mode:0o700});
  const dump=path.join(setPath,'database.dump'),fd=openPrivateFile(dump);fs.closeSync(fd);
  const encryption=process.env.REPAID_ENCRYPTION_KEY;if(!encryption||!/^[a-f0-9]{64}$/i.test(encryption))throw new LinuxRecoveryError('Original application encryption key required for recoverability');
  if(process.env.REPAID_BACKUP_KEY&&!/^[a-f0-9]{64}$/i.test(process.env.REPAID_BACKUP_KEY))throw new LinuxRecoveryError('Invalid original encrypted-backup key');
  save(path.join(setPath,'application-secrets.json'),{format:1,REPAID_ENCRYPTION_KEY:encryption,...(process.env.REPAID_BACKUP_KEY?{REPAID_BACKUP_KEY:process.env.REPAID_BACKUP_KEY}:{})});
  const repository=await repositoryId(c),db=database(c,c.source!);let manifest:LinuxRecoveryManifest;
  const created_at=new Date().toISOString();
  try{const evidence=await db.transaction(async()=>{
   await db.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,19204320))',[c.schema]);
   const migration=await verifyPostgresMigrations(db,c.schema),server=(await db.query<{address:string;port:number;version:number}>("SELECT inet_server_addr()::text address,inet_server_port() port,current_setting('server_version_num')::integer version")).rows[0];
   const ledger=await verifyPostgresLedgerEvidence(db,c.schema);if(!ledger.valid)throw new LinuxRecoveryError('Source ledger verification failed');await verifyEncryption(db,c.schema,encryption);
   const snapshot=String((await db.query('SELECT pg_export_snapshot() snapshot')).rows[0].snapshot);
   if(!/^[A-Fa-f0-9]+-[A-Fa-f0-9]+-\d+$/.test(snapshot))throw new LinuxRecoveryError('Invalid exported PostgreSQL snapshot');
   const tables=await catalog(db,c.schema),objects=await objectCatalog(db,c.schema),schemaEvidence=await postgresSchemaEvidence(db,c.schema);
   const required=(await db.query('SELECT COALESCE(SUM(pg_total_relation_size(c.oid)),0)::text bytes FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind=$2',[c.schema,'r'])).rows[0].bytes;
   requireStorageSpace(c.state,BigInt(required));
   // pg_dump may take longer than idle transaction limits. Keep only this
   // read-only exported snapshot alive, without changing server-wide settings.
   let pending=Promise.resolve(),heartbeatError:unknown;
   const timer=setInterval(()=>{pending=pending.then(async()=>{try{await db.query('SELECT 1');}catch(error){heartbeatError=error;}});},30000);
   try{await command('pg_dump',['--no-password','--format=custom','--no-owner','--no-privileges','--strict-names','--schema='+c.schema,'--snapshot='+snapshot,'--file='+dump],postgresRecoveryToolEnvironment(c.environment,c.source!,c.plain,c.ca));}
   finally{clearInterval(timer);await pending;}
   if(heartbeatError)throw heartbeatError;
   const handle=fs.openSync(dump,'r+');try{fs.fsyncSync(handle);}finally{fs.closeSync(handle);}
   return {tables,objects,schema_sha256:schemaEvidence.digest,schema_version:migration.version,server};
  },{isolation:'repeatable read',readOnly:true});manifest={format:1,set:id,created_at,schema:c.schema,...evidence,dump_sha256:await hashFile(dump),secrets_sha256:await hashFile(path.join(setPath,'application-secrets.json')),object_root:c.objects!};}finally{await db.close();}
  await verifyLinuxRecoveryObjects(c.objects!,manifest.objects);save(path.join(setPath,'manifest.json'),manifest);
  const result=await restic(c,['--json','backup','--tag',TAG,'--tag',id,'--exclude',c.objects!+'/.upload-*','--',setPath,c.objects!],{jsonLines:true}),snapshot=successfulResticSnapshot(result.messages,result.code);
  const archived=await snapshotManifest(c,snapshot);if(JSON.stringify(archived.manifest)!==JSON.stringify(manifest))throw new LinuxRecoveryError('Archived recovery manifest differs');
  for(const [name,expected]of [['database.dump',manifest.dump_sha256],['application-secrets.json',manifest.secrets_sha256]])if((await restic(c,['dump',snapshot,setPath+'/'+name],{hash:true})).sha256!==expected)throw new LinuxRecoveryError('Archived recovery bytes differ');
  // Remove only our three known plaintext files after their encrypted copy was
  // read back. Failed runs remain private for operator diagnosis, never success.
  for(const name of ['database.dump','application-secrets.json','manifest.json'])fs.unlinkSync(path.join(setPath,name));fs.rmdirSync(setPath);syncPrivateDirectory(c.state);
  const marker:Marker={format:1,snapshot,repository,set_path:setPath,created_at:manifest.created_at},temporary=path.join(c.state,'latest-'+randomBytes(12).toString('hex')+'.json');save(temporary,marker);
  const latest=path.join(c.state,'latest.json');if(fs.existsSync(latest))ordinary(latest,'file',true);fs.renameSync(temporary,latest);syncPrivateDirectory(c.state);
  return {archived:true,snapshot,objects:manifest.objects.length,tables:manifest.tables.length,archive_bytes_verified:true,database_restore_verified:false,objects_restore_verified:false,physical_offhost_verified:false,production_activated:false};
 });
}

export async function checkLinuxPostgresRecovery(){
 const c=configuration(),marker=readMarker(c);checkLinuxRecoveryAge(marker.created_at,Number(c.environment.REPAID_BACKUP_MAX_AGE_SECONDS??7200));
 if(marker.repository!==await repositoryId(c))throw new LinuxRecoveryError('Recovery repository changed');
 const {manifest,setPath}=await snapshotManifest(c,marker.snapshot);if(setPath!==marker.set_path||manifest.created_at!==marker.created_at)throw new LinuxRecoveryError('Recovery completion marker differs from encrypted evidence');
 return {fresh:true,snapshot:marker.snapshot,database_restore_verified:false,production_activated:false};
}

/** Restore only into a fresh private directory and a newly created database.
 * No source replacement, live restart, DROP, role recreation, or activation. */
export async function rehearseLinuxPostgresRecovery(snapshot?:string,financialTrial?:{subject_kind:'opening'|'correction';subject_id:number;requested_by:number;document_hash:string;source_hash:string}){
 const c=configuration(false,true),parent=linuxRecoveryPath(process.env.REPAID_PG_RECOVERY_RESTORE_DIR);ordinary(parent,'directory',true);if(!disjoint(parent,c.state)||c.objects&&!disjoint(parent,c.objects))throw new LinuxRecoveryError('Restore, objects and backup work must be separate');
 const repository=fs.readFileSync(c.environment.RESTIC_REPOSITORY_FILE!,'utf8').trim();if(repository.startsWith('/')&&!disjoint(parent,repository))throw new LinuxRecoveryError('Restore work must be separate from encrypted repository');
 return locked(c,async()=>{
  const id=snapshot??readMarker(c).snapshot,{manifest,setPath}=await snapshotManifest(c,id),adminUrl=url(process.env.REPAID_PG_RESTORE_ADMIN_URL);
  if(adminUrl.pathname!=='/postgres')throw new LinuxRecoveryError('Restore administration must explicitly connect to the postgres maintenance database');
  await verifyRestoreCluster(c,adminUrl,manifest);
  const root=path.join(parent,'restore-'+randomBytes(12).toString('hex'));fs.mkdirSync(root,{mode:0o700});
  const snapshotSize=JSON.parse((await restic(c,['cat','snapshot',id])).output)?.summary?.total_bytes_processed;
  if(!Number.isSafeInteger(snapshotSize)||snapshotSize<0)throw new LinuxRecoveryError('Restic 0.17+ snapshot size evidence required for restore disk preflight');requireStorageSpace(parent,BigInt(snapshotSize));
  await restic(c,['restore',id,'--target',root,'--verify']);
  const restoredSet=path.join(root,setPath.slice(1)),restoredObjects=path.join(root,manifest.object_root.slice(1)),dump=path.join(restoredSet,'database.dump');
  if(JSON.stringify(parseLinuxRecoveryManifest(jsonFile(path.join(restoredSet,'manifest.json'))))!==JSON.stringify(manifest)||await hashFile(dump)!==manifest.dump_sha256||await hashFile(path.join(restoredSet,'application-secrets.json'))!==manifest.secrets_sha256)throw new LinuxRecoveryError('Restored recovery bytes differ');
  const secrets=jsonFile(path.join(restoredSet,'application-secrets.json'));if(secrets.format!==1||typeof secrets.REPAID_ENCRYPTION_KEY!=='string'||!/^[a-f0-9]{64}$/i.test(secrets.REPAID_ENCRYPTION_KEY))throw new LinuxRecoveryError('Original application decryption key missing');
  await verifyLinuxRecoveryObjects(restoredObjects,manifest.objects);
  const name='repaid_opening_'+randomBytes(12).toString('hex'),target=new URL(adminUrl);target.pathname='/'+name;
  const admin=database(c,adminUrl);let restored:PostgresDatabase|undefined;
  try{
   // TEMPLATE template0 avoids accidental deployment-specific template objects.
   await admin.query('CREATE DATABASE "'+name+'" TEMPLATE template0');
   save(path.join(root,'restore-target.json'),{database:name,source_preserved:true,production_activated:false});
   await admin.query('REVOKE CONNECT,TEMPORARY ON DATABASE "'+name+'" FROM PUBLIC');
   for(const section of ['pre-data','data','post-data'])await command('pg_restore',['--no-password','--exit-on-error','--no-owner','--no-privileges','--no-tablespaces','--section='+section,'--dbname='+name,dump],postgresRecoveryToolEnvironment(c.environment,target,c.plain,c.ca));
   restored=database(c,target);await normalizeRestoredPostgresLedgerConstraints(restored,manifest.schema);
   if((await postgresSchemaEvidence(restored,manifest.schema)).digest!==manifest.schema_sha256||JSON.stringify(await catalog(restored,manifest.schema))!==JSON.stringify(manifest.tables))throw new LinuxRecoveryError('Restored schema or row counts differ');
   if(Number((await restored.query('SELECT MAX(version) version FROM '+postgresRelation(manifest.schema,'_repaid_migrations'))).rows[0].version)!==manifest.schema_version)throw new LinuxRecoveryError('Restored migration version differs');
   if(JSON.stringify(await objectCatalog(restored,manifest.schema))!==JSON.stringify(manifest.objects))throw new LinuxRecoveryError('Restored database object references differ');
   const ledger=await verifyPostgresLedgerEvidence(restored,manifest.schema);if(!ledger.valid)throw new LinuxRecoveryError('Restored ledger evidence invalid');await verifyEncryption(restored,manifest.schema,secrets.REPAID_ENCRYPTION_KEY);
   const quarantine=await quarantineRestore(restored,manifest.schema,name,manifest.dump_sha256);
   // First prove the exact old copy. Only then upgrade this owned new database;
   // a valid older backup must not become unusable when the panel gains migrations.
   const upgrade=await applyPostgresMigrations(restored,manifest.schema);await verifyPostgresMigrations(restored,manifest.schema);
   await restored.transaction(()=>recordPostgresDeploymentState(restored!,manifest.schema,{mode:'quarantined',sourceHash:manifest.dump_sha256,reason:'Verified restored copy after forward migrations; production not activated'}));
   if(!(await verifyPostgresLedgerEvidence(restored,manifest.schema)).valid)throw new LinuxRecoveryError('Upgraded restore ledger evidence invalid');
   const currentTables=await catalog(restored,manifest.schema);await restored.query('ANALYZE '+currentTables.map(table=>postgresRelation(manifest.schema,table.name)).join(','));
   let financialResult:Record<string,unknown>={};
   if(financialTrial){const {trialPostgresFinancialSetup}=await import('./pg-financial-setup');financialResult=await trialPostgresFinancialSetup(restored,manifest.schema,financialTrial,manifest.dump_sha256);if(!(await verifyPostgresLedgerEvidence(restored,manifest.schema)).valid)throw new LinuxRecoveryError('Financial trial ledger verification failed');}
   const result={...financialResult,dump_sha256:manifest.dump_sha256,restored:true,snapshot:id,database:name,restore_root:root,restored_set:restoredSet,restored_objects:restoredObjects,tables:manifest.tables.length,objects:manifest.objects.length,source_schema_version:manifest.schema_version,restored_schema_version:upgrade.version,forward_migrations:upgrade.applied,ledger_verified:true,planner_statistics_initialized:true,...quarantine,source_preserved:true,production_activated:false,application_wide_ready:false};
   save(path.join(root,'VERIFIED.json'),result);return result;
  }finally{await restored?.close();await admin.close();}
 });
}

export async function scrubLinuxPostgresRepository(){const c=configuration();await restic(c,['check','--read-data']);return {repository_data_verified:true,database_restore_verified:false,production_activated:false};}

export async function retainLinuxPostgresSnapshots(apply=false,scheduled=false){
 const c=configuration();
 if(apply&&c.environment.REPAID_BACKUP_RETENTION!=='1'){
  if(scheduled)return {applied:false,reason:'retention_disabled'};
  throw new LinuxRecoveryError('Retention policy has not been enabled');
 }
 return locked(c,async()=>{
  const marker=readMarker(c);
  await checkLinuxPostgresRecovery();
  const command=['forget','--host',hostname(),'--tag',TAG,'--group-by','host','--keep-last','24',
   '--keep-daily','14','--keep-weekly','8','--keep-monthly','12','--keep-tag','repaid-hold',
   '--keep-tag',path.basename(marker.set_path),apply?'--prune':'--dry-run'];
  const result=await restic(c,command,{limit:33554432});
  await snapshotManifest(c,marker.snapshot);
  return {applied:apply,protected_snapshot:marker.snapshot,report:result.output};
 });
}
