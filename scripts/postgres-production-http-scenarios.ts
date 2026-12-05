import {stopAcceptanceProcess} from './acceptance-process';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn,spawnSync,type ChildProcess} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import installation from '../deploy/wizard/postgres-state.cjs';
import {createPostgresDatabase,type PostgresDatabase} from '../src/lib/db/postgres';
import {bootstrapPostgresOwner} from '../src/lib/db/pg-bootstrap';
import {verifyPostgresRuntimeRole} from '../src/lib/db/pg-runtime-activation';

/** Exercises the actual production selector, SQL roles and Secure cookies over
 * a private TLS gateway. This is disposable acceptance, never server deployment. */
export async function postgresProductionHttpAcceptance(options:{app:string;work:string;source:string;check:(label:string)=>void;browser:boolean}){
 const base=new URL(options.source);if(!['127.0.0.1','localhost','[::1]'].includes(base.hostname))throw Error('Isolated loopback production acceptance required');
 const privateRoot=fs.mkdtempSync(path.join(options.work,'native-production-'));fs.chmodSync(privateRoot,0o700);
 const data=path.join(privateRoot,'data'),objects=path.join(privateRoot,'objects');fs.mkdirSync(data);fs.mkdirSync(objects);
 const plan=installation.create({port:Number(base.port||5432),restore_port:Number(base.port||5432)+1,data:'/var/lib/repaid-test',backups:'/var/backups/repaid-test',origin:'https://127.0.0.1:3045'}),password=randomBytes(24).toString('hex');
 const admin=createPostgresDatabase({connectionString:base.toString(),allowLocalPlaintext:true,statementTimeoutMs:300000}),pools:PostgresDatabase[]=[];let roles=false,created=false,child:ChildProcess|undefined,gateway:https.Server|undefined;
 const log=fs.openSync(path.join(privateRoot,'application.log'),'a');
 const url=(role:'web'|'migrator')=>{const value=new URL(base);value.pathname='/'+plan.database;value.username=plan.roles[role].name;value.password=plan.roles[role].password;return value.toString();};
 try{
  await admin.transaction(async()=>{await admin.query("SELECT set_config('log_statement','none',true),set_config('log_min_error_statement','panic',true),set_config('log_parameter_max_length_on_error','0',true)");for(const sql of installation.roleStatements(plan))await admin.query(sql);});roles=true;
  await admin.query(installation.databaseCreate(plan));created=true;await admin.query(installation.databaseMarker(plan));
  const migration=createPostgresDatabase({connectionString:url('migrator'),allowLocalPlaintext:true,statementTimeoutMs:300000});pools.push(migration);
  await bootstrapPostgresOwner(migration,'repaid',{email:'production@fixture.invalid',password,name:'Native production owner'});for(const sql of installation.grants(plan))await migration.query(sql);
  const web=createPostgresDatabase({connectionString:url('web'),allowLocalPlaintext:true});
  pools.push(web);
  const posting='repaid.book_commit_posting(bigint,bigint,text,bigint,text,text,text)',webRole='"'+plan.roles.web.name+'"';
  const rejectsLedgerGrants=async(change:string,restore:string)=>{
   await migration.query(change);
   try{await assert.rejects(verifyPostgresRuntimeRole(web,'repaid'),/ledger privileges differ/);}
   finally{await migration.query(restore);}
  };
  await verifyPostgresRuntimeRole(web,'repaid');
  await rejectsLedgerGrants(`REVOKE EXECUTE ON FUNCTION ${posting} FROM ${webRole}`,`GRANT EXECUTE ON FUNCTION ${posting} TO ${webRole}`);
  await rejectsLedgerGrants(`GRANT EXECUTE ON FUNCTION ${posting} TO PUBLIC`,`REVOKE EXECUTE ON FUNCTION ${posting} FROM PUBLIC`);
  await rejectsLedgerGrants(`GRANT UPDATE(amount) ON repaid.book_lines TO ${webRole}`,`REVOKE UPDATE(amount) ON repaid.book_lines FROM ${webRole}`);
  options.check('production readiness rejects missing posting access, public execution and column-level ledger writes');
  const openssl=process.env.REPAID_TEST_OPENSSL_BIN??['D:/Program Files/Git/usr/bin/openssl.exe','C:/Program Files/Git/usr/bin/openssl.exe','/usr/bin/openssl'].find(file=>fs.existsSync(file));if(!openssl)throw Error('Existing OpenSSL required for private TLS acceptance');
  const certificate=path.join(privateRoot,'certificate.pem'),key=path.join(privateRoot,'key.pem'),certificateResult=spawnSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',certificate],{stdio:'ignore',windowsHide:true,timeout:30000});assert.equal(certificateResult.status,0,'Private TLS fixture generation failed');fs.chmodSync(key,0o600);const ca=fs.readFileSync(certificate);
  const environment:NodeJS.ProcessEnv={...process.env,NODE_ENV:'production',REPAID_DATABASE_ENGINE:'postgres',REPAID_PG_INTEGRATION:'0',REPAID_PG_URL:url('web'),REPAID_PG_SCHEMA:'repaid',REPAID_PG_ALLOW_LOCAL_PLAINTEXT:'1',REPAID_ENCRYPTION_KEY:plan.encryption_key,REPAID_DATA_DIR:data,REPAID_OBJECT_DIR:objects,REPAID_ATTACHMENT_STORAGE:'filesystem',REPAID_DEMO_MODE:'0',REPAID_COOKIE_SECURE:'1',APP_ORIGIN:plan.origin};delete environment.REPAID_PG_TEST_ADMIN_URL;delete environment.REPAID_PG_TEST_URL;delete environment.REPAID_PG_TEST_DATABASE;
  child=spawn(process.execPath,[path.join(options.app,'node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','--port','3044'],{cwd:options.app,env:environment,windowsHide:true,stdio:['ignore',log,log]});
  let healthy=false;for(let i=0;i<120;i++){if(child.exitCode!=null||child.signalCode!=null)throw Error('Native production acceptance process exited');try{const response=await fetch('http://127.0.0.1:3044/api/health/ready',{signal:AbortSignal.timeout(1000)}),value=await response.json();if(response.ok&&value.application_wide_ready===true&&value.integration_only===false){healthy=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,500));}assert.equal(healthy,true,'Native production runtime failed readiness');
  gateway=https.createServer({cert:ca,key:fs.readFileSync(key)},(incoming,outgoing)=>{const upstream=http.request({hostname:'127.0.0.1',port:3044,path:incoming.url,method:incoming.method,headers:{...incoming.headers,'x-forwarded-proto':'https'}},response=>{if(outgoing.destroyed){response.destroy();return;}outgoing.writeHead(response.statusCode??502,response.headers);response.on('error',()=>outgoing.destroy());response.pipe(outgoing);});upstream.on('error',()=>{if(outgoing.destroyed||outgoing.writableEnded)return;if(outgoing.headersSent){outgoing.destroy();return;}outgoing.writeHead(502);outgoing.end();});incoming.on('aborted',()=>upstream.destroy());incoming.on('error',()=>upstream.destroy());outgoing.on('close',()=>{if(!outgoing.writableEnded)upstream.destroy();});incoming.pipe(upstream);});gateway.listen(3045,'127.0.0.1');await once(gateway,'listening');
  const request=(route:string,method='GET',body?:unknown,cookie?:string,id?:string)=>new Promise<{status:number;headers:http.IncomingHttpHeaders;text:string}>((resolve,reject)=>{const outgoing=https.request(plan.origin+route,{method,ca,headers:{Origin:plan.origin,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...(id?{'Idempotency-Key':id}:{})}},response=>{let text='';response.setEncoding('utf8');response.on('data',value=>{text+=value;});response.on('end',()=>resolve({status:response.statusCode??0,headers:response.headers,text}));});outgoing.on('error',reject);outgoing.setTimeout(15000,()=>outgoing.destroy(Error('Private production request timed out')));outgoing.end(body?JSON.stringify(body):undefined);});
  assert.equal((await request('/api/customers')).status,401);const login=await request('/api/auth/login','POST',{email:'production@fixture.invalid',password});assert.equal(login.status,200);const cookie=login.headers['set-cookie']?.[0]??'';assert.match(cookie,/;\s*Secure/i);assert.match(cookie,/HttpOnly/i);
  const session=cookie.split(';')[0],body={last_name:'Production PostgreSQL customer',salutation:'mr'},createdCustomer=await request('/api/customers','POST',body,session,'production-customer-once');assert.equal(createdCustomer.status,200,createdCustomer.text);assert.equal((await request('/api/customers','POST',body,session,'production-customer-once')).text,createdCustomer.text);
  const factor=await request('/api/auth/totp','GET',undefined,session);
  assert.equal(factor.status,200,factor.text);assert.deepEqual(JSON.parse(factor.text),{enabled:false});
  assert.equal((await request('/workspace','GET',undefined,session)).status,200);assert.equal((await request('/api/system/database','GET',undefined,session)).status,200);const ready=await request('/api/health/ready');assert.equal(ready.status,200);assert.equal(JSON.parse(ready.text).application_wide_ready,true);
  assert.equal((await migration.query('SELECT count(*) n FROM repaid.customers')).rows[0].n,'1');assert.equal((await migration.query("SELECT count(*) n FROM repaid.operation_receipts WHERE operation='customer.create'")).rows[0].n,'1');assert.deepEqual(fs.readdirSync(data),[]);options.check('real native production namespace, least-privilege SQL role, HTTPS Secure login, durable write replay and zero historical local storage files');
  const workingBranch=(await migration.query('SELECT id FROM repaid.branches WHERE is_active=1 ORDER BY id LIMIT 1')).rows[0];
  const year=new Date().getUTCFullYear();
  const postAccounting=async(body:Record<string,unknown>,key:string)=>{
   const response=await request('/api/accounting','POST',body,session,key);
   assert.equal(response.status,200,response.text);
   return JSON.parse(response.text);
  };
  await postAccounting({action:'initialize_chart'},'production-book-chart');
  await postAccounting({action:'create_period',period:{name:'Production fixture year',start_date:year+'-01-01',end_date:year+'-12-31'}},'production-book-period');
  const draft=await postAccounting({action:'draft',branch_id:Number(workingBranch.id),posting_date:year+'-01-02',memo:'Restricted role ledger fixture',lines:[{account_code:'1000',debit:125},{account_code:'4000',credit:125}]},'production-book-draft');
  await postAccounting({action:'post',id:draft.id,expected_hash:draft.request_hash},'production-book-post');
  const books=await migration.query('SELECT amount FROM repaid.book_lines WHERE journal_id=$1 ORDER BY position',[draft.id]);
  assert.deepEqual(books.rows,[{amount:'125'},{amount:'-125'}]);
  assert.equal((await migration.query("SELECT has_table_privilege($1,'repaid.book_lines','INSERT') allowed",[plan.roles.web.name])).rows[0].allowed,false);
  assert.equal((await migration.query('SELECT count(*) n FROM repaid.book_import_differences')).rows[0].n,'0');
  options.check('production HTTPS posting updates the new book atomically under the restricted web role');
  const account=await request('/api/users','POST',{name:'Production multi-role fixture',email:'production.roles@fixture.invalid',password,roles:['accountant','inventory'],branch_id:Number(workingBranch.id)},session,'production-multi-role-create');
  assert.equal(account.status,201,account.text);
  const accountId=JSON.parse(account.text).id;
  assert.deepEqual(JSON.parse(account.text).roles,['accountant','inventory']);
  const edit=await request('/api/users/'+accountId,'PATCH',{roles:['accountant','technician'],expected_role_revision:0},session,'production-multi-role-edit');
  assert.equal(edit.status,200,edit.text);
  const stored=(await migration.query('SELECT role,additional_roles,role_revision FROM repaid.users WHERE id=$1',[accountId])).rows[0];
  assert.deepEqual(stored,{role:'accountant',additional_roles:['technician'],role_revision:'1'});
  options.check('production HTTPS account creation and role update pass PostgreSQL checks under the restricted web role');
  const policyRoute='/api/settings/panel-access';
  const policy=await request(policyRoute,'POST',{scope:'role',subject:'technician',version:0,rules:{'/customers':'block'}},session,'production-panel-role');
  assert.equal(policy.status,200,policy.text);
  const staffLogin=await request('/api/auth/login','POST',{email:'production.roles@fixture.invalid',password});
  assert.equal(staffLogin.status,200,staffLogin.text);
  const staff=staffLogin.headers['set-cookie']?.[0]?.split(';')[0];
  assert.ok(staff);
  assert.equal((await request('/api/customers','GET',undefined,staff)).status,403);
  assert.equal((await request('/dashboard','GET',undefined,staff)).status,200);
  options.check('the production web role persists owner rules and enforces them for a multi-role employee over HTTPS');
  if(options.browser){const {chromium}=await import('playwright-core'),chrome=process.env.CHROME_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','D:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(file=>fs.existsSync(file));if(!chrome)throw Error('Existing Chromium required');const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--no-sandbox']});try{const context=await browser.newContext({ignoreHTTPSErrors:true}),page=await context.newPage(),errors:string[]=[];page.on('pageerror',error=>errors.push(error.name));await page.goto(plan.origin+'/login');await page.locator('input[name=email]').fill('production@fixture.invalid');await page.locator('input[name=password]').fill(password);await page.locator('button[type=submit]').click();await page.waitForURL('**/customers');await page.goto(plan.origin+'/workspace');await page.setViewportSize({width:1440,height:900});await page.locator('aside a[href="/settings"]').first().click();await page.waitForURL('**/settings');await page.getByRole('heading',{name:'تنظیمات',exact:true}).waitFor({state:'visible'});options.check('production sidebar opens full Settings without migration redirects');await page.goto(plan.origin+'/workspace');for(const width of [320,375,768,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}assert.equal(errors.length,0);await page.screenshot({path:path.join(privateRoot,'production-workspace.png'),fullPage:true});await context.close();options.check('actual production HTTPS browser login and workspace at four viewport sizes');}finally{await browser.close();}}
 }finally{
  if(gateway){gateway.closeAllConnections();await new Promise<void>((resolve,reject)=>gateway!.close(error=>error?reject(error):resolve()));}
  await stopAcceptanceProcess(child);
  fs.closeSync(log);for(const pool of pools)await pool.close();try{if(created){const current=(await admin.query("SELECT shobj_description(oid,'pg_database') marker FROM pg_database WHERE datname=$1",[plan.database])).rows[0];assert.equal(current?.marker,installation.marker(plan));await admin.query('DROP DATABASE "'+plan.database+'" WITH (FORCE)');}if(roles)for(const role of ['web','migrator','backup','queue'])await admin.query('DROP ROLE "'+plan.roles[role].name+'"');}finally{await admin.close();}
 }
}
