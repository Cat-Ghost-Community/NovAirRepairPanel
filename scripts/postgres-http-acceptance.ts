import {stopAcceptanceProcess} from './acceptance-process';
import {fmtDate} from '../src/lib/format';
import {postgresReturnsHttpAcceptance,postgresReturnsBrowserAcceptance} from './postgres-returns-http-scenarios';
import {postgresProductionHttpAcceptance} from './postgres-production-http-scenarios';
import {postgresServiceCreditHttpAcceptance,postgresServiceCreditBrowserAcceptance} from './postgres-service-credit-http-scenarios';
import {postgresRecoveryHttpAcceptance,postgresRecoveryBrowserAcceptance} from './postgres-recovery-http-scenarios';
import {postgresSalesHttpAcceptance,postgresSalesBrowserAcceptance} from './postgres-sales-http-scenarios';
import {postgresTransferHttpAcceptance,postgresTransferBrowserAcceptance} from './postgres-transfer-http-scenarios';
import {postgresManagedHttpAcceptance,postgresIntakeBrowserAcceptance,postgresQuickIntakeBrowserAcceptance} from './postgres-managed-http-scenarios';
import {postgresDomainHttpAcceptance} from './postgres-domain-http-scenarios';
import {createRequire} from 'node:module';
import {postgresRepairWorkHttpAcceptance,postgresRepairWorkBrowserAcceptance} from './postgres-repair-work-http-scenarios';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn,execFileSync,type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {createPostgresDatabase} from '../src/lib/db/postgres';
import {applyPostgresMigrations} from '../src/lib/db/pg-migrations';
import {postgresRelation} from '../src/lib/db/postgres-auth';
import {hashLoginPassword} from '../src/lib/credential-verification';
import {postgresFinancialHttpScenarios} from './postgres-financial-http-scenarios';
import {auditPostgresHttpRoutes,trackPostgresHttpScenarios} from './postgres-route-http-audit';
import {postgresOperationalHttpScenarios,postgresOperationalBrowserScenario,deviceSupportHttpAcceptance} from './postgres-operational-http-scenarios';
import {postgresChatHttpAcceptance,postgresChatBrowserAcceptance} from './postgres-chat-http-scenarios';
import {postgresMergeHttpAcceptance,postgresMergeBrowserAcceptance} from './postgres-merge-http-scenarios';
import {postgresAppointmentsHttpAcceptance} from './postgres-appointments-http-scenarios';
import {postgresComplaintsHttpAcceptance,postgresComplaintsBrowserAcceptance} from './postgres-complaints-http-scenarios';
import {postgresRepairHttpAcceptance,postgresRepairBrowserAcceptance} from './postgres-repair-http-scenarios';
import {postgresRepairNotesHttpAcceptance,postgresRepairNotesBrowserAcceptance} from './postgres-repair-notes-http-scenarios';
import {postgresRepairAssignmentHttpAcceptance,postgresRepairAssignmentBrowserAcceptance} from './postgres-repair-assignment-http-scenarios';

