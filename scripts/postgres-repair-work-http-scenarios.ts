import assert from 'node:assert/strict';
import type {Page} from 'playwright-core';
import type {PostgresDatabase} from '../src/lib/db/postgres';
import {postgresRelation} from '../src/lib/db/postgres-auth';
import {statusFa} from '../src/lib/status-fa';
type Request=(path:string,method?:string,body?:unknown,cookie?:string,key?:string)=>Promise<Response>;
async function successful<T>(response:Response):Promise<T>{assert.equal(response.status,200,await response.clone().text());return response.json() as Promise<T>;}
export async function postgresRepairWorkHttpAcceptance(c:{db:PostgresDatabase;schema:string;request:Request;owner:string;one:string;two:string;techOne:string;techTwo:string;customerId:number;deviceId:number;check:(message:string)=>void}){
 const {db,schema,request,owner,one,two,techOne,techTwo,customerId,deviceId,check}=c,t=(n:string)=>postgresRelation(schema,n),financial=(await db.query(`SELECT (SELECT COUNT(*) FROM ${t('payments')}) receipts,(SELECT COUNT(*) FROM ${t('accounting_journals')}) journals,(SELECT COUNT(*) FROM ${t('inventory_movements')}) movements`)).rows[0];
 const create=async(key:string)=>{
  const ticket=await successful<{id:number;number:string}>(await request('/api/repairs','POST',{customer_id:customerId,device_id:deviceId,problem:'Native HTTP technical lifecycle'},one,key));
  const policy=await successful<{revision:number}>(await request('/api/settings/repair-workflow?branch_id=1','GET',undefined,owner));
  const result=await successful<{summary:{ok:number}}>(await request('/api/repairs/assign','POST',{items:[{id:ticket.id,expect:null,version:0,workflow_revision:policy.revision}],technician_id:5},owner,key+'-assign'));assert.equal(result.summary.ok,1);return {...ticket,revision:policy.revision};
 };
 const ticket=await create('http-work-real-intake'),path='/api/repairs/'+ticket.id;
 assert.equal((await request(path+'/diagnosis','POST',{expected_work_version:0,diagnosis:'Forbidden'},two,'http-work-foreign')).status,404);
 assert.equal((await request(path+'/diagnosis','POST',{expected_work_version:0,diagnosis:'Forbidden'},techTwo,'http-work-unassigned')).status,403);
 assert.equal((await request(path+'/time','POST',{action:'start',expected_work_version:0},techOne,'http-work-block-before-accept')).status,403);
 const body={expected_work_version:0,version:1,workflow_revision:ticket.revision},accepted=await successful<{timer_started:boolean;work_version:number;status:string}>(await request(path+'/start','POST',body,techOne,'http-work-start'));
 assert.equal(accepted.status,'Diagnosing');assert.equal(accepted.timer_started,false);assert.deepEqual(await successful(await request(path+'/start','POST',body,techOne,'http-work-start')),accepted);
 assert.equal((await request(path+'/start','POST',{...body,version:2},techOne,'http-work-start')).status,409);
 const diagnosis={expected_work_version:1,diagnosis:'Verified HTTP evidence',diagnosis_outcome:'repairable',root_cause:'Documented cause'};
 await successful(await request(path+'/diagnosis','POST',diagnosis,techOne,'http-work-diagnosis'));
 assert.equal((await request(path+'/diagnosis','POST',{...diagnosis,diagnosis:'Stale'},techOne,'http-work-stale')).status,409);
 const started=await successful<{id:number}>(await request(path+'/time','POST',{action:'start',expected_work_version:2},techOne,'http-work-explicit-timer'));
 await successful(await request(path+'/time','POST',{action:'stop',expected_work_version:3,previous_entry_id:started.id},techOne,'http-work-stop'));
 const time=await successful<{totalMinutes:number;running:unknown;work_version:number}>(await request(path+'/time','GET',undefined,techOne));assert.equal(time.totalMinutes,1);assert.equal(time.running,null);assert.equal(time.work_version,4);
 for(const [index,status]of ['In Repair','Quality Control'].entries())await successful(await request(path+'/status','POST',{status,expected_work_version:index+4},techOne,'http-work-status-'+index));
 await successful(await request(path+'/qc','POST',{result:'pass',notes:'Actually inspected',expected_work_version:6},techOne,'http-work-qc'));
 const source=(await db.query(`SELECT s.name,t.diagnosis,t.qc_status,t.work_version FROM ${t('repair_tickets')} t JOIN ${t('repair_statuses')} s ON s.id=t.status_id WHERE t.id=$1`,[ticket.id])).rows[0];assert.deepEqual(source,{name:'Ready for Pickup',diagnosis:'Verified HTTP evidence',qc_status:'passed',work_version:'7'});
 assert.equal((await request(path+'/status','POST',{status:'Delivered',expected_work_version:7},techOne,'http-work-delivery-blocked')).status,409);
 assert.equal((await db.query(`SELECT COUNT(*) n FROM ${t('messages')} WHERE ticket_id=$1 AND status<>'queued'`,[ticket.id])).rows[0].n,'0');
 assert.deepEqual((await db.query(`SELECT (SELECT COUNT(*) FROM ${t('payments')}) receipts,(SELECT COUNT(*) FROM ${t('accounting_journals')}) journals,(SELECT COUNT(*) FROM ${t('inventory_movements')}) movements`)).rows[0],financial);
 check('native HTTP assigned start, diagnosis, exact timer settlement, legal status/QC, branch/replay/stale guards and actual queued notices preserve financial/stock sources');
 return {...await create('http-work-browser-intake'),transferTicket:await create('http-work-browser-estimate-transfer')};
}

