import {after,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(path.join(process.cwd(),'package.json'));
const host=require('./deploy/wizard/host.cjs') as {initialize:(input:Record<string,unknown>)=>unknown};
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'repaid-secret-recovery-'));
const nativeAbsolute=(value:string)=>process.platform==='win32'?value.replaceAll('\\','/').replace(/^[A-Za-z]:/,''):value;
function fixture(name:string){const base=path.join(directory,name),data=path.join(base,'data'),backups=path.join(base,'backups');fs.mkdirSync(data,{recursive:true});fs.mkdirSync(backups);for(const child of ['objects','backup-work','restores'])fs.mkdirSync(path.join(data,child));return {base,data,backups,app:path.join(base,'app.env'),backup:path.join(base,'backup.env')};}
function initialize(value:ReturnType<typeof fixture>){return host.initialize({...value,data:nativeAbsolute(value.data),backups:nativeAbsolute(value.backups),origin:'https://installer.test.invalid',gid:process.getgid?.()??0});}
after(()=>{const resolved=fs.realpathSync(directory);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert.ok(path.basename(resolved).startsWith('repaid-secret-recovery-'));fs.rmSync(resolved,{recursive:true,force:true});});
function provision(value:ReturnType<typeof fixture>){
 const state=require('./deploy/wizard/postgres-state.cjs');
 const plan=state.create({data:nativeAbsolute(value.data),backups:nativeAbsolute(value.backups),origin:'https://installer.test.invalid',port:15432,restore_port:15433});
 const files=state.environments(plan);for(const [name,target]of [['repaid.env',value.app],['backup.env',value.backup]])fs.writeFileSync(target,files[name].join('\n')+'\n',{mode:0o640});
}
it('refuses to manufacture custody files even for an empty unprovisioned tree',()=>{const value=fixture('fresh');assert.throws(()=>initialize(value),/Original PostgreSQL/);assert.equal(fs.existsSync(value.app),false);assert.equal(fs.existsSync(value.backup),false);});
it('refuses missing application custody and preserves original backup configuration and objects',()=>{const value=fixture('missing-app');provision(value);const retained=fs.readFileSync(value.backup);fs.writeFileSync(path.join(value.data,'objects','retained'),'original object');fs.unlinkSync(value.app);assert.throws(()=>initialize(value),/Original PostgreSQL/);assert.equal(fs.existsSync(value.app),false);assert.deepEqual(fs.readFileSync(value.backup),retained);assert.equal(fs.readFileSync(path.join(value.data,'objects','retained'),'utf8'),'original object');});
it('refuses missing backup custody without replacing the application key',()=>{const value=fixture('missing-backup');provision(value);const retained=fs.readFileSync(value.app);fs.unlinkSync(value.backup);assert.throws(()=>initialize(value),/original custody/);assert.equal(fs.existsSync(value.backup),false);assert.deepEqual(fs.readFileSync(value.app),retained);});
it('refuses replacement credentials when retained encrypted recovery exists',()=>{const value=fixture('retained');fs.writeFileSync(path.join(value.backups,'retained'),'original encrypted evidence');assert.throws(()=>initialize(value),/Original PostgreSQL/);assert.equal(fs.readFileSync(path.join(value.backups,'retained'),'utf8'),'original encrypted evidence');assert.equal(fs.existsSync(value.app),false);assert.equal(fs.existsSync(value.backup),false);});
it('resumes complete native custody without modifying any private environment bytes',()=>{const value=fixture('resume');provision(value);const before=[fs.readFileSync(value.app),fs.readFileSync(value.backup)];initialize(value);initialize(value);assert.deepEqual([fs.readFileSync(value.app),fs.readFileSync(value.backup)],before);});
