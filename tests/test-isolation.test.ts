import {it,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const privateRoot=fs.realpathSync(process.env.REPAID_TEST_WORKSPACE!),directory=fs.mkdtempSync(path.join(privateRoot,'runner-isolation-'));
after(()=>{const resolved=fs.realpathSync(directory);assert.equal(path.dirname(resolved),privateRoot);assert.ok(path.basename(resolved).startsWith('runner-isolation-'));fs.rmSync(resolved,{recursive:true,force:true});});
function probe(environment:NodeJS.ProcessEnv,script='process.stdout.write("preload-accepted")'){
 return spawnSync(process.execPath,['--import','tsx','--import','./scripts/test-environment.cjs','--input-type=module','--eval',script],{encoding:'utf8',windowsHide:true,timeout:20000,env:environment});
}
it('allocates private fixture storage before native imports without creating database files',()=>{
 const environment:NodeJS.ProcessEnv={...process.env};delete environment.REPAID_DATA_DIR;delete environment.REPAID_TEST_DEFAULT_DATA_DIR;
 const child=probe(environment,"process.stdout.write(JSON.stringify({directory:process.env.REPAID_DATA_DIR,files:(await import('node:fs')).readdirSync(process.env.REPAID_DATA_DIR)}))");assert.equal(child.status,0,child.stderr);
 const result=JSON.parse(child.stdout),folder=fs.realpathSync(result.directory);assert.ok(folder.startsWith(privateRoot+path.sep));assert.ok(path.basename(folder).startsWith('repaid-test-default-'));assert.deepEqual(result.files,[]);
});
it('rejects an explicitly configured business directory before evaluating the test module',()=>{
 const child=probe({...process.env,REPAID_DATA_DIR:path.resolve('data')});assert.notEqual(child.status,0);assert.match(child.stderr,/Test data must stay inside/);assert.equal(child.stdout,'');
});
it('rejects a test workspace configured as the business directory',()=>{
 const child=probe({...process.env,REPAID_TEST_WORKSPACE:path.resolve('data')});assert.notEqual(child.status,0);assert.match(child.stderr,/Test workspace must be separate/);assert.equal(child.stdout,'');
});
it('rejects a test-workspace junction into the business directory',()=>{
 const link=path.join(directory,'workspace-business-link');fs.symlinkSync(path.resolve('data'),link,process.platform==='win32'?'junction':'dir');try{const child=probe({...process.env,REPAID_TEST_WORKSPACE:link});assert.notEqual(child.status,0);assert.match(child.stderr,/Test workspace must be separate/);assert.equal(child.stdout,'');}finally{fs.unlinkSync(link);}
});
it('rejects a private-workspace junction that resolves outside disposable storage',()=>{
 const link=path.join(directory,'business-link');fs.symlinkSync(path.resolve('data'),link,process.platform==='win32'?'junction':'dir');try{const child=probe({...process.env,REPAID_DATA_DIR:link});assert.notEqual(child.status,0);assert.match(child.stderr,/Test data must stay inside/);assert.equal(child.stdout,'');}finally{fs.unlinkSync(link);}
});
it('rejects a nonexistent external data override before evaluating native code',()=>{
 const child=probe({...process.env,REPAID_DATA_DIR:path.join(directory,'nonexistent')});assert.notEqual(child.status,0);assert.match(child.stderr,/Test data must stay inside/);assert.equal(child.stdout,'');
});
it('accepts an existing private nested fixture directory without creating database files',()=>{
 const target=path.join(directory,'new','nested');fs.mkdirSync(target,{recursive:true});const child=probe({...process.env,REPAID_DATA_DIR:target});assert.equal(child.status,0,child.stderr);assert.equal(child.stdout,'preload-accepted');assert.deepEqual(fs.readdirSync(target),[]);
});