export async function postgresRepairWorkBrowserAcceptance(c:{page:Page;db:PostgresDatabase;schema:string;origin:string;techOne:string;ticket:{id:number;number:string;transferTicket:{id:number;number:string}};check:(message:string)=>void}){
 const {page,db,schema,origin,techOne,ticket,check}=c,t=(n:string)=>postgresRelation(schema,n),browser=page.context().browser();assert.ok(browser);
 const context=await browser.newContext();try{
  await context.addCookies(techOne.split(';').map(part=>{const index=part.indexOf('=');return {name:part.slice(0,index).trim(),value:part.slice(index+1).trim(),url:origin,httpOnly:true,sameSite:'Lax' as const};}));
  const worker=await context.newPage(),errors:string[]=[];worker.on('pageerror',error=>errors.push(error.name));await worker.goto(origin+'/repairs/queue');
  const card=worker.locator('.card').filter({has:worker.getByRole('link',{name:ticket.number,exact:true})});
  const start=worker.waitForResponse(r=>r.url().endsWith(`/api/repairs/${ticket.id}/start`)&&r.request().method()==='POST');
  // Locate by the actual ticket link, preserving the existing card component.
  const link=worker.getByRole('link',{name:ticket.number,exact:true});await link.waitFor();
  const container=card;
  await container.getByRole('button',{name:'پذیرش ارجاع و شروع کار',exact:true}).click();const started=await start;assert.equal(started.status(),200,await started.text());assert.ok(started.request().headers()['idempotency-key']);
  await worker.goto(origin+'/repairs/'+ticket.id);
  await worker.getByRole('tab',{name:'چک‌این',exact:true}).click();
  assert.equal(await worker.getByRole('tab',{name:'عیب‌یابی',exact:true}).count(),0);
  const checkIn=worker.getByRole('tabpanel',{name:'چک‌این',exact:true});
  assert.equal(await checkIn.getByRole('heading',{name:'کنترل کیفیت',exact:true}).count(),0);
  await checkIn.getByLabel('عیب‌یابی / یافته‌ها',{exact:true}).fill('تشخیص واقعی مرورگر');
  const diagnosis=worker.waitForResponse(r=>r.url().endsWith(`/api/repairs/${ticket.id}/diagnosis`)&&r.request().method()==='POST');await worker.getByRole('button',{name:'ذخیره عیب‌یابی',exact:true}).click();const diagnosisResponse=await diagnosis;assert.equal(diagnosisResponse.status(),200,await diagnosisResponse.text());
  assert.equal(await checkIn.getByRole('button',{name:'توقف',exact:true}).count(),0);
  await worker.getByRole('tab',{name:'ثبت زمان',exact:true}).click();
  const manualStart=worker.waitForResponse(r=>r.url().endsWith(`/api/repairs/${ticket.id}/time`)&&r.request().method()==='POST');
  await worker.getByRole('button',{name:'شروع زمان‌سنج',exact:true}).click();
  const manualStartResult=await manualStart;assert.equal(manualStartResult.status(),200,await manualStartResult.text());
  const stopButton=worker.getByRole('tabpanel',{name:'ثبت زمان',exact:true}).getByRole('button',{name:'توقف',exact:true});
  await stopButton.waitFor();
  await db.query(`UPDATE ${t('repair_timer_activity')} SET deadline=clock_timestamp()
    WHERE entry_id IN (SELECT id FROM ${t('time_entries')} WHERE ticket_id=$1 AND ended_at IS NULL)`,[ticket.id]);
  const stop=worker.waitForResponse(r=>r.url().endsWith(`/api/repairs/${ticket.id}/time`)&&r.request().postDataJSON()?.action==='stop');
  await worker.clock.setFixedTime(Date.now()+181_000);
  const stopResponse=await stop;assert.equal(stopResponse.status(),200,await stopResponse.text());
  await worker.clock.setFixedTime(Date.now());
  const persisted=(await db.query(`SELECT diagnosis,work_version FROM ${t('repair_tickets')} WHERE id=$1`,[ticket.id])).rows[0];assert.equal(persisted.diagnosis,'تشخیص واقعی مرورگر');assert.equal(persisted.work_version,'4');
  const times=(await db.query(`SELECT minutes_active,ended_at FROM ${t('time_entries')} WHERE ticket_id=$1`,[ticket.id])).rows;assert.equal(times.length,1);assert.equal(times[0].minutes_active,'1');assert.ok(times[0].ended_at);
  await page.goto(origin+'/settings/device-types');
  await page.getByRole('tab',{name:'معیارهای کنترل کیفیت',exact:true}).click();
  const editor=page.getByRole('tabpanel',{name:'معیارهای کنترل کیفیت',exact:true});
  await editor.getByRole('button',{name:'افزودن معیار',exact:true}).click();
  await editor.getByLabel('عنوان معیار',{exact:true}).fill('درگاه USB');
  await editor.getByLabel('راهنمای انجام بررسی',{exact:true}).fill('انتقال فایل را امتحان کنید');
  const saveCatalog=async()=>{
   const response=page.waitForResponse(r=>r.url().endsWith('/api/device-types')&&r.request().method()==='PUT');
   await page.getByRole('button',{name:'ذخیره انواع دستگاه',exact:true}).click();
   const saved=await response;assert.equal(saved.status(),200,await saved.text());
  };
  await saveCatalog();
  const liveReady=page.waitForResponse(response=>response.url().endsWith('/api/live')&&response.ok());
  await page.goto(origin+'/repairs?view=qc&q='+encodeURIComponent(ticket.number));
  assert.match((await liveReady).headers()['content-type'],/text\/event-stream/);
  await page.getByText('پذیرشی در صف کنترل کیفیت پیدا نشد',{exact:true}).waitFor();
  await page.bringToFront();
  for (const [index,status] of ['In Repair','Quality Control'].entries()) {
   const result=await worker.request.post(origin+`/api/repairs/${ticket.id}/status`,{headers:{'idempotency-key':'browser-qc-status-'+index,origin},data:{status,expected_work_version:index+4}});
   assert.equal(result.status(),200,await result.text());
  }
  const queueTicket=page.getByRole('link',{name:ticket.number,exact:true});
  await queueTicket.waitFor({timeout:8_000});
  assert.match(await queueTicket.getAttribute('href')??'',/\?tab=qc$/);
  await worker.reload();
  await worker.getByRole('tab',{name:'کنترل کیفیت',exact:true}).click();
  const qc=worker.getByRole('tabpanel',{name:'کنترل کیفیت',exact:true});
  const reject=qc.getByRole('button',{name:'رد',exact:true});
  assert.equal(await reject.isDisabled(),true);
  await qc.getByLabel('نظر مسئول کنترل کیفیت (الزامی)').fill('آزمون دستگاه نیازمند اصلاح است');
  const usb=qc.getByRole('group',{name:'درگاه USB',exact:true});
  await usb.getByRole('checkbox',{name:'بررسی شد'}).check();
  await usb.getByRole('radio',{name:'معیوب',exact:true}).check();
  assert.equal(await reject.isDisabled(),true);
  await usb.getByLabel('توضیح معیار (الزامی)',{exact:true}).fill('داده منتقل نمی‌شود');
  assert.equal(await qc.getByRole('button',{name:'تأیید',exact:true}).isDisabled(),true);
  const decision=worker.waitForResponse(r=>r.url().endsWith(`/api/repairs/${ticket.id}/qc`)&&r.request().method()==='POST');
  await reject.click();const qcResult=await decision;assert.equal(qcResult.status(),200,await qcResult.text());
  await qc.getByText('آزمون دستگاه نیازمند اصلاح است',{exact:true}).waitFor();
  await qc.getByText('داده منتقل نمی‌شود',{exact:true}).waitFor();
  await page.bringToFront();
  await queueTicket.waitFor({state:'hidden',timeout:8_000});
  await page.goto(origin+'/repairs/assignment?phase=qc_failed&q='+encodeURIComponent(ticket.number));
  const rejectedCard=page.locator('.card').filter({has:page.getByRole('link',{name:ticket.number,exact:true})});
  await rejectedCard.getByText('رد کنترل کیفیت',{exact:true}).waitFor();
  for(const width of [320,375,768,1440])for(const dark of [false,true]){await worker.setViewportSize({width,height:width<768?812:1000});await worker.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);assert.equal(await worker.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Native technical workspace overflow '+width);}
  await worker.getByRole('tab',{name:'ارسال پستی',exact:true}).click();
  await worker.getByRole('tabpanel',{name:'ارسال پستی',exact:true}).getByLabel('کد رهگیری پستی').waitFor();
  assert.equal(await worker.locator('html').getAttribute('dir'),'rtl');assert.deepEqual(errors,[]);check('owner-configured device QC appears for the technician, requires a failure note, records history and returns the rejection to the manager');
  await page.goto(origin+'/settings/device-types');
  await page.getByRole('tab',{name:'معیارهای کنترل کیفیت',exact:true}).click();
  await editor.getByRole('button',{name:'حذف معیار',exact:true}).click();
  await saveCatalog();
  await worker.goto(origin+'/repairs/'+ticket.transferTicket.id);
  const transferBar=worker.getByRole('group',{name:'انتقال وضعیت پذیرش'});
  await worker.getByRole('button',{name:'پذیرش ارجاع و شروع کار',exact:true}).click();
  const steps=['Estimate Prepared','Waiting for Customer Approval'];
  for(const status of steps){
   const decision=worker.waitForResponse(r=>r.url().endsWith(`/api/repairs/${ticket.transferTicket.id}/status`)&&r.request().method()==='POST');
   await transferBar.getByRole('button',{name:statusFa(status),exact:true}).click();
   const response=await decision;
   assert.equal(response.status(),200,await response.text());
  }
  assert.equal((await db.query(`SELECT s.name FROM ${t('repair_tickets')} t JOIN ${t('repair_statuses')} s ON s.id=t.status_id WHERE t.id=$1`,[ticket.transferTicket.id])).rows[0].name,steps.at(-1));
  assert.deepEqual(errors,[]);
  check('staff accept their assignment and use successive transfer buttons through estimate and customer approval without reloading the browser');
 }finally{await context.close();}
}