async function main(){
 const source=process.env.REPAID_PG_TEST_ADMIN_URL;if(!source)throw Error('Explicit isolated PostgreSQL test service required');
 const url=new URL(source);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('HTTP acceptance requires a loopback disposable service');
 const suffix=randomBytes(12).toString('hex'),name='repaid_phase01_'+suffix,schema='repaid_integration_'+suffix,admin=createPostgresDatabase({connectionString:source,allowLocalPlaintext:true,statementTimeoutMs:120000});
 const root=fs.realpathSync('.'),work=fs.mkdtempSync(path.join(os.tmpdir(),'repaid-pg-http-')),app=path.join(work,'application'),data=path.join(work,'unexpected-local-data');fs.chmodSync(work,0o700);fs.mkdirSync(app);fs.mkdirSync(data);console.log('Private isolated evidence: '+work);
 const port=process.env.PG_HTTP_PORT??'3044';
 assert(/^\d{4,5}$/.test(port)&&Number(port)<=65535,'Use a valid local acceptance port');
 const log=fs.openSync(path.join(work,'application.log'),'a'),checks:string[]=[],password=randomBytes(24).toString('hex'),origin='http://127.0.0.1:'+port;let child:ChildProcess|undefined,db:ReturnType<typeof createPostgresDatabase>|undefined,created=false;
 const check=(label:string)=>{checks.push(label);console.log('PASS '+label);};
 try{
  await admin.query('CREATE DATABASE "'+name+'"');created=true;url.pathname='/'+name;db=createPostgresDatabase({connectionString:url.toString(),allowLocalPlaintext:true});await applyPostgresMigrations(db,schema,{targetVersion:1});const table=(n:string)=>postgresRelation(schema,n);
  await db.query(`INSERT INTO ${table('branches')}(id,name,code) VALUES(1,'شعبهٔ یک','ONE'),(2,'شعبهٔ دو','TWO')`);
  // This fixture starts with no financial documents. Preserve its actual empty
  // source watermark before installing immutable runtime guards.
  await db.query(`INSERT INTO ${table('accounting_cutover')}(id,watermarks_json) VALUES(1,'{}')`);
  const hash=await hashLoginPassword(password);await db.query(`INSERT INTO ${table('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'مدیر آزمون','owner@pg.invalid',$1,'owner',1),(2,'کارمند یک','one@pg.invalid',$1,'reception',1),(3,'کارمند دو','two@pg.invalid',$1,'reception',2),(4,'Synthetic reviewer','reviewer@pg.invalid',$1,'admin',1)`,[hash]);await db.query(`INSERT INTO ${table('settings')}(key,value) VALUES('default_credit_limit','1234567'),('currency_unit','rial')`);
  await db.query(`INSERT INTO ${table('users')}(id,name,email,password_hash,role,branch_id) VALUES(5,'HTTP Technician One','tech-one@pg.invalid',$1,'technician',1),(6,'HTTP Technician Two','tech-two@pg.invalid',$1,'technician',1),(7,'HTTP Technician Foreign','tech-foreign@pg.invalid',$1,'technician',2)`,[hash]);
  await db.query(`INSERT INTO ${table('users')}(id,name,email,password_hash,role,branch_id) VALUES(8,'HTTP Repair Manager','repair-manager@pg.invalid',$1,'repair_manager',1)`,[hash]);
  await db.query(`INSERT INTO ${table('users')}(id,name,email,password_hash,role,branch_id) SELECT 999+n,'HTTP Bulk Technician '||lpad(n::text,3,'0'),'bulk-'||n::text||'@pg.invalid',$1,'technician',1 FROM generate_series(1,201) n`,[hash]);
  await db.query(`INSERT INTO ${table('suppliers')}(id,name) VALUES(1,'Synthetic HTTP supplier')`);await db.query(`INSERT INTO ${table('parts')}(id,name,quantity_precision,avg_cost,purchase_price) VALUES(1,'HTTP purchased part',6,0,0)`);await db.query(`INSERT INTO ${table('inventory_locations')}(id,name,branch_id,is_default) VALUES(1,'HTTP warehouse',1,1)`);await applyPostgresMigrations(db,schema);
  const files=execFileSync('git',['ls-files','-co','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
  for(const relative of new Set(files)){if(!fs.existsSync(relative)||/\.mdx?$/i.test(relative)||relative.startsWith('.agents/')||relative.startsWith('.claude/')||relative.startsWith('.claude-plugin/')||relative==='imanpng.PNG'||relative.startsWith('data/')||relative.startsWith('node_modules/')||relative.startsWith('.next/')||!fs.statSync(relative).isFile())continue;const target=path.join(app,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(relative,target);}
  fs.symlinkSync(path.join(root,'node_modules'),path.join(app,'node_modules'),process.platform==='win32'?'junction':'dir');
  const objects=path.join(work,'objects');fs.mkdirSync(objects,{mode:0o700});
  const environment:NodeJS.ProcessEnv={...process.env,REPAID_DATABASE_ENGINE:'postgres',REPAID_PG_INTEGRATION:'1',REPAID_PG_URL:url.toString(),REPAID_PG_SCHEMA:schema,REPAID_DATA_DIR:data,REPAID_ATTACHMENT_STORAGE:'filesystem',REPAID_OBJECT_DIR:objects,REPAID_ENCRYPTION_KEY:randomBytes(32).toString('hex'),REPAID_DEMO_MODE:'0',REPAID_COOKIE_SECURE:'0',APP_ORIGIN:origin,NEXT_BUILD_CPUS:'1',NEXT_TELEMETRY_DISABLED:'1',NODE_ENV:'production'};
  delete environment.REPAID_PG_TEST_ADMIN_URL;
  if(process.env.PG_HTTP_DEV!=='1'){
   if(process.env.PG_HTTP_BUILD_CACHE){
    const cache=fs.realpathSync(process.env.PG_HTTP_BUILD_CACHE),relative=path.relative(fs.realpathSync(process.env.REPAID_TEST_WORKSPACE??''),cache);
    assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),'Build reuse is restricted to this private acceptance workspace');assert(fs.statSync(path.join(cache,'.next/BUILD_ID')).isFile());
    const runtimeInput=(name:string)=>name.startsWith('src/')||name.startsWith('public/')||/^(?:package(?:-lock)?\.json|next\.config\.[a-z]+|tsconfig\.json|postcss\.config\.[a-z]+|tailwind\.config\.[a-z]+)$/.test(name);
    const inputs=[...new Set(files.filter(name=>runtimeInput(name)&&! /\.mdx?$/i.test(name)&&fs.existsSync(name)&&fs.statSync(name).isFile()))].sort(),previous=[...fs.readdirSync(cache).filter(name=>runtimeInput(name)&&fs.statSync(path.join(cache,name)).isFile()),...['src','public'].flatMap(folder=>fs.readdirSync(path.join(cache,folder),{recursive:true}).filter((name):name is string=>typeof name==='string').map(name=>folder+'/'+name.replaceAll('\\','/')).filter(name=>fs.statSync(path.join(cache,name)).isFile()))].sort();
    assert.deepEqual(previous,inputs,'Cached runtime file set differs');for(const input of inputs)assert.deepEqual(fs.readFileSync(path.join(cache,input)),fs.readFileSync(input),'Cached runtime input differs: '+input);
    fs.cpSync(path.join(cache,'.next'),path.join(app,'.next'),{recursive:true,errorOnExist:true,force:false});check('reused actual production build after byte-for-byte verification of every runtime source, public asset and build configuration');
   }else{
    const build=spawn(process.execPath,[path.join(app,'node_modules/next/dist/bin/next'),'build','--webpack'],{cwd:app,env:environment,windowsHide:true,stdio:['ignore',log,log]});const [code]=await once(build,'exit');assert.equal(code,0,'Isolated production build failed; inspect private application log');check('isolated production build');
   }
  }
  const args=process.env.PG_HTTP_DEV==='1'?['dev','--webpack']:['start'];child=spawn(process.execPath,[path.join(app,'node_modules/next/dist/bin/next'),...args,'--hostname','127.0.0.1','--port',port],{cwd:app,env:{...environment,NODE_ENV:process.env.PG_HTTP_DEV==='1'?'development':'production'},windowsHide:true,stdio:['ignore',log,log]});
  let healthy=false;for(let i=0;i<120;i++){if(child.exitCode!=null||child.signalCode!=null)throw Error('Isolated Next process exited');try{const response=await fetch(origin+'/api/health',{signal:AbortSignal.timeout(2000)});const body=await response.json();if(response.ok&&body.engine==='postgres'&&body.integration_only===true){healthy=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,500));}assert.ok(healthy,'PostgreSQL application never became healthy');check('actual PostgreSQL website health');
  const scenarioCoverage=process.env.PG_HTTP_ROUTE_AUDIT==='1'?trackPostgresHttpScenarios():undefined;
  const request=async(route:string,method='GET',body?:unknown,cookie?:string,key?:string)=>{
   const response=await fetch(origin+route,{method,redirect:'manual',headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},body:body?JSON.stringify(body):undefined});
   scenarioCoverage?.record(route,method,response.status);
   return response;
  };
  const login=async(email:string)=>{const response=await request('/api/auth/login','POST',{email,password});assert.equal(response.status,200);const raw=response.headers.get('set-cookie')??'';assert.match(raw,/HttpOnly/i);assert.match(raw,/SameSite=lax/i);return raw.split(';')[0];};
  assert.equal((await request('/api/customers')).status,401);assert.equal((await request('/api/customers','GET',undefined,'repaid_session='+'a'.repeat(48))).status,401);check('unauthorized and forged sessions denied');
  const owner=await login('owner@pg.invalid'),one=await login('one@pg.invalid'),two=await login('two@pg.invalid'),reviewer=await login('reviewer@pg.invalid');
  const technicianDashboard=await request('/dashboard','GET',undefined,await login('tech-one@pg.invalid'));
  assert.equal(technicianDashboard.status,200);
  assert.equal((await request('/dashboard','GET',undefined,one)).status,200);
  const panelAccess='/api/settings/panel-access';
  assert.equal((await request(panelAccess+'?scope=role&subject=reception','GET',undefined,reviewer)).status,403);
  const saveAccess=async(scope:string,subject:string,version:number,rules:Record<string,string>)=>{
   const response=await request(panelAccess,'POST',{scope,subject,version,rules},owner,'http-panel-'+scope+'-'+version);
   assert.equal(response.status,200,await response.text());
  };
  await saveAccess('role','reception',0,{'/customers':'block','/dashboard':'hide'});
  assert.equal((await request('/api/customers','GET',undefined,one)).status,403);
  assert.equal((await request('/dashboard','GET',undefined,one)).status,200);
  await saveAccess('user','2',0,{'/customers':'allow'});
  assert.equal((await request('/api/customers','GET',undefined,one)).status,200);
  assert.equal((await request('/api/customers','GET',undefined,two)).status,403);
  await saveAccess('role','reception',1,{});
  await saveAccess('user','2',1,{});
  check('staff dashboards load and owner sidebar rules distinguish hidden links, blocked APIs and per-user access');
  const routeAudit=process.env.PG_HTTP_ROUTE_AUDIT==='1'?await auditPostgresHttpRoutes(origin,owner):undefined;
  if(routeAudit){
   fs.writeFileSync(path.join(work,'route-audit.json'),JSON.stringify(routeAudit,null,2));
   const summary=`HTTP inventory exercised ${routeAudit.handlers} handlers and ${routeAudit.pages} pages across ${routeAudit.probes.length} probes`;
   if(routeAudit.failures.length)console.error(`${summary}, with ${routeAudit.failures.length} unexpected responses`);
   else check(summary);
  }
  // Authenticated server-component redirects may be streamed with status 200.
  // The browser scenario below verifies the actual final destination.
  const home=await request('/','GET',undefined,owner);assert.ok([200,307].includes(home.status));
  const signedOutHome=await request('/');assert.equal(signedOutHome.status,307);const loginLocation=signedOutHome.headers.get('location');assert.ok(loginLocation);assert.equal(new URL(loginLocation,origin).pathname,'/login');check('native home protects unauthenticated access');
  const techOne=await login('tech-one@pg.invalid'),techTwo=await login('tech-two@pg.invalid'),techForeign=await login('tech-foreign@pg.invalid');
  assert.equal((await request('/api/customers','HEAD',undefined,owner)).status,200);
  const payload={first_name:'مشتری HTTP',last_name:'Fixture',mobile:'09120010001',credit_limit:'9007199254740991'};
  const response=await request('/api/customers','POST',payload,owner,'http-create-one');assert.equal(response.status,200);const saved=await response.json();assert.equal(saved.code,'C0001');assert.equal(saved.redirect,'/customers/'+saved.id);
  const persisted=(await db.query(`SELECT * FROM ${table('customers')} WHERE id=$1`,[saved.id])).rows[0];assert.equal(persisted.first_name,payload.first_name);assert.equal(String(persisted.credit_limit),'9007199254740991');assert.equal(Number(persisted.branch_id),1);assert.equal(Number((await db.query(`SELECT COUNT(*) n FROM ${table('accounting_journals')}`)).rows[0].n),0);check('real customer create and exact persisted value; no invented journal');
  assert.deepEqual(await (await request('/api/customers','POST',payload,owner,'http-create-one')).json(),saved);assert.equal((await request('/api/customers','POST',{...payload,first_name:'تغییر'},owner,'http-create-one')).status,409);
  assert.equal((await request('/api/customers/'+saved.id,'GET',undefined,one)).status,200);assert.equal((await request('/api/customers/'+saved.id,'GET',undefined,two)).status,404);assert.equal((await request('/api/customers?branch_id=2','GET',undefined,one)).status,403);check('durable replay/payload binding and direct branch authorization');
  const concurrent=await Promise.all(Array.from({length:6},()=>request('/api/customers','POST',{last_name:'Fixture',first_name:'همزمان',mobile:'09120010002'},owner,'http-concurrent')));for(const item of concurrent)assert.equal(item.status,200);const identities=await Promise.all(concurrent.map(item=>item.json()));assert.equal(new Set(identities.map(item=>item.id)).size,1);check('six actual concurrent HTTP requests commit one customer');
  const branchTwo=await request('/api/customers','POST',{last_name:'Fixture',first_name:'فقط شعبه دو',mobile:'09120010003'},two,'http-branch-two');assert.equal(branchTwo.status,200);const b=await branchTwo.json();assert.equal((await request('/api/customers/'+b.id,'GET',undefined,one)).status,404);assert.equal((await request('/api/customers/'+b.id,'GET',undefined,owner)).status,200);check('staff isolated; manager sees both branches');
  const before=(await db.query(`SELECT COUNT(*) n FROM ${table('customers')}`)).rows[0].n;
  await db.query(`CREATE FUNCTION "${schema}".http_injected_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.action='create' AND NEW.entity='customer' THEN RAISE EXCEPTION 'injected audit failure' USING ERRCODE='23514'; END IF; RETURN NEW; END$$`);await db.query(`CREATE TRIGGER http_injected_audit_failure BEFORE INSERT ON ${table('audit_logs')} FOR EACH ROW EXECUTE FUNCTION "${schema}".http_injected_audit_failure()`);
  const failed=await request('/api/customers','POST',{last_name:'Fixture',first_name:'اتمیک',mobile:'09120010004'},owner,'http-rollback');assert.ok(failed.status>=400);assert.equal((await db.query(`SELECT COUNT(*) n FROM ${table('customers')}`)).rows[0].n,before);
  await db.query(`DROP TRIGGER http_injected_audit_failure ON ${table('audit_logs')}`);await db.query(`DROP FUNCTION "${schema}".http_injected_audit_failure()`);assert.equal((await request('/api/customers','POST',{last_name:'Fixture',first_name:'اتمیک',mobile:'09120010004'},owner,'http-rollback')).status,200);check('actual audit failure rolls mutation back; same key safely retries');
  assert.equal((await request('/api/payroll','POST',{},owner)).status,400);const cross=await fetch(origin+'/api/customers',{method:'POST',headers:{Origin:'https://foreign.invalid',Cookie:owner,'Content-Type':'application/json'},body:JSON.stringify(payload)});assert.equal(cross.status,403);check('invalid native payroll commands rejected and same-origin enforcement retained');
  const missingOrigin=await fetch(origin+'/api/settings',{method:'POST',headers:{Cookie:owner,'Content-Type':'application/json'},body:'{}'});
  const trackingPage=await request('/track','GET');
  assert.equal(missingOrigin.status,403);
  assert.equal(trackingPage.headers.get('referrer-policy'),'no-referrer');
  assert.match(trackingPage.headers.get('cache-control')??'',/no-store/);
  check('authenticated writes require verified origin and public tracking pages prevent referral and cache disclosure');
  await postgresFinancialHttpScenarios(db,schema,request,owner,reviewer,two,saved.id,check);
  const operations=await postgresOperationalHttpScenarios(db,schema,request,owner,one,two,saved.id,check);
  await deviceSupportHttpAcceptance({db,schema,request,owner,one,two,deviceId:operations.deviceId,check});
  const chat=await postgresChatHttpAcceptance({db,schema,request,owner,one,two,oneId:2,twoId:3,check});
  const merge=await postgresMergeHttpAcceptance({db,schema,request,owner,one,two,customer:saved.id,check});
  const repair=await postgresRepairHttpAcceptance({db,schema,request,owner,one,two,customerId:saved.id,deviceId:operations.deviceId,check});
  for(const [index,cookie] of [reviewer,one].entries()){
   assert.equal((await request('/api/repairs/branch-referrals','POST',{ticket_number:repair.number,destination_branch_id:2,note:'Denied cross-branch request'},cookie,'http-no-branch-referral-'+index)).status,403);
  }
  check('administrators and reception employees cannot open an inter-branch referral without an explicit owner grant');
  await postgresRepairNotesHttpAcceptance({db,schema,request,owner,one,two,ticketId:repair.ticketId,check});
  await postgresAppointmentsHttpAcceptance({db,schema,request,owner,one,two,customerId:saved.id,check});
  await postgresComplaintsHttpAcceptance({db,schema,request,owner,one,two,customerId:saved.id,check});
  const assignment=await postgresRepairAssignmentHttpAcceptance({db,schema,request,owner,one,two,techOne,techTwo,techForeign,ticketId:repair.ticketId,customerId:saved.id,deviceId:operations.deviceId,check});
  const workTicket=await postgresRepairWorkHttpAcceptance({db,schema,request,owner,one,two,techOne,techTwo,customerId:saved.id,deviceId:operations.deviceId,check});
  await postgresManagedHttpAcceptance({db,schema,request,owner,reception:one,technician:techOne,manager:await login('repair-manager@pg.invalid'),customerId:saved.id,deviceId:operations.deviceId,origin,check});
  await postgresDomainHttpAcceptance({db,schema,request,owner,staff:one,check});
  const pos=await postgresSalesHttpAcceptance({db,schema,request,owner,staff:one,foreignStaff:two,customerId:saved.id,check});
  const legacyTransfer=await postgresTransferHttpAcceptance({db,schema,request,owner,sender:techOne,recipient:techTwo,reception:one,customerId:saved.id,deviceId:operations.deviceId,check});
  const serviceCredit=await postgresServiceCreditHttpAcceptance({db,schema,request,owner,reviewer,foreign:two,customerId:saved.id,check});
  const physicalReturn=await postgresReturnsHttpAcceptance({db,schema,request,owner,reviewer,foreign:two,customerId:saved.id,check});
  await postgresRecoveryHttpAcceptance({db,schema,request,owner,staff:one,check});
  for(const report of ['pl','ar_ap','journal','stock_value']){const result=await request('/api/reports/iran?type='+report,'GET',undefined,owner+'; repaid_branch=1');assert.equal(result.status,200,await result.clone().text());assert.equal((await result.json()).type,report);assert.match(result.headers.get('cache-control')??'',/no-store/);}
  const financialCases=await request('/api/accounting?view=cases','GET',undefined,owner+'; repaid_branch=1');assert.equal(financialCases.status,200,await financialCases.clone().text());const caseReport=await financialCases.json();assert(Array.isArray(caseReport.cases));assert.equal(typeof caseReport.truncated,'boolean');assert.equal((await request('/api/accounting?view=cases','GET',undefined,one)).status,403);check('native financial-case HTTP uses actual scoped evidence and denies employees without finance access');
  const reconciled=await request('/api/accounting?view=reconciliation','GET',undefined,owner+'; repaid_branch=1');assert.equal(reconciled.status,200,await reconciled.clone().text());assert.equal((await reconciled.json()).basis,'current_source_records_vs_posted_control_accounts');assert.equal((await request('/api/reports/iran?type=unsupported','GET',undefined,owner)).status,400);assert.equal((await request('/api/reports/iran?branch_id=2','GET',undefined,one)).status,403);check('native financial-report HTTP covers all four sources, actual control reconciliation, invalid report and direct branch denial');
  const {default:QRCode}=await import('qrcode'),signature='data:image/png;base64,'+(await QRCode.toBuffer('Staff report acceptance',{width:120})).toString('base64');
  const reportDate=new Date().toISOString().slice(0,10),reportSummary='Staff daily activity acceptance summary';
  const submitReport=await request('/api/daily-reports','POST',{report_date:reportDate,summary:reportSummary,status:'submitted',signature_data:signature},one,'staff-reports-signed-fixture');
  assert.equal(submitReport.status,200,await submitReport.clone().text());
  const reportId=(await submitReport.json()).report.id;
  const createManager=await request('/api/users','POST',{name:'Staff reports manager',email:'reports.manager@pg.invalid',password,roles:['manager'],branch_id:1},owner,'staff-reports-manager-user');
  assert.equal(createManager.status,201,await createManager.clone().text());
  const manager=await login('reports.manager@pg.invalid');
  const staffPage=await request('/staff-reports?report='+reportId,'GET',undefined,owner);assert.equal(staffPage.status,200);assert.ok((await staffPage.text()).includes(reportSummary));
  const managerPage=await request('/staff-reports?report='+reportId,'GET',undefined,manager+'; repaid_branch=2');assert.equal(managerPage.status,200);assert.ok((await managerPage.text()).includes(reportSummary));
  assert.equal((await request('/api/daily-reports?history='+reportDate+'&user_id=2&branch_id=2','GET',undefined,manager)).status,403);
  const deniedReview=await request('/api/daily-reports?history='+reportDate+'&user_id=2','GET',undefined,two);assert.equal(deniedReview.status,403);
  assert.equal((await request('/appointments','GET',undefined,owner)).status,404);
  check('staff reports serve real signed evidence to management, deny unauthorized history, and remove the Appointments page');
  if(process.env.PG_HTTP_BROWSER!=='0'){
   const {chromium}=await import('playwright-core');const chrome=process.env.CHROME_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(file=>fs.existsSync(file));if(!chrome)throw Error('Browser requested but no approved Chromium executable found');
   const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--no-sandbox']});try{const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors:string[]=[];page.setDefaultTimeout(60000);page.setDefaultNavigationTimeout(120000);page.on('pageerror',error=>errors.push(error.name));
    const externalOrigins=new Set<string>(),fontFiles=new Set<string>();
    await context.route('**/*',route=>{
     const url=new URL(route.request().url());
     if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){externalOrigins.add(url.origin);return route.abort('blockedbyclient');}
     return route.continue();
    });
    context.on('response',response=>{if(response.request().resourceType()==='font'&&response.ok())fontFiles.add(new URL(response.url()).pathname);});
    await page.goto(origin+'/login');await page.locator('input[name=email]').fill('owner@pg.invalid');
    const passwordInput=page.locator('input[name=password]'),passwordToggle=page.getByRole('button',{name:'نمایش گذرواژه'});
    await passwordInput.fill(password);assert.equal(await passwordInput.getAttribute('type'),'password');
    await passwordToggle.focus();await page.keyboard.press('Space');assert.equal(await passwordInput.getAttribute('type'),'text');
    assert.equal(await passwordToggle.getAttribute('aria-pressed'),'true');assert.equal(await passwordInput.inputValue(),password);
    await passwordToggle.click();assert.equal(await passwordInput.getAttribute('type'),'password');
    await page.locator('button[type=submit]').click();await page.waitForURL('**/customers');assert.match(await page.locator('html').getAttribute('dir')??'',/rtl/);assert.equal(/\bnull\b/.test(await page.locator('tbody').innerText()),false);await page.screenshot({path:path.join(work,'customers-desktop.png'),fullPage:true});
    await page.goto(origin+'/settings#print');
    const qr=await import('qrcode');
    const logo=await qr.default.toBuffer('Local company logo fixture',{type:'png',width:96});
    await page.getByLabel('نشان شرکت (PNG، حداکثر ۲۴ کیلوبایت)',{exact:true}).setInputFiles({name:'logo.png',mimeType:'image/png',buffer:logo});
    await page.getByRole('region',{name:'پیش‌نمایش نمونهٔ سند'}).getByAltText('نشان شرکت').waitFor();
    await page.getByLabel('پروفایل چاپ',{exact:true}).selectOption('receipt');
    await page.getByLabel('جهت کاغذ',{exact:true}).selectOption('landscape');
    await page.getByLabel('نام نمایشی روی اسناد',{exact:true}).fill('سربرگ نمونهٔ رسید');
    await page.getByLabel('متن پایانی روی اسناد',{exact:true}).fill('شرایط تحویل نمونه');
    await page.getByLabel('طرح سند',{exact:true}).selectOption('classic');
    await page.getByLabel('رهگیری',{exact:true}).uncheck();
    await page.getByRole('button',{name:'بالا بردن اقلام و جزئیات',exact:true}).click();
    await page.getByLabel('متن سفارشی سند',{exact:true}).fill('ارجاع به دفتر خدمات مشتریان');
    await page.getByText('ستون‌ها و فیلدهای جزئیات',{exact:true}).click();
    await page.getByLabel('عنوان ایراد اعلامی',{exact:true}).fill('شرح اختصاصی ایراد');
    await page.getByRole('button',{name:'ذخیره تنظیمات چاپ',exact:true}).click();
    await page.getByText('تنظیمات چاپ ذخیره شد.',{exact:true}).waitFor();
    const storedProfiles=(await db.query(`SELECT value FROM ${table('settings')} WHERE key='print_profiles'`)).rows[0].value;
    assert.equal(JSON.parse(storedProfiles).receipt.print_orientation,'landscape');
    assert.equal((await request('/api/settings','POST',{values:{print_profiles:'{}'},expected_print_profiles:'{}'},owner,'print-stale-profile')).status,409);
    await page.goto(origin+'/repairs/'+repair.ticketId+'/receipt');
    const printable=page.locator('[data-document="receipt"]');
    await printable.getByAltText('نشان شرکت').evaluate((image:HTMLImageElement)=>image.decode());
    await printable.getByText('سربرگ نمونهٔ رسید',{exact:true}).waitFor();
    await printable.getByText('شرایط تحویل نمونه',{exact:true}).waitFor();
    await printable.getByText('ارجاع به دفتر خدمات مشتریان',{exact:true}).waitFor();
    await printable.getByText('شرح اختصاصی ایراد',{exact:true}).waitFor();
    assert.equal(await printable.locator('.document-flow').getAttribute('data-design'),'classic');
    const printedOrder=await printable.locator('[data-print-block]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-print-block')));
    assert.ok(printedOrder.indexOf('items')<printedOrder.indexOf('tracking'));
    await page.emulateMedia({media:'print'});
    assert.equal(await printable.locator('[data-print-block="tracking"]').isVisible(),false);
    await page.evaluate(()=>document.fonts.ready);
    const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true});
    const mediaBox=/\/MediaBox\s*\[0\s+0\s+([\d.]+)\s+([\d.]+)\]/.exec(pdf.toString('latin1'));
    assert.ok(mediaBox,'Receipt PDF has a page size');
    assert.ok(Math.abs(Number(mediaBox[1])-595)<3&&Math.abs(Number(mediaBox[2])-420)<3,'Receipt profile must produce landscape A5');
    await page.emulateMedia({media:'screen'});
    const invoice=(await db.query(`SELECT id FROM ${table('invoices')} ORDER BY id LIMIT 1`)).rows[0];
    await page.goto(origin+'/invoices/'+invoice.id);
    await page.locator('[data-document="invoice"]').waitFor();
    assert.equal(await page.getByText('سربرگ نمونهٔ رسید',{exact:true}).count(),0);
    const estimate=(await db.query(`SELECT id FROM ${table('estimates')} ORDER BY id LIMIT 1`)).rows[0];
    await page.goto(origin+'/api/estimates/'+estimate.id+'/document');
    await page.locator('[data-document="estimate"]').waitFor();
    assert.match(await page.getByAltText('QR تأیید برآورد').getAttribute('src')??'',/^data:image\/png;base64,/);
    await page.evaluate(()=>document.fonts.ready);
    assert.equal((await request('/api/settings','POST',{values:{print_profiles:'{}',print_logo:''},expected_print_profiles:storedProfiles},owner,'print-profile-reset')).status,200);
    check('per-document settings persist, reject stale writes, and produce the configured Persian PDF size without changing invoices');
    await page.goto(origin+'/settings#panel-access');
    await page.getByLabel('نقش',{exact:true}).selectOption('reception');
    const policyChoice=page.getByRole('combobox',{name:'داشبورد',exact:true});
    await policyChoice.selectOption('hide');
    await page.getByRole('button',{name:'ذخیرهٔ دسترسی‌ها',exact:true}).click();
    await page.getByText('دسترسی‌ها ذخیره شد.',{exact:true}).waitFor();
    const staffContext=await browser.newContext({viewport:{width:1440,height:1000}});
    try{
     await staffContext.addCookies([{name:'repaid_session',value:one.slice('repaid_session='.length),url:origin}]);
     const staffPage=await staffContext.newPage();
     assert.equal((await staffPage.goto(origin+'/dashboard'))?.status(),200);
     await staffPage.locator('aside a[href="/workspace"]').first().waitFor({state:'visible'});
     assert.equal(await staffPage.locator('aside a[href="/dashboard"]').count(),0);
    }finally{await staffContext.close();}
    await page.reload();
    await page.getByLabel('نقش',{exact:true}).selectOption('reception');
    await policyChoice.locator('option:checked').filter({hasText:'پنهان از منو'}).waitFor({state:'attached'});
    await policyChoice.selectOption('');
    await page.getByRole('button',{name:'ذخیرهٔ دسترسی‌ها',exact:true}).click();
    await page.getByText('دسترسی‌ها ذخیره شد.',{exact:true}).waitFor();
    await page.setViewportSize({width:375,height:900});
    assert.equal(await page.locator('#main-content').evaluate(main=>main.scrollWidth<=main.clientWidth+1),true);
    await page.setViewportSize({width:1440,height:1000});
    check('owner settings work on desktop and mobile, and a hidden sidebar link keeps its direct page accessible');
    check('login password visibility toggles by keyboard and pointer while preserving the original login form submission');
    await page.goto(origin+'/');await page.waitForURL('**/workspace');check('native home browser follows the server redirect to the real personal workspace');
    await page.locator('aside a[href="/staff-reports"]').first().waitFor({state:'visible'});
    assert.equal(await page.locator('a[href="/appointments"]').count(),0);
    await page.setViewportSize({width:375,height:900});
    await page.goto(origin+'/repairs/branch-referrals?source=1&ticket='+encodeURIComponent(repair.number));
    assert.equal(await page.getByLabel('شعبهٔ مقصد').locator('option[value="1"]').count(),0);
    await page.getByLabel('شعبهٔ مقصد').selectOption('2');
    await page.getByLabel('دلیل ارجاع و کار درخواستی').fill('بررسی قطعه در شعبهٔ مقصد');
    const postedReferral=page.waitForResponse(item=>item.url().endsWith('/api/repairs/branch-referrals')&&item.request().method()==='POST');
    await page.getByRole('button',{name:'ارسال به شعبه',exact:true}).click();
    const referralResponse=await postedReferral;assert.equal(referralResponse.status(),200,await referralResponse.text());
    await page.waitForURL(url=>url.pathname==='/repairs/branch-referrals'&&url.searchParams.has('referral'));
    await page.getByText('بررسی قطعه در شعبهٔ مقصد',{exact:true}).waitFor();
    await page.getByLabel('اقدام',{exact:true}).selectOption('accept');
    await page.getByLabel('توضیح اقدام',{exact:true}).fill('دستگاه به شعبهٔ مقصد رسید');
    const acceptedReferral=page.waitForResponse(item=>item.url().endsWith('/api/repairs/branch-referrals')&&item.request().method()==='PATCH');
    await page.getByRole('button',{name:'ثبت اقدام',exact:true}).click();
    const acceptedResponse=await acceptedReferral;assert.equal(acceptedResponse.status(),200,await acceptedResponse.text());
    await page.getByText('دستگاه به شعبهٔ مقصد رسید',{exact:true}).waitFor();
    await page.getByLabel('کار انجام‌شده در شعبهٔ مقصد',{exact:true}).fill('بازبینی سخت‌افزار و آزمایش نمایشگر');
    const recordedWork=page.waitForResponse(item=>item.url().endsWith('/api/repairs/branch-referrals')&&item.request().method()==='PATCH');
    await page.getByRole('button',{name:'ثبت گزارش کار',exact:true}).click();
    const workResponse=await recordedWork;assert.equal(workResponse.status(),200,await workResponse.text());
    await page.getByText('بازبینی سخت‌افزار و آزمایش نمایشگر',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    for(const [action,note] of [['return','نتیجهٔ تست و دستگاه به مبدأ ارسال شد'],['close','دستگاه و نتیجه در مبدأ دریافت شد']]){
      await page.getByLabel('اقدام',{exact:true}).selectOption(action);
      await page.getByLabel('توضیح اقدام',{exact:true}).fill(note);
      const decision=page.waitForResponse(item=>item.url().endsWith('/api/repairs/branch-referrals')&&item.request().method()==='PATCH');
      await page.getByRole('button',{name:'ثبت اقدام',exact:true}).click();
      const result=await decision;assert.equal(result.status(),200,await result.text());
      await page.getByText(note,{exact:true}).waitFor();
    }
    await page.getByRole('link',{name:'بازگشت به فهرست ارجاع‌ها',exact:true}).click();
    await page.getByRole('link',{name:'پایان‌یافته',exact:true}).click();
    await page.locator('a[aria-current="page"]').filter({hasText:'پایان‌یافته'}).waitFor();
    const search=page.getByLabel('شمارهٔ پذیرش، نام شعبه یا دستگاه');
    await search.fill(repair.number);
    await page.locator('form').filter({has:search}).getByRole('button',{name:'جستجو',exact:true}).click();
    await page.waitForURL(url=>url.searchParams.get('q')===repair.number&&url.searchParams.get('view')==='archive');
    await page.getByRole('link',{name:'جزئیات ارجاع '+repair.number,exact:true}).waitFor();
    check('mobile inter-branch referral selects two distinct branches, completes the handoff and finds it in searchable history');
    await page.goto(origin+'/staff-reports');
    await page.getByRole('link',{name:/کارمند یک/}).click();
    await page.getByText(reportSummary,{exact:true}).waitFor();
    await page.getByRole('button',{name:'سابقهٔ نسخه‌های گزارش'}).click();
    await page.getByText(/نسخهٔ ۱/).waitFor();
    assert.equal(await page.evaluate(()=>document.querySelector('main')!.scrollWidth<=document.querySelector('main')!.clientWidth),true);
    await page.goto(origin+'/repairs/new');
    await page.locator('#ln').waitFor();
    await page.locator('#cust-search').fill(payload.mobile);
    await page.getByRole('button',{name:new RegExp(payload.mobile)}).click();
    assert.equal(await page.locator('#ln').count(),0);
    assert.equal(await page.locator('#cust-search').getAttribute('readonly'),'');
    await page.getByRole('button',{name:'تغییر مشتری',exact:true}).click();
    await page.locator('#ln').waitFor();
    check('mobile browser opens staff report detail and history, and selecting a registered intake customer removes new-customer inputs');
    await page.goto(origin+'/repairs?q='+encodeURIComponent(repair.number));
    const receptionCard=page.getByRole('link').filter({hasText:repair.number});
    await receptionCard.getByText(payload.mobile,{exact:true}).waitFor();
    await receptionCard.locator('dl').getByText('ایراد اعلام‌شده',{exact:true}).waitFor();
    await receptionCard.getByText('تاریخ ثبت',{exact:true}).waitFor();
    const receptionDate=(await db.query(`SELECT created_at FROM ${table('repair_tickets')} WHERE id=$1`,[repair.ticketId])).rows[0].created_at;
    const formattedReceptionDate=fmtDate(receptionDate);
    assert.match(formattedReceptionDate,/^[۰-۹]{4}\/[۰-۹]{2}\/[۰-۹]{2}$/);
    await receptionCard.getByText(formattedReceptionDate,{exact:true}).waitFor();
    await page.setViewportSize({width:1440,height:900});
    const receptionRow=page.getByRole('row').filter({hasText:repair.number});
    const mobileHeader=page.getByRole('columnheader',{name:'شمارهٔ همراه',exact:true});
    const mobileIndex=await mobileHeader.evaluate(cell=>(cell as HTMLTableCellElement).cellIndex);
    assert.equal(await page.getByRole('columnheader').nth(mobileIndex-1).innerText(),'مشتری');
    assert.match(await receptionRow.getByRole('cell').nth(mobileIndex-1).innerText(),/Fixture/);
    assert.equal(await receptionRow.getByRole('cell').nth(mobileIndex).innerText(),payload.mobile);
    const technicianHeader=page.getByRole('columnheader',{name:'تعمیرکار',exact:true});
    const technicianIndex=await technicianHeader.evaluate(cell=>(cell as HTMLTableCellElement).cellIndex);
    const assignedRow=page.getByRole('row').filter({hasText:workTicket.number});
    await page.goto(origin+'/repairs?q='+encodeURIComponent(workTicket.number));
    const technicianName=(await db.query(`SELECT u.name FROM ${table('repair_tickets')} t JOIN ${table('users')} u ON u.id=t.technician_id WHERE t.id=$1`,[workTicket.id])).rows[0].name as string;
    const technicianCell=assignedRow.getByRole('cell').nth(technicianIndex);
    assert.equal(await technicianCell.innerText(),technicianName);
    assert.equal(await technicianCell.locator('img,svg,[title]').count(),0);
    for(const width of [320,375,768,1024,1440]){
      await page.setViewportSize({width,height:900});
      const phone=page.locator('bdi').filter({hasText:payload.mobile}).filter({visible:true}).first();
      await phone.waitFor();
      const geometry=await phone.evaluate(element=>{
        const range=document.createRange();
        range.selectNodeContents(element);
        const visibleWidth=element.closest('dd,td')?.getBoundingClientRect().width??0;
        return {singleLine:range.getClientRects().length===1,contained:element.getBoundingClientRect().width<=visibleWidth};
      });
      assert.deepEqual(geometry,{singleLine:true,contained:true},'mobile number at '+width);
    }
    await page.goto(origin+'/repairs?q='+encodeURIComponent(repair.number));
    assert.equal(await receptionRow.getByRole('cell').first().getByText(/Actual native intake/).count(),0);
    await receptionRow.getByRole('cell',{name:formattedReceptionDate,exact:true}).waitFor();
    check('desktop and mobile admissions display the phone beside the customer, a separate fault field and the full Persian registration date');
    for(const route of ['/workspace','/dashboard','/staff-reports','/settings','/reports','/finance','/repairs/assignment','/repairs/branch-referrals']){
      await page.goto(origin+route);
      for(const width of [320,375,768,1024,1440]){
        await page.setViewportSize({width,height:900});
        const layout=await page.locator('#main-content').evaluate(main=>{
          const parts=Array.from(main.querySelectorAll('.panel-field-grid, .panel-split-grid'));
          const aligned=parts.every(grid=>{
            const boxes=Array.from(grid.children,child=>child.getBoundingClientRect()).filter(box=>box.width>0&&box.height>0);
            return boxes.every((box,index)=>boxes.slice(index+1).every(other=>
              Math.min(box.right,other.right)-Math.max(box.left,other.left)<=1 ||
              Math.min(box.bottom,other.bottom)-Math.max(box.top,other.top)<=1));
          });
          return {
            withinPanel:main.scrollWidth<=main.clientWidth+1,
            withinGrids:parts.every(grid=>grid.scrollWidth<=grid.clientWidth+1),
            aligned,
          };
        });
        assert.deepEqual(layout,{withinPanel:true,withinGrids:true,aligned:true},route+' at '+width);
      }
    }
    check('eight operational routes keep forms and cards within the panel at five viewport widths');
    await page.setViewportSize({width:375,height:900});
    await page.goto(origin+'/team');
    await page.getByRole('button',{name:'+ افزودن کاربر',exact:true}).click();
    const createUser=page.getByRole('dialog');
    await createUser.locator('#add-user-name').fill('000 Multi-role fixture');
    await createUser.locator('#add-user-email').fill('multi-role@pg.invalid');
    await createUser.locator('#add-user-password').fill(password);
    await createUser.getByRole('checkbox',{name:'حسابدار',exact:true}).check();
    await createUser.getByRole('combobox',{name:'شعبه',exact:true}).click();
    await page.getByRole('option',{name:'شعبهٔ یک',exact:true}).click();
    const createdUser=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/users'&&response.request().method()==='POST');
    await createUser.getByRole('button',{name:'ثبت کاربر',exact:true}).click();
    assert.equal((await createdUser).status(),201);
    const member=page.getByRole('row').filter({hasText:'000 Multi-role fixture'});
    await member.getByText('حسابدار',{exact:true}).waitFor();
    await member.getByText('تعمیرکار',{exact:true}).waitFor();
    await member.getByRole('button',{name:'ویرایش',exact:true}).click();
    const editUser=page.getByRole('dialog');
    await editUser.getByRole('checkbox',{name:'تعمیرکار',exact:true}).uncheck();
    await editUser.getByRole('checkbox',{name:'مسئول انبار',exact:true}).check();
    const updatedUser=page.waitForResponse(response=>new URL(response.url()).pathname.startsWith('/api/users/')&&response.request().method()==='PATCH');
    await editUser.getByRole('button',{name:'ذخیره',exact:true}).click();
    assert.equal((await updatedUser).status(),200);
    await member.getByText('مسئول انبار',{exact:true}).waitFor();
    assert.equal(await member.getByText('تعمیرکار',{exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    const membership=(await db.query(`SELECT role,additional_roles,role_revision FROM ${table('users')} WHERE email='multi-role@pg.invalid'`)).rows[0];
    assert.deepEqual(membership,{role:'accountant',additional_roles:['inventory'],role_revision:'1'});
    check('Team browser creates and edits multiple roles on a narrow screen and persists exact PostgreSQL memberships');
    await page.setViewportSize({width:1440,height:1000});
    await page.goto(origin+'/dashboard');await page.getByText('پول امروز',{exact:true}).waitFor();await page.getByText('آمار کلی تعمیرگاه',{exact:true}).waitFor();
    for(const width of [320,375,768,1440])for(const dark of [false,true]){await page.setViewportSize({width,height:900});await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'Dashboard overflow '+width);}
    check('native management dashboard renders actual scoped financial and repair summaries at four viewport widths in both themes');
    await postgresTransferBrowserAcceptance({page,origin,...legacyTransfer,check});
    await postgresServiceCreditBrowserAcceptance({page,origin,...serviceCredit,check});
    await postgresReturnsBrowserAcceptance({page,db,schema,origin,...physicalReturn,check});
    await postgresRecoveryBrowserAcceptance({page,origin,check});
    await page.goto(origin+'/customers/new');await page.locator('#fn').fill('مشتری مرورگر');await page.locator('#ln').fill('Fixture');await page.locator('#mob').fill('09120010005');await page.getByRole('button',{name:'ذخیره مشتری',exact:true}).click();await page.waitForURL(/\/customers\/[0-9]+$/);await page.getByRole('heading',{name:'مشتری مرورگر Fixture',exact:true}).waitFor();
    for(const width of [320,375,768,1440])for(const dark of [false,true]){await page.setViewportSize({width,height:width<768?812:1000});await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);await page.screenshot({path:path.join(work,'customer-'+width+'-'+(dark?'dark':'light')+'.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);}
    await postgresIntakeBrowserAcceptance({page,db,schema,origin,check});
    await postgresSalesBrowserAcceptance({page,db,schema,origin,...pos,work,check});
    await page.goto(origin+'/reports/vat');await page.getByRole('heading',{name:'گزارش ارزش افزوده',exact:true}).waitFor();
    await page.getByRole('heading',{name:'اعتبارهای مرجوعی ثبت‌شده — جدا از مبالغ اصلی فاکتورها',exact:true}).waitFor();
    for(const width of [320,375,768,1440])for(const dark of [false,true]){await page.setViewportSize({width,height:900});await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'VAT report overflow '+width);}
    await page.goto(origin+'/reports/vat?jm=13');await page.getByRole('heading',{name:'صفحه در دسترس نیست',exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'گزارش ارزش افزوده',exact:true}).count(),0);check('native VAT document report renders actual source documents, credit adjustment disclosure and four viewport widths in both themes; invalid months show the not-found page');
    await page.goto(origin+'/reports/iran');await page.getByRole('heading',{name:'گزارش‌های مالی',exact:true}).waitFor();
    const financialReport=page.locator('.document-sheet');await financialReport.getByText('در حال بارگذاری…',{exact:true}).waitFor({state:'hidden'});assert.equal(await financialReport.getByRole('alert').count(),0,await financialReport.innerText());
    for(const label of ['سود و زیان تفکیکی','بدهکاران و بستانکاران','دفتر روزنامه','موجودی ریالی انبار']){const reportReady=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/reports/iran');await page.getByRole('button',{name:label,exact:true}).click();if(label==='سود و زیان تفکیکی')await page.getByRole('button',{name:'۷ روز',exact:true}).click();const response=await reportReady;assert.equal(response.status(),200,await response.text());await financialReport.getByText('در حال بارگذاری…',{exact:true}).waitFor({state:'hidden'});assert.equal(await financialReport.getByRole('alert').count(),0,await financialReport.innerText());for(const width of [320,375,768,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'Financial report overflow '+label+' '+width);}}
    check('native financial-report browser loads all four real API tabs and keeps each table within the viewport at four screen widths');
    await postgresOperationalBrowserScenario(page,db,schema,origin,saved.id,check);
    await postgresChatBrowserAcceptance({page,db,schema,origin,conversationId:chat.conversationId,check});
    await postgresMergeBrowserAcceptance({page,db,schema,origin,...merge,check});
    await postgresRepairBrowserAcceptance({page,origin,...repair,check});
    await postgresRepairNotesBrowserAcceptance({page,db,schema,origin,ticketId:repair.ticketId,check});
    await postgresComplaintsBrowserAcceptance({page,db,schema,origin,customerId:saved.id,check});
    await postgresRepairAssignmentBrowserAcceptance({page,db,schema,origin,fixture:assignment,techOne,check});
    await postgresRepairWorkBrowserAcceptance({page,db,schema,origin,techOne,ticket:workTicket,check});
    const {deviceCatalogBrowserAcceptance}=createRequire(import.meta.url)('./device-catalog-browser.cjs') as {deviceCatalogBrowserAcceptance:(options:{page:typeof page;origin:string;customerId:number;check:typeof check;includeReception:boolean})=>Promise<void>};await deviceCatalogBrowserAcceptance({page,origin,customerId:saved.id,check,includeReception:false});
    await postgresQuickIntakeBrowserAcceptance({page,db,schema,origin,check});
    await db.query(`INSERT INTO ${table('branches')}(name,code) SELECT 'Pagination fixture '||n,'PAGE-'||n FROM generate_series(1,101) n`);
    await context.addCookies([{name:'repaid_session',value:owner.split('=')[1],url:origin}]);
    await page.goto(origin+'/settings');
    await page.getByRole('tab',{name:'شعبه‌ها',exact:true}).click();
    const branchList=page.getByRole('tabpanel',{name:'شعبه‌ها'});
    await branchList.getByRole('button',{name:'صفحهٔ بعد',exact:true}).click();
    await branchList.getByText('Pagination fixture 101',{exact:true}).waitFor();
    check('branch settings reaches and renders branches beyond the first 100 through the real API');
    assert.equal(errors.length,0,'Browser runtime errors');const real=(await db.query(`SELECT id FROM ${table('customers')} WHERE mobile='09120010005'`)).rows[0];assert.ok(real);check('real server-action login, browser form/create/profile, RTL, 320/375/768/1440 and both themes');
    assert.deepEqual([...externalOrigins],[]);
    assert.ok([...fontFiles].some(file=>file.startsWith('/_next/static/')));
    assert.ok([...fontFiles].some(file=>file.startsWith('/fonts/vazirmatn/')));
    check('tested browser flows render with external requests blocked and UI and print fonts served locally');
    await context.close();
   }finally{await browser.close();}
  }
  assert.equal((await request('/api/auth/logout','GET',undefined,owner)).status,303);assert.equal((await request('/api/customers','GET',undefined,owner)).status,200);assert.equal((await request('/api/auth/logout','POST',{},owner)).status,303);assert.equal((await request('/api/customers','GET',undefined,owner)).status,401);check('safe GET logout; POST revokes actual PostgreSQL session');
  const credentialCookie=await login('owner@pg.invalid'),nextPassword=randomBytes(24).toString('hex'),changed=await request('/api/auth/change-password','POST',{current_password:password,new_password:nextPassword},credentialCookie);assert.equal(changed.status,200);const changedCookie=(changed.headers.get('set-cookie')??'').split(';')[0];assert.equal((await request('/api/customers','GET',undefined,credentialCookie)).status,401);assert.equal((await request('/api/customers','GET',undefined,changedCookie)).status,200);check('HTTP password change rotates session and revokes old credentials');
  const assertions=(await db.query(`SELECT (SELECT COUNT(*) FROM ${table('customers')}) customers,(SELECT COUNT(*) FROM ${table('audit_logs')} WHERE entity='customer' AND action='create') audits,(SELECT COUNT(*) FROM ${table('customer_events')} WHERE type='customer') events,(SELECT COUNT(*) FROM ${table('operation_receipts')} WHERE operation='customer.create') operations`)).rows[0];assert.equal(assertions.customers,assertions.audits);assert.equal(assertions.customers,assertions.events);assert.equal(assertions.customers,assertions.operations);assert.deepEqual(fs.readdirSync(data),[]);check('all source/audit/event/operation identities reconcile; zero historical local storage files');
  if(process.env.PG_HTTP_DEV!=='1'&&process.env.PG_HTTP_PRODUCTION!=='0'){
   await stopAcceptanceProcess(child);child=undefined;
   await postgresProductionHttpAcceptance({app,work,source,check,browser:process.env.PG_HTTP_BROWSER!=='0'});
  }
  if(scenarioCoverage)fs.writeFileSync(path.join(work,'scenario-coverage.json'),JSON.stringify(scenarioCoverage.results(),null,2));
  if(routeAudit?.failures.length)throw Error(`Unexpected responses in HTTP route audit: ${routeAudit.failures.length}. See route-audit.json.`);
  fs.writeFileSync(path.join(work,'results.json'),JSON.stringify({passed:true,checks,assertions,engine:'postgres',production_cutover:false,original_data_used:false},null,2));console.log('Evidence: '+path.relative(root,work));
 }catch(error){const message=error instanceof Error?error.message:'Unknown failure';const diagnostic=message.replaceAll(password,'[REDACTED]').replaceAll(source,'[REDACTED]').replaceAll(url.toString(),'[REDACTED]').replace(/\b[a-f0-9]{48}\b/gi,'[REDACTED_TOKEN]');console.error('Isolated acceptance failure: '+diagnostic.slice(0,1600));fs.writeFileSync(path.join(work,'failure.json'),JSON.stringify({name:error instanceof Error?error.name:'Error',stack:error instanceof Error?String(error.stack??'').replaceAll(password,'[REDACTED]').replaceAll(source,'[REDACTED]').replaceAll(url.toString(),'[REDACTED]').replace(/\b[a-f0-9]{48,64}\b/gi,'[REDACTED_TOKEN]').slice(0,8000):undefined,message:message.replaceAll(password,'[REDACTED]').replaceAll(source,'[REDACTED]').replaceAll(url.toString(),'[REDACTED]'),checks},null,2));throw error;}finally{
  await stopAcceptanceProcess(child);
  fs.closeSync(log);await db?.close();try{if(created)await admin.query('DROP DATABASE "'+name+'" WITH (FORCE)');}finally{await admin.close();}
 }
}
let complete=false;process.once('beforeExit',()=>{if(!complete){console.error('Acceptance ended before its awaited checks and cleanup completed');process.exitCode=1;}});
main().then(()=>{complete=true;},error=>{complete=true;console.error(error instanceof assert.AssertionError?error.message:'Isolated PostgreSQL HTTP acceptance failed; inspect its private application log.');process.exitCode=1;});
