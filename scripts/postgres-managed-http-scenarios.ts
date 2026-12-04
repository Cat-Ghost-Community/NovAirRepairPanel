import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import QRCode from 'qrcode';
import type {PostgresDatabase} from '../src/lib/db/postgres';
import type {Browser,Page} from 'playwright-core';
import {postgresRelation} from '../src/lib/db/postgres-auth';

type Request=(path:string,method?:string,body?:unknown,cookie?:string,key?:string)=>Promise<Response>;
export async function postgresManagedHttpAcceptance(c:{db:PostgresDatabase;schema:string;request:Request;owner:string;reception:string;technician:string;manager:string;customerId:number;deviceId:number;origin:string;check:(label:string)=>void}){
 const {db,schema,request,owner,reception,technician,manager,customerId,deviceId,origin,check}=c,q=(name:string)=>postgresRelation(schema,name),selected=owner+'; repaid_branch=1';
 async function read<T>(response:Response):Promise<T>{assert.equal(response.status,200,await response.clone().text());return response.json() as Promise<T>;}
 const original=await read<{mode:string;revision:number;supervisors:number[]}>(await request('/api/settings/repair-workflow?branch_id=1','GET',undefined,owner)),configured=await read<{revision:number}>(await request('/api/settings/repair-workflow','POST',{branch_id:1,mode:'managed',revision:original.revision,supervisors:[]},owner,'http-managed-workflow'));
 let editorBrowser:Browser|undefined;
 async function verifyNotes(id:number,cookie:string,drafts:Record<string,string>) {
  if(process.env.PG_HTTP_BROWSER==='0')return;
  if(!editorBrowser){
   const {chromium}=await import('playwright-core');
   const chrome=process.env.CHROME_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','D:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(existsSync);
   assert.ok(chrome);
   editorBrowser=await chromium.launch({executablePath:chrome,headless:true,args:['--no-sandbox']});
  }
  const context=await editorBrowser.newContext({viewport:{width:375,height:900}});
  try{
   await context.addCookies(cookie.split(';').map(part=>{
    const equal=part.indexOf('=');
    return {name:part.slice(0,equal).trim(),value:part.slice(equal+1).trim(),url:origin,httpOnly:true,sameSite:'Lax' as const};
   }));
   const page=await context.newPage();
   await page.goto(origin+'/repairs/'+id);
   for(const [label,draft] of Object.entries(drafts))await page.getByLabel(label,{exact:true}).fill(draft);
   for(const [label,draft] of Object.entries(drafts))assert.equal(await page.getByLabel(label,{exact:true}).inputValue(),draft);
  }finally{await context.close();}
 }
 try{
  const intake=await read<{id:number;number:string}>(await request('/api/repairs?branch_id=1','POST',{customer_id:customerId,device_id:deviceId,problem:'Synthetic managed HTTP lifecycle'},reception,'http-managed-intake')),path='/api/repairs/'+intake.id;
  const view=()=>request(path+'/handoff','GET',undefined,manager).then(response=>read<{state:{stage:string;version:number};approval_url:string|null}>(response)),work=async()=>{const row=(await db.query(`SELECT work_version,assignment_version FROM ${q('repair_tickets')} WHERE id=$1`,[intake.id])).rows[0];return {expected_work_version:Number(row.work_version),version:Number(row.assignment_version),workflow_revision:configured.revision};};
  assert.equal((await view()).state.stage,'general');
  await read(await request(path+'/handoff','POST',{action:'assign',version:0,technician_id:5},manager,'http-managed-diagnosis-assign'));await read(await request(path+'/start','POST',await work(),technician,'http-managed-diagnosis-start'));
  await verifyNotes(intake.id,technician,{'شرح تحویل':'شرح تحویل برای مدیر'});
  await read(await request(path+'/diagnosis','POST',{expected_work_version:(await work()).expected_work_version,diagnosis:'Synthetic diagnosed cause'},technician,'http-managed-diagnosis'));
  await read(await request(path+'/items','POST',{kind:'labor',name:'Synthetic managed HTTP service',qty:1,unit_price:100},technician,'http-managed-quote-line'));
  const estimate=await read<{id:number}>(await request(path+'/estimate','POST',{},technician,'http-managed-draft'));assert.equal((await db.query(`SELECT status FROM ${q('estimates')} WHERE id=$1`,[estimate.id])).rows[0].status,'draft');
  await read(await request(path+'/handoff','POST',{action:'submit_estimate',version:(await view()).state.version,pause_timers:true},technician,'http-managed-submit'));await read(await request(path+'/handoff','POST',{action:'forward',version:(await view()).state.version,approver_id:1},manager,'http-managed-forward'));
  assert.equal((await request(path+'/items','POST',{kind:'labor',name:'Forbidden reviewed change',unit_price:10},technician,'http-managed-locked-cost')).status,409);
  await read(await request(path+'/handoff','POST',{action:'approve_cost',version:(await view()).state.version},owner,'http-managed-internal-approval'));
  const approval=(await view()).approval_url;assert.ok(approval);const token=new URL(approval).pathname.split('/').at(-1),signature='data:image/png;base64,'+(await QRCode.toBuffer('Synthetic HTTP customer consent',{width:120})).toString('base64');
  for(const route of ['/estimates','/estimates/'+estimate.id,'/api/estimates/'+estimate.id+'/document',new URL(approval).pathname]){const response=await request(route,'GET',undefined,selected),html=await response.text();assert.equal(response.status,200,route);assert(!/\\?"digest\\?":\\?"[0-9]+/.test(html),'Streamed managed document failure: '+route);}
  await read(await request('/api/track/estimate','POST',{token,action:'approve',signature,signed_name:'Synthetic HTTP Customer',consent:true}));assert.equal((await view()).state.stage,'approved_queue');
  const customer=(await db.query(`SELECT mobile,phone FROM ${q('customers')} WHERE id=$1`,[customerId])).rows[0],tracked=await read<{token:string}>(await request('/api/track/verify','POST',{ticket:intake.number,phone:customer.mobile||customer.phone}));
  await read(await request('/api/payroll','POST',{action:'save_profile',user_id:8,salary_type:'percent',fixed_monthly:0,percent_repair:10,percent_parts:0,percent_only_labor:1,pay_period:'monthly',is_active:1},selected,'http-managed-payroll-profile'));
  await read(await request(path+'/handoff','POST',{action:'assign',version:(await view()).state.version,technician_id:8},manager,'http-managed-self-assign'));await read(await request(path+'/start','POST',await work(),manager,'http-managed-repair-start'));
  await verifyNotes(intake.id,manager,{'کار انجام‌شده':'تعمیر و آزمایش دستگاه','دلیل بازگشت':'نیازمند بازبینی مستقل'});
  if(editorBrowser)check('actual managed repair screens allow independent edits to delivery, performed work and return notes');
  const finish=async(key:string)=>request(path+'/handoff','POST',{action:'finish_repair',version:(await view()).state.version,note:'Synthetic actual repair complete',pause_timers:true},manager,key);
  assert.equal((await finish('http-managed-finish-no-qc')).status,409);
  await read(await request(path+'/status','POST',{status:'Quality Control',expected_work_version:(await work()).expected_work_version},manager,'http-managed-enter-qc'));
  await read(await request(path+'/qc','POST',{result:'pass',notes:'Passed functional tests',expected_work_version:(await work()).expected_work_version},reception,'http-managed-approve-qc'));
  await read(await finish('http-managed-finish'));assert.equal((await view()).state.stage,'reception');
  const invoice=await read<{id:number;total:number}>(await request(path+'/invoice','POST',{},reception,'http-managed-final-invoice'));assert.equal(invoice.total,100);assert.equal((await read<{id:number}>(await request(path+'/invoice','POST',{},reception,'http-managed-final-invoice'))).id,invoice.id);
  assert.equal((await request(path+'/settle','POST',{amount:100,mark_delivered:true},reception,'http-managed-forbidden-admin-delivery')).status,409);await read(await request(path+'/settle','POST',{amount:100,method:'cash'},reception,'http-managed-settlement'));
  await read(await request(path+'/postal','POST',{postal_tracking:'SYNTHETIC-12345'},selected,'http-managed-postal'));
  await read(await request(path+'/delivery-request','POST',undefined,reception));const signed={token:tracked.token,signed_name:'Synthetic HTTP Customer',signature,consent:true};assert.equal((await read<{duplicate:boolean}>(await request('/api/track/delivery','POST',signed))).duplicate,false);assert.equal((await read<{duplicate:boolean}>(await request('/api/track/delivery','POST',signed))).duplicate,true);
  // The postal provider is an external boundary; synthetic acceptance codes
  // must never be sent to its production service during this local scenario.
  await read(await request(path+'/postal','POST',{postal_tracking:''},selected,'http-managed-postal-clear'));
  const page=await request('/track/'+tracked.token,'GET'),html=await page.text();assert.equal(page.status,200);assert(!/\\?"digest\\?":\\?"[0-9]+/.test(html));assert.ok(html.includes(intake.number));assert.ok(html.includes('Synthetic HTTP Customer'));
  const run=(await db.query(`SELECT user_id,earned_commission FROM ${q('payroll_runs')} WHERE source_ticket_id=$1`,[intake.id])).rows;assert.equal(run.length,1);assert.equal(Number(run[0].user_id),8);assert.equal(Number(run[0].earned_commission),10);
  const journey=await read<{events:Array<{kind:string;actor_name:string|null}>;summary:{status_name:string}}>(await request(path+'/journey','GET',undefined,selected));assert.equal(journey.summary.status_name,'Delivered');assert.ok(journey.events.some(event=>event.kind==='payment'));assert.ok(journey.events.some(event=>event.kind==='transfer'&&event.actor_name==='HTTP Repair Manager'));assert.ok(!JSON.stringify(journey).includes(signature));
  const form=new FormData();form.append('file',new File([new Uint8Array(await QRCode.toBuffer('Synthetic HTTP repair attachment',{width:120}))],'synthetic.png',{type:'image/png'}));form.append('phase','document');
  const upload=()=>fetch(origin+path+'/attachments',{method:'POST',headers:{Origin:origin,Cookie:selected,'Idempotency-Key':'http-managed-upload'},body:form}),attachment=await read<{id:number}>(await upload());assert.deepEqual(await read(await upload()),attachment);const download=await request('/api/files/'+attachment.id,'GET',undefined,selected);assert.equal(download.status,200);assert.ok((await download.arrayBuffer()).byteLength>0);
  const groupBody={customer_id:customerId,devices:[{device_id:deviceId,problem:'Synthetic existing group device'},{type:'mobile',brand:'Synthetic',model:'HTTP group device',serial:'SYNTHETIC-HTTP-GROUP-DEVICE',problem:'Synthetic new group device'}],cash_receipt:{amount:77,method:'cash',confirmed:true,reference:'SYNTHETIC-HTTP-GROUP-CASH'}},group=await read<{group_id:string;tickets:Array<{id:number;number:string}>;receipt:{id:number;amount:number}}>(await request('/api/repairs/bulk','POST',groupBody,reception,'http-native-intake-group'));
  assert.deepEqual(await read(await request('/api/repairs/bulk','POST',groupBody,reception,'http-native-intake-group')),group);assert.equal(group.tickets.length,2);assert.equal(group.receipt.amount,77);
  for(const route of ['/repairs/new','/repairs/group-receipt/'+group.group_id,'/repairs/'+group.tickets[0].id+'/receipt']){const response=await request(route,'GET',undefined,selected),html=await response.text();assert.equal(response.status,200,route);assert(!/\\?"digest\\?":\\?"[0-9]+/.test(html),'Streamed native intake receipt failure: '+route);}
  const funds=(await db.query(`SELECT ticket_id,invoice_id,sale_id,amount FROM ${q('payments')} WHERE id=$1`,[group.receipt.id])).rows[0];assert.equal(Number(funds.amount),77);assert.equal(funds.ticket_id,null);assert.equal(funds.invoice_id,null);assert.equal(funds.sale_id,null);
  check('native managed HTTP completes referral, estimate approval, customer signatures, repair billing, settlement, delivery and one commission; real grouped intake, unallocated cash and receipt printing preserve their actual sources');
 }finally{
  await editorBrowser?.close();
  const policy=await read<{revision:number}>(await request('/api/settings/repair-workflow?branch_id=1','GET',undefined,owner));await read(await request('/api/settings/repair-workflow','POST',{branch_id:1,mode:original.mode,revision:policy.revision,supervisors:original.supervisors},owner,'http-managed-restore-policy'));
 }
}

export async function postgresIntakeBrowserAcceptance(c:{page:Page;db:PostgresDatabase;schema:string;origin:string;check:(label:string)=>void}){
 const {page,db,schema,origin,check}=c;
 await page.goto(origin+'/repairs/new');await page.locator('#ln').fill('Native intake browser');await page.locator('#mob').fill('09120010006');await page.getByRole('button',{name:'بعدی ←',exact:true}).click();
 await page.locator('#brand').fill('Synthetic');await page.locator('#model').fill('Native browser device');await page.getByRole('button',{name:'بعدی ←',exact:true}).click();await page.locator('#problem').fill('Synthetic native browser intake fault');await page.getByRole('button',{name:'بعدی ←',exact:true}).click();await page.getByRole('button',{name:'بعدی ←',exact:true}).click();
 const pending=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/repairs'&&response.request().method()==='POST');await page.getByRole('button',{name:'ثبت پذیرش',exact:true}).click();const response=await pending;assert.equal(response.status(),200,await response.text());assert.ok(response.request().headers()['idempotency-key']);const repair=await response.json();await page.waitForURL(new RegExp('/repairs/'+repair.id+'$'));
 const source=(await db.query(`SELECT t.id,c.first_name,c.last_name,d.model FROM ${postgresRelation(schema,'repair_tickets')} t JOIN ${postgresRelation(schema,'customers')} c ON c.id=t.customer_id JOIN ${postgresRelation(schema,'devices')} d ON d.id=t.device_id WHERE t.id=$1`,[repair.id])).rows[0];assert.equal(source.last_name,'Native intake browser');assert.ok(!source.first_name);assert.equal(source.model,'Native browser device');
 await page.getByRole('button',{name:'مسیر تعمیر',exact:true}).click();const dialog=page.getByRole('dialog',{name:'مسیر تعمیر',exact:true});await dialog.getByText('پذیرش '+repair.number+' ثبت شد',{exact:true}).waitFor();await dialog.getByRole('button',{name:'بستن',exact:true}).click();
 for(const width of [375,1440]){await page.setViewportSize({width,height:900});await page.goto(origin+'/repairs/'+repair.id+'/receipt');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await page.getByText('Native intake browser',{exact:false}).first().waitFor();}
 check('real browser completes surname-only native intake with actual customer/device creation, durable requests, history and responsive receipt printing');
}

export async function postgresQuickIntakeBrowserAcceptance(c:{page:Page;db:PostgresDatabase;schema:string;origin:string;check:(label:string)=>void}){
 const {page,db,schema,origin,check}=c,q=(name:string)=>postgresRelation(schema,name),api=async(method:string,data?:unknown)=>{const response=await page.context().request.fetch(origin+'/api/settings/repair-workflow'+(method==='GET'?'?branch_id=1':''),{method,headers:{Origin:origin,...(method==='POST'?{'Idempotency-Key':crypto.randomUUID()}: {})},...(data?{data}:{})});assert.equal(response.status(),200,await response.text());return response.json() as Promise<{mode:string;revision:number;supervisors:number[]}>;};
 const original=await api('GET');
 if(original.mode!=='legacy'){await page.goto(origin+'/repairs/quick');await page.getByRole('heading',{name:'پذیرش با ارجاع مشخص',exact:true}).waitFor();}
 await api('POST',{branch_id:1,mode:'legacy',revision:original.revision,supervisors:[]});
 try{
  await page.goto(origin+'/repairs/quick');await page.locator('#quick-last-name').fill('Native quick browser');await page.locator('#quick-brand').fill('Synthetic');await page.locator('#quick-model').fill('Quick native device');await page.locator('#q-problem').fill('Synthetic quick intake fault');await page.locator('#q-labor').fill('Native quick service');await page.locator('#q-laborp').fill('۱۰۱');await page.locator('#q-recv').fill('۵۰');
  await page.getByRole('button',{name:'ثبت و ادامهٔ تعمیر',exact:true}).click();await page.waitForURL(/\/repairs\/[1-9][0-9]*$/);const id=Number(new URL(page.url()).pathname.split('/').at(-1)),row=(await db.query(`SELECT t.delivery_signature,t.delivered_at,c.first_name,c.last_name,c.mobile FROM ${q('repair_tickets')} t JOIN ${q('customers')} c ON c.id=t.customer_id WHERE t.id=$1`,[id])).rows[0];assert.equal(row.last_name,'Native quick browser');assert.ok(!row.first_name);assert.ok(!row.mobile);assert.equal(row.delivery_signature,null);assert.equal(row.delivered_at,null);const item=(await db.query(`SELECT unit_price FROM ${q('ticket_items')} WHERE ticket_id=$1`,[id])).rows,payment=(await db.query(`SELECT amount FROM ${q('payments')} WHERE ticket_id=$1`,[id])).rows;assert.equal(item.length,1);assert.equal(Number(item[0].unit_price),101);assert.equal(payment.length,1);assert.equal(Number(payment[0].amount),50);
  check('native quick intake respects managed/shared workflow gates, accepts surname-only customers, interprets Persian money in configured rials and records one real advance without admin delivery');
 }finally{const current=await api('GET');await api('POST',{branch_id:1,mode:original.mode,revision:current.revision,supervisors:original.supervisors});}
}
