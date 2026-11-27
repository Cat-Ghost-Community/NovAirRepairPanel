import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {spawnSync,execFileSync} from 'node:child_process';
import {parseEnv} from 'node:util';
import installation from '../deploy/wizard/postgres-state.cjs';
import promotion from '../deploy/wizard/postgres-promotion-state.cjs';
import {createPostgresDatabase} from '../src/lib/db/postgres';
import {postgresPromotionOwnershipSql,verifyPostgresPromotionTarget,activatePostgresPromotionTarget,verifyPostgresFreshTarget,postgresSourceConnectionFenceStatements} from '../src/lib/db/pg-promotion';
import {rehearseLinuxPostgresRecovery,parseLinuxRecoveryManifest,verifyLinuxRecoveryObjects} from '../src/lib/db/postgres-linux-recovery';
import {bootstrapPostgresOwner,postgresOwnerInput,type PostgresOwnerInput} from '../src/lib/db/pg-bootstrap';
import {requireStorageSpace} from '../src/lib/storage-budget';
import {resetPostgresAccountTotp} from '../src/lib/db/pg-account-totp';
import {verifyPostgresMigrations} from '../src/lib/db/pg-migrations';

const configuration='/etc/repaid',work='/var/lib/repaid-postgres-promotion',hex=/^[a-f0-9]{24}$/,hash=/^[a-f0-9]{64}$/,digest=(value:string)=>createHash('sha256').update(value).digest('hex');
function ordinary(file:string,directory=false){let prefix='';for(const part of file.slice(1).split('/')){prefix+='/'+part;const stat=fs.lstatSync(prefix);if(stat.isSymbolicLink())throw Error('Linked promotion storage refused');}const stat=fs.lstatSync(file);if(directory?!stat.isDirectory():!stat.isFile())throw Error('Ordinary promotion storage required');return stat;}
function rootDirectory(directory:string,mode=0o700){if(!fs.existsSync(directory))fs.mkdirSync(directory,{mode});const stat=ordinary(directory,true);if(stat.uid!==0||stat.mode&0o022||mode===0o700&&stat.mode&0o077)throw Error('Root-owned promotion storage required');}
function sealRestoredMetadata(file:string,privateRoot:string){rootDirectory(privateRoot);if(!file.startsWith(privateRoot+'/'))throw Error('Restored metadata escaped root-owned preparation');const stat=ordinary(file);if(stat.size>268435456)throw Error('Restored metadata exceeds supported capacity');fs.chownSync(file,0,0);fs.chmodSync(file,0o600);return readPrivate(file);}
function readPrivate(file:string){const stat=ordinary(file);if(stat.uid!==0||stat.mode&0o037||stat.size>268435456)throw Error('Original private root-owned promotion evidence required');return fs.readFileSync(file,'utf8');}
function savePrivate(file:string,value:unknown){const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}const parent=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}}
function stopped(){for(const unit of ['repaid.service','repaid-backup.service','repaid-backup-check.service','repaid-postgres-recovery-worker.service','repaid-sms-worker.service','repaid-backup-retention.service']){const result=spawnSync('/usr/bin/systemctl',['is-active','--quiet',unit],{stdio:'ignore'});if(result.status!==3&&result.status!==4)throw Error('Web, delivery and recovery services must be stopped before promotion');}if(!fs.existsSync('/etc/repaid/maintenance'))throw Error('Managed maintenance mode is required before promotion');}
function peer(port:number,database:string,sql:string){
 if(!Number.isSafeInteger(port)||port<1024||port>65535||!/^repaid_(?:live|opening)_[a-f0-9]{24}$/.test(database)&&database!=='postgres')throw Error('Exact owned PostgreSQL administrative endpoint required');
 const prefix="SET log_statement='none';\nSET log_min_error_statement='panic';\nSET log_duration='off';\nSET log_min_duration_statement=-1;\nSET log_parameter_max_length=0;\nSET log_parameter_max_length_on_error=0;\n";
 const result=spawnSync('/usr/sbin/runuser',['-u','postgres','--','/usr/bin/env','-i','PATH=/usr/bin:/bin','LANG=C.UTF-8','/usr/lib/postgresql/17/bin/psql','-X','-w','-q','-A','-t','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','--host=/var/run/postgresql','--port='+port,'--username=postgres','--dbname='+database],{input:prefix+sql,stdio:['pipe','pipe','pipe'],encoding:'utf8',timeout:300000,maxBuffer:1048576});
 if(result.status!==0)throw Error('Owned PostgreSQL promotion administration failed; original source retained');
 return result.stdout.trim();
}
function verifyCluster(plan:Parameters<typeof promotion.target>[0],port:number){const kind=port===plan.port?'source':port===plan.restore_port?'restore':null;if(!kind)throw Error('Unowned PostgreSQL promotion endpoint');const expected='/var/lib/postgresql/17/'+(kind==='source'?plan.cluster:plan.restore_cluster),retained=readPrivate(path.join(configuration,'postgres-'+kind+'.identity')).trim(),actual=peer(port,'postgres',"SELECT current_setting('data_directory')||E'\\n'||system_identifier::text FROM pg_control_system();");if(!retained.startsWith(expected+'\n')||actual!==retained)throw Error('Running PostgreSQL cluster differs from original protected custody');}
function verifyPromotionArchive(plan:Parameters<typeof promotion.target>[0],port:number){
 const configs=['pgbackrest.conf','pgbackrest-source.conf','pgbackrest-restore.conf'].map(name=>path.join(configuration,name));
 const present=(file:string)=>{try{fs.lstatSync(file);return true;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}};
 if(!configs.some(present))return;
 const source=port===plan.port;
 const config=source?(present(configs[1])?configs[1]:configs[0]):configs[2];
 const stat=ordinary(config),runner=path.resolve('deploy/repaid-pitr.sh');
 if(stat.uid!==0||stat.mode&0o037||ordinary(runner).uid!==0)throw Error('Private cluster-specific pgBackRest configuration required');
 const cluster=source?plan.cluster:plan.restore_cluster;
 const check=spawnSync('/usr/sbin/runuser',['-u','postgres','--','/usr/bin/env','-i','PATH=/usr/bin:/bin','LANG=C.UTF-8','/usr/bin/bash',runner,'--config',config,'check-active','/var/lib/postgresql/17/'+cluster,String(port)],{stdio:'ignore',timeout:180000});
 if(check.status!==0)throw Error('The requested PostgreSQL cluster did not pass its pgBackRest archive check');
}
function identity(name:string,option:'-u'|'-g'){const value=Number(execFileSync('/usr/bin/id',[option,name],{encoding:'utf8'}).trim());if(!Number.isSafeInteger(value)||value<=0)throw Error('Dedicated installation service identity required');return value;}
function candidateFile(generation:string){if(!hex.test(generation))throw Error('Exact promotion generation required');return path.join(work,generation,'candidate.json');}
function candidate(plan:Parameters<typeof promotion.target>[0],generation:string){const value=JSON.parse(readPrivate(candidateFile(generation)));promotion.target(plan,value.target);if(value.target.generation!==generation||value.restore_root!==path.join(work,generation,'restores',path.basename(value.restore_root))||!/^restore-[a-f0-9]{24}$/.test(path.basename(value.restore_root))||!value.secrets_file.startsWith(value.restore_root+'/'))throw Error('Original root-owned candidate required');readPrivate(value.secrets_file);return value;}
async function connection<T>(plan:Parameters<typeof promotion.target>[0],selected:ReturnType<typeof candidate>,run:(db:ReturnType<typeof createPostgresDatabase>,key:string)=>Promise<T>){const secrets=JSON.parse(readPrivate(selected.secrets_file)),key=secrets.REPAID_ENCRYPTION_KEY;if(typeof key!=='string'||!/^[a-f0-9]{64}$/i.test(key)||digest(key)!==selected.target.encryption_key_sha256)throw Error('Original restored key differs from candidate');const db=createPostgresDatabase({connectionString:promotion.connectionUrl(plan,'migrator',selected.target.port,selected.target.database),allowLocalPlaintext:true,statementTimeoutMs:300000});try{return await run(db,key);}finally{await db.close();}}
async function prepare(plan:Parameters<typeof promotion.target>[0],snapshot:string,owner?:PostgresOwnerInput){
 if(!hash.test(snapshot))throw Error('Complete encrypted snapshot identity required');stopped();rootDirectory(work);
 const current=promotion.source(plan,configuration),generation=randomBytes(12).toString('hex'),root=path.join(work,generation);fs.mkdirSync(root,{mode:0o700});rootDirectory(path.join(root,'state'));rootDirectory(path.join(root,'restores'));
 verifyCluster(plan,current.port);verifyCluster(plan,current.cluster_kind==='source'?plan.restore_port:plan.port);
 const app=parseEnv(readPrivate(path.join(configuration,'repaid.env'))),backup=parseEnv(readPrivate(path.join(configuration,'backup.env'))),source=parseEnv(readPrivate(path.join(configuration,'postgres-backup.env'))),restorer=parseEnv(readPrivate(path.join(configuration,'postgres-restore.env')));
 const restorePort=current.cluster_kind==='source'?plan.restore_port:plan.port;
 if(source.REPAID_PG_URL!==promotion.connectionUrl(plan,'backup',current.port,current.database)||restorer.REPAID_PG_RESTORE_ADMIN_URL!==promotion.connectionUrl(plan,'restore',restorePort,'postgres'))throw Error('Original source/restore credentials differ from active custody');
 Object.assign(process.env,app,backup,source,restorer,{REPAID_PG_BACKUP_POLICY:path.join(configuration,'postgres-backup-policy.env'),REPAID_PG_RECOVERY_STATE:path.join(root,'state'),REPAID_PG_RECOVERY_RESTORE_DIR:path.join(root,'restores')});
 delete process.env.REPAID_PG_RESTORE_ALLOW_SHARED_CLUSTER;
 const restored=await rehearseLinuxPostgresRecovery(snapshot),manifest=parseLinuxRecoveryManifest(JSON.parse(sealRestoredMetadata(path.join(restored.restored_set,'manifest.json'),root))),secretsFile=path.join(restored.restored_set,'application-secrets.json'),secrets=JSON.parse(sealRestoredMetadata(secretsFile,root));
 if(restored.snapshot!==snapshot||manifest.schema!=='repaid'||restored.dump_sha256!==manifest.dump_sha256||!/^[a-f0-9]{64}$/i.test(secrets.REPAID_ENCRYPTION_KEY??''))throw Error('Complete original encrypted recovery evidence required');
 if(owner&&secrets.REPAID_ENCRYPTION_KEY!==app.REPAID_ENCRYPTION_KEY)throw Error('Fresh replacement requires its current original application key in the actual pre-reset backup');
 const uid=identity('repaid','-u'),gid=identity('repaid','-g'),parent=path.join(plan.data,'postgres-generations');rootDirectory(parent,0o750);fs.chownSync(parent,0,gid);requireStorageSpace(parent,owner?BigInt(0):manifest.objects.reduce((n,o)=>n+BigInt(o.size),BigInt(0)));
 const generationRoot=path.join(parent,'generation-'+generation),objects=path.join(generationRoot,'objects');fs.mkdirSync(generationRoot,{mode:0o700});fs.mkdirSync(objects,{mode:0o700});
 for(const object of owner?[]:manifest.objects){const prefix=path.join(objects,object.key.slice(0,2));if(!fs.existsSync(prefix))fs.mkdirSync(prefix,{mode:0o700});const sourceFile=path.join(restored.restored_objects,object.key.slice(0,2),object.key),destination=path.join(prefix,object.key);ordinary(sourceFile);fs.copyFileSync(sourceFile,destination,fs.constants.COPYFILE_EXCL);fs.chmodSync(destination,0o600);fs.chownSync(destination,uid,gid);fs.chownSync(prefix,uid,gid);}
 fs.chownSync(objects,uid,gid);fs.chownSync(generationRoot,uid,gid);await verifyLinuxRecoveryObjects(objects,owner?[]:manifest.objects);
 const target={format:1,installation:installation.marker(plan),generation,origin:owner?'fresh':'restore',database:owner?'repaid_live_'+generation:restored.database,schema:'repaid',cluster_kind:current.cluster_kind==='source'?'restore':'source',port:restorePort,objects,snapshot,dump_sha256:manifest.dump_sha256,encryption_key_sha256:digest(secrets.REPAID_ENCRYPTION_KEY)};promotion.target(plan,target);
 // These are original installation credentials. Owned roles replay unchanged;
 // the recovery role is installed on both clusters for the next blue/green drill.
 peer(restorePort,'postgres',[...installation.roleStatements(plan),...installation.roleStatements(plan,true)].map(sql=>sql+';').join('\n'));peer(current.port,'postgres',installation.roleStatements(plan,true).map(sql=>sql+';').join('\n'));
 if(owner){peer(restorePort,'postgres',`CREATE DATABASE "${target.database}" OWNER "${plan.roles.migrator.name}" TEMPLATE template0 ENCODING 'UTF8';\nCOMMENT ON DATABASE "${target.database}" IS '${installation.marker(plan)}:fresh:${generation}';`);}else peer(restorePort,target.database,postgresPromotionOwnershipSql(target,plan.roles.migrator.name).join('\n'));
 const selected={target,restore_root:restored.restore_root,secrets_file:secretsFile};savePrivate(candidateFile(generation),selected);
 await connection(plan,selected,async(db,key)=>{if(owner){await bootstrapPostgresOwner(db,'repaid',owner);await verifyPostgresFreshTarget(db,target,plan.roles.migrator.name);}else await verifyPostgresPromotionTarget(db,target,key);for(const sql of installation.grants(plan,target.database))await db.query(sql);});
 promotion.prepare(configuration,plan,target,secrets.REPAID_ENCRYPTION_KEY,{web:gid,migration:identity('repaid-migrate','-g')});
 return {generation,phase:'staged',snapshot,source_database:current.database,target_database:target.database,source_preserved:true,production_activated:false};
}
function fenceSource(plan:Parameters<typeof promotion.target>[0],generation:string,fenced:boolean){
 const source=promotion.sourceForConnectionChange(configuration,plan,generation,fenced);
 verifyCluster(plan,source.port);peer(source.port,'postgres',postgresSourceConnectionFenceStatements(source.database,{migrator:plan.roles.migrator.name,web:plan.roles.web.name,queue:plan.roles.queue.name},fenced).map(sql=>sql+';').join('\n'));
}
async function main(){
 const [action,value,...extra]=process.argv.slice(2);
 if(action==='reset-totp'&&process.platform==='linux'&&process.getuid?.()===0&&!extra.length&&/^[1-9][0-9]{0,15}$/.test(value??'')){
  const input=fs.readFileSync(0,'utf8');
  const [confirmation,...details]=input.split('\n');
  if(input.length>1100||confirmation!==`RESET-TOTP ${value}`)throw Error('Exact recovery confirmation and reason required on private stdin');
  const plan=installation.read(path.join(configuration,'postgres-installation.json')),active=promotion.source(plan,configuration);
  verifyCluster(plan,active.port);
  const database=createPostgresDatabase({connectionString:promotion.connectionUrl(plan,'migrator',active.port,active.database),allowLocalPlaintext:true});
  try{
   await verifyPostgresMigrations(database,'repaid');
   await resetPostgresAccountTotp(database,'repaid',Number(value),details.join('\n'));
   console.log(JSON.stringify({account_id:Number(value),factor_reset:true,sessions_revoked:true}));
  }finally{await database.close();}
  return;
 }
 if(action==='--help'&&!value){console.log('Root Linux PostgreSQL promotion: prepare SNAPSHOT | prepare-fresh SNAPSHOT (NUL-delimited email/password/name on stdin) | status GENERATION | activate GENERATION | rollback GENERATION | complete GENERATION | reset-totp ACCOUNT_ID (private stdin: RESET-TOTP ACCOUNT_ID on the first line, audit reason below). Web/backup services must be stopped and maintenance enabled for prepare, activate and rollback. Original database and uploads are retained. An applied but unpublished switch can resume or roll back exact environment bytes; published promotion requires a new reviewed recovery.');return;}
 if(process.platform!=='linux'||process.getuid?.()!==0||extra.length||!['prepare','prepare-fresh','status','activate','rollback','complete'].includes(action))throw Error('Explicit Linux root promotion command required');
 const plan=installation.read(path.join(configuration,'postgres-installation.json'));
 if(action==='prepare'||action==='prepare-fresh'){let owner:PostgresOwnerInput|undefined;if(action==='prepare-fresh'){const input=fs.readFileSync(0);if(input.length>16384)throw Error('Bounded private owner input required');const fields=input.toString('utf8').split('\0');if(fields.length!==4||fields[3]!=='')throw Error('Exact private owner input required');owner=postgresOwnerInput({email:fields[0],password:fields[1],name:fields[2]});input.fill(0);}console.log(JSON.stringify(await prepare(plan,value,owner)));return;}
 if(!hex.test(value??''))throw Error('Exact promotion generation required');const selected=candidate(plan,value);
 if(action==='status'){console.log(JSON.stringify(promotion.summary(promotion.readJournal(configuration,plan,value))));return;}
 if(action!=='rollback'){verifyCluster(plan,selected.target.port);verifyPromotionArchive(plan,selected.target.port);}
 if(action==='activate'){stopped();await connection(plan,selected,async(db,key)=>{if(selected.target.origin==='fresh')await verifyPostgresFreshTarget(db,selected.target,plan.roles.migrator.name);else await activatePostgresPromotionTarget(db,selected.target,key,'Operator-selected encrypted restore promotion '+selected.target.snapshot);});console.log(JSON.stringify(promotion.apply(configuration,plan,value)));}
 else if(action==='rollback'){stopped();fenceSource(plan,value,false);console.log(JSON.stringify(promotion.rollback(configuration,plan,value)));}
 else {const active=spawnSync('/usr/bin/systemctl',['is-active','--quiet','repaid.service'],{stdio:'ignore'});if(active.status!==0)throw Error('Verified web process required before closing rollback');await connection(plan,selected,async(db,key)=>{if(selected.target.origin==='fresh')await verifyPostgresFreshTarget(db,selected.target,plan.roles.migrator.name);else await verifyPostgresPromotionTarget(db,selected.target,key,{allowActive:true});});fenceSource(plan,value,true);console.log(JSON.stringify(promotion.complete(configuration,plan,value)));}
}
main().catch(()=>{console.error(JSON.stringify({event:'postgres_promotion_failed',reason:'Original source retained; keep maintenance enabled and inspect private candidate/journal before resume or rollback',source_preserved:true,production_state:'requires_review'}));process.exitCode=1;});
