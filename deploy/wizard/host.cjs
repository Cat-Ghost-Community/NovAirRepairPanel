#!/usr/bin/env node
// Native Node24 host helpers. Secrets never appear in arguments or stdout.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{parseEnv}=require('node:util');
function atomic(filename,contents,gid){
 const parent=fs.realpathSync(path.dirname(filename));if(fs.existsSync(filename)&&fs.lstatSync(filename).isSymbolicLink())throw Error('Symlinked environment refused');
 const temporary=path.join(parent,'.repaid-env-'+crypto.randomBytes(12).toString('hex')),file=fs.openSync(temporary,'wx',0o600);
 try{try{fs.writeFileSync(file,contents);if(process.platform!=='win32')fs.fchownSync(file,process.getuid(),gid);fs.fchmodSync(file,0o640);fs.fsyncSync(file);}finally{fs.closeSync(file);}fs.renameSync(temporary,filename);
  if(process.platform!=='win32'){const folder=fs.openSync(parent,'r');try{fs.fsyncSync(folder);}finally{fs.closeSync(folder);}}
 }finally{fs.rmSync(temporary,{force:true});}
}
function readEnvironment(filename){
 const stat=fs.lstatSync(filename);if(!stat.isFile()||stat.isSymbolicLink()||(process.platform!=='win32'&&(stat.uid!==process.getuid()||(stat.mode&0o037))))throw Error('Untrusted environment file');
 return parseEnv(fs.readFileSync(filename,'utf8'));
}
function ordinaryEntry(filename){
 const entry=fs.lstatSync(filename,{throwIfNoEntry:false});if(entry?.isSymbolicLink())throw Error('Symlinked deployment state requires review');return entry;
}
function freshDataDirectory(directory){
 const entry=ordinaryEntry(directory);if(!entry)return true;if(!entry.isDirectory())return false;
 return fs.readdirSync(directory).every(name=>{if(!['objects','backup-work','restores'].includes(name))return false;const child=ordinaryEntry(path.join(directory,name));return child?.isDirectory()&&fs.readdirSync(path.join(directory,name)).length===0;});
}
function emptyDirectory(directory){const entry=ordinaryEntry(directory);return !entry||(entry.isDirectory()&&fs.readdirSync(directory).length===0);}
function initialize(options){
 const {app,backup,data,backups,origin,gid}=options;const url=new URL(origin);
 if(url.protocol!=='https:'||url.pathname!=='/'||url.username||url.password||url.search||url.hash)throw Error('Canonical HTTPS origin required');
 for(const folder of [data,backups])if(!/^\/[a-zA-Z0-9_./-]+$/.test(folder)||folder.split('/').some(v=>v==='..'))throw Error('Unsafe persistent path');
 const appExists=ordinaryEntry(app),backupExists=ordinaryEntry(backup);
 const retained=appExists?readEnvironment(app):null;
 if(retained?.REPAID_DATABASE_ENGINE==='postgres'){
  if(!backupExists)throw Error('Missing PostgreSQL deployment secrets require original custody files');
  const current=retained,recovery=readEnvironment(backup);let connection;try{connection=new URL(current.REPAID_PG_URL);}catch{throw Error('Original PostgreSQL connection required');}
  let recorded=false;const active=path.join(path.dirname(app),'postgres-active.json');if(ordinaryEntry(active)){const state=require('./postgres-state.cjs'),plan=state.read(path.join(path.dirname(app),'postgres-installation.json'));if(plan.data!==data||plan.backups!==backups)throw Error('Promoted storage differs from original installation');require('./postgres-promotion-state.cjs').source(plan,path.dirname(app));recorded=true;}
  if(!/^[a-f0-9]{64}$/i.test(current.REPAID_ENCRYPTION_KEY??'')||current.REPAID_DATA_DIR!==data||current.WEB_CONCURRENCY!=='1'||current.APP_ORIGIN!==url.origin||current.REPAID_PG_SCHEMA!=='repaid'||connection.protocol!=='postgresql:'||connection.hostname!=='127.0.0.1'||connection.search||connection.hash||!/^repaid_web_[a-f0-9]{24}$/.test(connection.username)||(!recorded&&!/^\/repaid_live_[a-f0-9]{24}$/.test(connection.pathname))||current.REPAID_PG_ALLOW_LOCAL_PLAINTEXT!=='1'||recovery.REPAID_BACKUP_DIR!==backups||recovery.REPAID_BACKUP_WORK_DIR!==data+'/backup-work'||recovery.REPAID_PG_RECOVERY_STATE!==data+'/postgres-recovery'||recovery.REPAID_PG_RECOVERY_RESTORE_DIR!==data+'/postgres-restores')throw Error('Original PostgreSQL key, connection and recovery ownership must be preserved');
  return {configured:true,engine:'postgres',existing_keys_preserved:true};
 }
 throw Error('Original PostgreSQL installation and custody files required; automatic replacement refused');
}
function hostReserved(host,files){
 const wanted=host.toLowerCase();
 for(const file of files){const text=fs.readFileSync(file,'utf8').replace(/#[^\n]*/g,'');for(const match of text.matchAll(/\bserver_name\s+([^;]+);/g))if(match[1].split(/\s+/).some(word=>word.replace(/^["']|["']$/g,'').toLowerCase()===wanted))return true;}
 return false;
}
function changeOrigin(filename,origin,gid){
 const url=new URL(origin);if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Canonical HTTPS origin required');
 const before=readEnvironment(filename),text=fs.readFileSync(filename,'utf8'),matches=[...text.matchAll(/^APP_ORIGIN=.*$/gm)];if(matches.length!==1)throw Error('Ambiguous origin configuration');
 const updated=text.replace(/^APP_ORIGIN=.*$/m,'APP_ORIGIN='+url.origin),parsed=parseEnv(updated);
 for(const key of new Set([...Object.keys(before),...Object.keys(parsed)]))if(key!=='APP_ORIGIN'&&before[key]!==parsed[key])throw Error('Unrelated configuration changed');
 atomic(filename,updated,gid);return {origin_updated:true,keys_preserved:true};
}
function validateEdit(app,backup,oldApp,oldBackup,data,backups,origin,gid){
  const currentApp=readEnvironment(app),currentBackup=readEnvironment(backup);
  const originalApp=readEnvironment(oldApp);
  for(const key of ['REPAID_DATABASE_ENGINE','REPAID_PG_URL','REPAID_PG_SCHEMA','REPAID_PG_ALLOW_LOCAL_PLAINTEXT','REPAID_PG_CA_FILE'])if(currentApp[key]!==originalApp[key])throw Error('Database ownership or transport changes require a reviewed migration');
  if(currentApp.REPAID_ENCRYPTION_KEY!==readEnvironment(oldApp).REPAID_ENCRYPTION_KEY||currentBackup.REPAID_BACKUP_KEY!==readEnvironment(oldBackup).REPAID_BACKUP_KEY)throw Error('Key rotation refused');
  return initialize({app,backup,data,backups,origin,gid:Number(gid)});
}
function main(){
 if(process.getuid?.()!==0)throw Error('Host configuration requires root');
 const [action,...args]=process.argv.slice(2);
 if(action==='env-init'){const[app,backup,data,backups,origin,gid]=args;return initialize({app,backup,data,backups,origin,gid:Number(gid)});}
 if(action==='change-origin')return changeOrigin(args[0],args[1],Number(args[2]));
 if(action==='host-free'){
  const own='/etc/nginx/sites-available/repaid',files=[];
  for(const directory of ['/etc/nginx/sites-enabled','/etc/nginx/conf.d'])if(fs.existsSync(directory))for(const entry of fs.readdirSync(directory)){const file=path.join(directory,entry),real=fs.realpathSync(file);if(real!==own&&fs.statSync(file).isFile())files.push(file);}
  if(hostReserved(args[0],files))throw Error('Hostname belongs to another enabled site');return {host_available:true};
 }
 if(action==='validate-edit'){const[app,backup,oldApp,oldBackup,data,backups,origin,gid]=args;return validateEdit(app,backup,oldApp,oldBackup,data,backups,origin,Number(gid));}
 throw Error('Unknown host action');
}
module.exports={initialize,readEnvironment,hostReserved,changeOrigin,validateEdit,atomic};
if(require.main===module)try{console.log(JSON.stringify(main()));}catch{console.error('Host configuration rejected; existing secrets were not replaced.');process.exitCode=1;}
