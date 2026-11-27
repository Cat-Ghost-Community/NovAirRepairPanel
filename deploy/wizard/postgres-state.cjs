'use strict';
// Root-owned installation state. Passwords never appear in CLI arguments,
// summaries or migration/backup log messages. Only the web role belongs in
// the web process environment; migration/recovery credentials are separate.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const HEX=/^[a-f0-9]{24}$/,KEY=/^[a-f0-9]{64}$/;
function absolute(value){if(typeof value!=='string'||!/^\/[A-Za-z0-9_./-]+$/.test(value)||value==='/'||path.posix.normalize(value)!==value||value.endsWith('/'))throw Error('Canonical Linux installation path required');return value;}
function validate(plan){
 if(!plan||plan.format!==1||!HEX.test(plan.id)||plan.major!==17||plan.database!=='repaid_live_'+plan.id||plan.cluster!=='repaid_'+plan.id.slice(0,12)||plan.restore_cluster!=='repaid_restore_'+plan.id.slice(0,12))throw Error('Invalid owned PostgreSQL installation identity');
 if(!Number.isSafeInteger(plan.port)||plan.port<1024||plan.port>65535||!Number.isSafeInteger(plan.restore_port)||plan.restore_port<1024||plan.restore_port>65535||plan.port===plan.restore_port)throw Error('Separate valid PostgreSQL installation ports required');
 for(const name of ['migrator','web','backup','queue','restore'])if(!plan.roles?.[name]||plan.roles[name].name!=='repaid_'+name+'_'+plan.id||!KEY.test(plan.roles[name].password))throw Error('Invalid owned PostgreSQL role credentials');
 for(const key of ['encryption_key','restic_password'])if(!KEY.test(plan[key]))throw Error('Original private installation keys required');
 absolute(plan.data);absolute(plan.backups);if(plan.data===plan.backups||plan.data.startsWith(plan.backups+'/')||plan.backups.startsWith(plan.data+'/'))throw Error('Separate data and recovery roots required');
 const origin=new URL(plan.origin);if(origin.protocol!=='https:'||origin.origin!==plan.origin||origin.username||origin.password||origin.search||origin.hash)throw Error('Canonical HTTPS installation origin required');
 return plan;
}
function create(input){const id=crypto.randomBytes(12).toString('hex'),roles={};for(const name of ['migrator','web','backup','queue','restore'])roles[name]={name:'repaid_'+name+'_'+id,password:crypto.randomBytes(32).toString('hex')};return validate({format:1,id,major:17,database:'repaid_live_'+id,cluster:'repaid_'+id.slice(0,12),restore_cluster:'repaid_restore_'+id.slice(0,12),port:input.port,restore_port:input.restore_port,data:input.data,backups:input.backups,origin:input.origin,roles,encryption_key:crypto.randomBytes(32).toString('hex'),restic_password:crypto.randomBytes(32).toString('hex')});}
function marker(plan){validate(plan);return 'repaid-install-v1:'+crypto.createHash('sha256').update(JSON.stringify(plan)).digest('hex');}
function roleStatements(plan,restore=false){
 validate(plan);const names=restore?['restore']:['migrator','web','backup','queue'],tag=marker(plan),sql=[];
 for(const name of names){const role=plan.roles[name],comment=tag+':'+name,createdb=name==='restore';
  sql.push(`DO $install$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='${role.name}') THEN IF NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname='${role.name}' AND r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolcreaterole AND NOT r.rolreplication AND NOT r.rolbypassrls AND r.rolcreatedb=${createdb} AND shobj_description(r.oid,'pg_authid')='${comment}') THEN RAISE EXCEPTION 'Unmanaged PostgreSQL role: installation stopped';END IF;ELSE CREATE ROLE "${role.name}" LOGIN NOSUPERUSER ${createdb?'CREATEDB':'NOCREATEDB'} NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${role.password}';COMMENT ON ROLE "${role.name}" IS '${comment}';END IF;END $install$`);
 }
 return sql;
}
function databaseCheck(plan){validate(plan);return `DO $install$ BEGIN IF EXISTS(SELECT 1 FROM pg_database WHERE datname='${plan.database}') AND NOT EXISTS(SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname='${plan.database}' AND r.rolname='${plan.roles.migrator.name}' AND shobj_description(d.oid,'pg_database')='${marker(plan)}') THEN RAISE EXCEPTION 'Unmanaged PostgreSQL database: installation stopped';END IF;END $install$`;}
function databaseCreate(plan){validate(plan);return `CREATE DATABASE "${plan.database}" OWNER "${plan.roles.migrator.name}" TEMPLATE template0 ENCODING 'UTF8'`;}
function databaseMarker(plan){validate(plan);return `COMMENT ON DATABASE "${plan.database}" IS '${marker(plan)}'`;}
function databaseScript(plan){return [databaseCheck(plan)+';',"SELECT '"+databaseCreate(plan).replaceAll("'","''")+"' WHERE NOT EXISTS(SELECT 1 FROM pg_database WHERE datname='"+plan.database+"')",'\\gexec',databaseMarker(plan)+';'].join('\n');}
function grants(plan,target=plan.database){
 validate(plan);if(target!==plan.database&&!/^repaid_(?:opening|live)_[a-f0-9]{24}$/.test(target))throw Error('Owned installation or restored database required');const role=name=>'"'+plan.roles[name].name+'"',database='"'+target+'"';return [
  `DO $install$ BEGIN IF current_database()<>'${target}' OR current_user<>'${plan.roles.migrator.name}' THEN RAISE EXCEPTION 'Exact migration owner and owned installation database required';END IF;END $install$`,
  `REVOKE ALL ON DATABASE ${database} FROM PUBLIC`,
  `GRANT CONNECT ON DATABASE ${database} TO ${role('web')},${role('backup')},${role('queue')}`,
  'REVOKE CREATE ON SCHEMA public FROM PUBLIC',
  `GRANT USAGE ON SCHEMA repaid TO ${role('web')},${role('backup')},${role('queue')}`,
  `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA repaid TO ${role('web')}`,
  `GRANT USAGE ON ALL SEQUENCES IN SCHEMA repaid TO ${role('web')}`,
  `GRANT SELECT ON ALL TABLES IN SCHEMA repaid TO ${role('backup')},${role('queue')}`,
  `GRANT SELECT ON ALL SEQUENCES IN SCHEMA repaid TO ${role('backup')}`,
  `REVOKE INSERT,UPDATE,DELETE ON repaid._repaid_migrations,repaid.pg_deployment_states FROM ${role('web')}`,
  `REVOKE UPDATE,DELETE ON repaid.audit_logs,repaid.operation_receipts FROM ${role('web')}`,
  `REVOKE UPDATE,DELETE ON repaid.pg_recovery_jobs FROM ${role('web')}`,
  `REVOKE INSERT,UPDATE,DELETE ON repaid.book_entries,repaid.book_lines,repaid.book_import_differences FROM ${role('web')}`,
  'REVOKE EXECUTE ON FUNCTION repaid.book_commit_posting(bigint,bigint,text,bigint,text,text,text) FROM PUBLIC',
  `GRANT EXECUTE ON FUNCTION repaid.book_commit_posting(bigint,bigint,text,bigint,text,text,text) TO ${role('web')}`,
  `GRANT UPDATE ON repaid.pg_recovery_jobs TO ${role('queue')}`,
  `GRANT INSERT ON repaid.audit_logs TO ${role('queue')}`,
  `GRANT USAGE ON SEQUENCE repaid.audit_logs_id_seq TO ${role('queue')}`,
 ];
}
function environments(plan){
 validate(plan);const url=(name,restore=false)=>'postgresql://'+plan.roles[name].name+':'+plan.roles[name].password+'@127.0.0.1:'+(restore?plan.restore_port:plan.port)+'/'+(restore?'postgres':plan.database),data=plan.data,base=['REPAID_PG_SCHEMA=repaid','REPAID_PG_ALLOW_LOCAL_PLAINTEXT=1'];
 return {
  'repaid.env':['NODE_ENV=production','TZ=Asia/Tehran','APP_ORIGIN='+plan.origin,'HOSTNAME=127.0.0.1','WEB_CONCURRENCY=1','REPAID_DATABASE_ENGINE=postgres','REPAID_DEMO_MODE=0','REPAID_COOKIE_SECURE=1','REPAID_TRUST_PROXY=1','REPAID_ENCRYPTION_KEY='+plan.encryption_key,'REPAID_PG_URL='+url('web'),...base,'REPAID_DATA_DIR='+data,'REPAID_ATTACHMENT_STORAGE=filesystem','REPAID_OBJECT_DIR='+data+'/objects','REPAID_OBJECT_MIN_FREE_BYTES=5368709120','REPAID_BACKUP_WORK_DIR='+data+'/backup-work','REPAID_BACKUP_MIN_FREE_BYTES=5368709120'],
  'postgres-migration.env':['REPAID_PG_URL='+url('migrator'),...base],
  'backup.env':['REPAID_BACKUP_DIR='+plan.backups,'REPAID_BACKUP_WORK_DIR='+data+'/backup-work','REPAID_BACKUP_MAX_AGE_SECONDS=7200','REPAID_BACKUP_MIN_FREE_BYTES=5368709120','REPAID_PG_RECOVERY_STATE='+data+'/postgres-recovery','REPAID_PG_RECOVERY_RESTORE_DIR='+data+'/postgres-restores'],
  'postgres-backup.env':['REPAID_PG_URL='+url('backup'),...base,'RESTIC_REPOSITORY_FILE=/etc/repaid/restic-repository','RESTIC_PASSWORD_FILE=/etc/repaid/restic-password','REPAID_PG_DUMP_BIN=/usr/lib/postgresql/17/bin/pg_dump','REPAID_PG_RESTORE_BIN=/usr/lib/postgresql/17/bin/pg_restore','REPAID_RESTIC_BIN=/usr/local/lib/repaid/restic-0.20.0'],
  'postgres-restore.env':['REPAID_PG_RESTORE_ADMIN_URL='+url('restore',true)],
  'postgres-recovery-worker.env':['REPAID_PG_RECOVERY_QUEUE_URL='+url('queue')],
  'restic-repository':[plan.backups+'/restic'],
  'restic-password':[plan.restic_password],
 };
}
function writeEnvironments(plan,directory,webGid,migrationGid){
 const files=environments(plan);if(!Number.isSafeInteger(webGid)||webGid<=0||!Number.isSafeInteger(migrationGid)||migrationGid<=0)throw Error('Dedicated service groups required');const stat=fs.lstatSync(directory);if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(directory)!==path.resolve(directory)||process.platform!=='win32'&&(stat.uid!==0||(stat.mode&0o022)))throw Error('Ordinary root-owned environment directory required');
 for(const [name,lines]of Object.entries(files)){
  const filename=path.join(directory,name),expected=lines.join('\n')+'\n',entry=fs.lstatSync(filename,{throwIfNoEntry:false});
  if(entry){if(!entry.isFile()||entry.isSymbolicLink()||process.platform!=='win32'&&(entry.uid!==0||(entry.mode&0o037))||fs.readFileSync(filename,'utf8')!==expected)throw Error('Existing PostgreSQL environment differs; no secret was overwritten');continue;}
  const fd=fs.openSync(filename,'wx',0o600);try{fs.writeFileSync(fd,expected);if(process.platform!=='win32')fs.fchownSync(fd,0,name==='postgres-migration.env'?migrationGid:webGid);fs.fchmodSync(fd,0o640);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 }
 return {configured:true,original_keys_preserved:true};
}
function read(file){const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(file)!==path.resolve(file)||process.platform!=='win32'&&(stat.uid!==0||(stat.mode&0o077)))throw Error('Original root-only installation state required');return validate(JSON.parse(fs.readFileSync(file,'utf8')));}
function write(file,plan){validate(plan);if(fs.existsSync(file))throw Error('Original installation state is never overwritten');const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(plan)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function summary(plan){validate(plan);return {id:plan.id,major:plan.major,database:plan.database,cluster:plan.cluster,restore_cluster:plan.restore_cluster,port:plan.port,restore_port:plan.restore_port};}
module.exports={create,validate,marker,roleStatements,databaseCheck,databaseCreate,databaseMarker,databaseScript,grants,environments,writeEnvironments,read,write,summary};
if(require.main===module)try{
 if(process.platform!=='linux'||process.getuid()!==0)throw Error('Linux root installation operation required');
 const[action,file,...args]=process.argv.slice(2);
 if(action==='create'){const [data,backups,origin,port,restorePort]=args;write(file,create({data,backups,origin,port:Number(port),restore_port:Number(restorePort)}));console.log(JSON.stringify(summary(read(file))));}
 else if(action==='environments'){const [directory,webGid,migrationGid]=args;console.log(JSON.stringify(writeEnvironments(read(file),directory,Number(webGid),Number(migrationGid))));}
 else if(action==='database')console.log(databaseScript(read(file)));
 else if(action==='summary')console.log(JSON.stringify(summary(read(file))));
 else if(action==='active-summary')console.log(JSON.stringify(require('./postgres-promotion-state.cjs').source(read(file),path.dirname(file))));
 else if(action==='roles'||action==='restore-roles')console.log(["SET log_statement='none'","SET log_min_error_statement='panic'","SET log_duration='off'","SET log_min_duration_statement=-1","SET log_parameter_max_length=0","SET log_parameter_max_length_on_error=0","SET password_encryption='scram-sha-256'",...roleStatements(read(file),action==='restore-roles')].map(sql=>sql+';').join('\n'));
 else if(action==='grants'){const plan=read(file),database=args[0]==='--active'?require('./postgres-promotion-state.cjs').source(plan,path.dirname(file)).database:plan.database;console.log('SET ROLE \"'+plan.roles.migrator.name+'\";\n'+grants(plan,database).map(sql=>sql+';').join('\n'));}
 else throw Error('Unknown owned installation operation');
}catch{console.error('PostgreSQL installation state rejected; original keys and database identities were retained.');process.exitCode=1;}
