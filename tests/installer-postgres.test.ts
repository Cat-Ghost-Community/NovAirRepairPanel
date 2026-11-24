import {after,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {parseEnv} from 'node:util';
const require=createRequire(path.resolve('package.json')),state=require('./deploy/wizard/postgres-state.cjs') as {create:(input:Record<string,unknown>)=>Record<string,unknown>;environments:(plan:Record<string,unknown>)=>Record<string,string[]>;summary:(plan:Record<string,unknown>)=>Record<string,unknown>;validate:(plan:Record<string,unknown>)=>unknown},host=require('./deploy/wizard/host.cjs') as {initialize:(input:Record<string,unknown>)=>unknown;validateEdit:(...args:unknown[])=>unknown};
const root=fs.mkdtempSync(path.join(os.tmpdir(),'repaid-native-wizard-')),data='/var/lib/repaid-fixture',backups='/var/backups/repaid-fixture',origin='https://installation.fixture.invalid';
function fixture(){const directory=fs.mkdtempSync(path.join(root,'custody-')),plan=state.create({data,backups,origin,port:15432,restore_port:15433}),files=state.environments(plan);for(const [name,lines]of Object.entries(files))fs.writeFileSync(path.join(directory,name),lines.join('\n')+'\n',{mode:0o640});const app=path.join(directory,'repaid.env'),backup=path.join(directory,'backup.env'),oldApp=path.join(directory,'original-app.env'),oldBackup=path.join(directory,'original-backup.env');fs.copyFileSync(app,oldApp);fs.copyFileSync(backup,oldBackup);return {directory,plan,files,app,backup,oldApp,oldBackup};}
const initialize=(f:ReturnType<typeof fixture>)=>host.initialize({app:f.app,backup:f.backup,data,backups,origin,gid:process.getgid?.()??1}),validate=(f:ReturnType<typeof fixture>)=>host.validateEdit(f.app,f.backup,f.oldApp,f.oldBackup,data,backups,origin,process.getgid?.()??1);
after(()=>{const resolved=fs.realpathSync(root);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert(path.basename(resolved).startsWith('repaid-native-wizard-'));fs.rmSync(resolved,{recursive:true,force:true});});
it('preserves actual PostgreSQL environment bytes, original keys and separate privilege roles on resume',()=>{
 const f=fixture(),before=fs.readFileSync(f.app);assert.deepEqual(initialize(f),{configured:true,engine:'postgres',existing_keys_preserved:true});validate(f);assert.deepEqual(fs.readFileSync(f.app),before);const app=parseEnv(before.toString()),migration=parseEnv(f.files['postgres-migration.env'].join('\n'));assert.equal(app.REPAID_DATABASE_ENGINE,'postgres');assert(app.REPAID_PG_URL&&migration.REPAID_PG_URL&&app.REPAID_ENCRYPTION_KEY);assert.notEqual(new URL(app.REPAID_PG_URL).username,new URL(migration.REPAID_PG_URL).username);assert(!JSON.stringify(state.summary(f.plan)).includes(app.REPAID_ENCRYPTION_KEY));
});
it('never regenerates keys or silently initializes another database when native custody files are incomplete',()=>{
 const f=fixture(),before=fs.readFileSync(f.app),retainedFiles=fs.readdirSync(f.directory).filter(file=>file!==path.basename(f.backup)).sort();fs.unlinkSync(f.backup);assert.throws(()=>initialize(f),/original custody/);assert.equal(fs.existsSync(f.backup),false);assert.deepEqual(fs.readFileSync(f.app),before);assert.deepEqual(fs.readdirSync(f.directory).sort(),retainedFiles);
});
it('rejects edited database ownership, schema, transport, engine and encryption key without changing retained custody',()=>{
 for(const [key,value]of [['REPAID_PG_URL','postgresql://different:secret@127.0.0.1:15432/repaid_live_'+'a'.repeat(24)],['REPAID_PG_SCHEMA','public'],['REPAID_PG_ALLOW_LOCAL_PLAINTEXT','0'],['REPAID_DATABASE_ENGINE','unsupported'],['REPAID_ENCRYPTION_KEY','b'.repeat(64)]]){
  const f=fixture(),original=fs.readFileSync(f.oldApp);fs.writeFileSync(f.app,fs.readFileSync(f.app,'utf8').replace(new RegExp('^'+key+'=.*$','m'),key+'='+value));assert.throws(()=>validate(f),/migration|rotation/);assert.deepEqual(fs.readFileSync(f.oldApp),original);
 }
});
it('rejects privileged web credentials, remote plaintext and invalid plan identities instead of treating them as a valid local installation',()=>{
 for(const update of [(value:string)=>value.replace(/repaid_web_/,'repaid_migrator_'),(value:string)=>value.replace('@127.0.0.1:','@database.fixture.invalid:')]){const f=fixture();fs.writeFileSync(f.app,update(fs.readFileSync(f.app,'utf8')));assert.throws(()=>initialize(f),/ownership/);}
 const f=fixture();assert.throws(()=>state.validate({...f.plan,database:'another_project'}));assert.throws(()=>state.validate({...f.plan,restore_port:f.plan.port}));assert.throws(()=>state.validate({...f.plan,data:'/var/lib/../valuable'}));
});
