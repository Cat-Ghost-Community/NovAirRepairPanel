import assert from 'node:assert/strict';
import type {Page} from 'playwright-core';
import type {PostgresDatabase} from '../src/lib/db/postgres';
import {postgresRelation} from '../src/lib/db/postgres-auth';

type Request=(path:string,method?:string,body?:unknown,cookie?:string,key?:string)=>Promise<Response>;
export async function postgresRecoveryHttpAcceptance(c:{db:PostgresDatabase;schema:string;request:Request;owner:string;staff:string;check:(label:string)=>void}){
 const {db,schema,request,owner,staff,check}=c,q=(name:string)=>postgresRelation(schema,name);
 assert.equal((await request('/api/backup','GET',undefined,staff)).status,403);
 assert.equal((await request('/api/backup?download=unsupported','GET',undefined,owner)).status,409);
 assert.equal((await request('/api/backup','POST',{action:'drop_database'},owner,'http-recovery-invalid')).status,400);
 const body={action:'create'},response=await request('/api/backup','POST',body,owner,'http-recovery-create');assert.equal(response.status,202,await response.clone().text());
 const queued=await response.json();assert.equal(queued.state,'queued');assert.equal(queued.production_activated,false);
 const replay=await request('/api/backup','POST',body,owner,'http-recovery-create');assert.equal(replay.status,202);assert.deepEqual(await replay.json(),queued);
 assert.equal((await request('/api/backup','POST',{action:'rehearse'},owner,'http-recovery-no-overlap')).status,409);
 const history=await request('/api/backup','GET',undefined,owner);assert.equal(history.status,200);const data=await history.json();assert.equal(data.jobs[0].state,'queued');assert.equal(data.jobs[0].result,null);assert.equal(data.active_job.id,queued.job_id);assert(!JSON.stringify(data).includes('lease_hash'));assert(!JSON.stringify(data).includes('REPAID_PG_URL'));assert.match(history.headers.get('cache-control')??'',/no-store/);
 assert.equal((await db.query(`SELECT count(*) count FROM ${q('pg_recovery_jobs')} WHERE id=$1 AND state='queued' AND result_json IS NULL`,[queued.job_id])).rows[0].count,'1');
 check('native backup HTTP queues one durable Linux request, reports pending truthfully, protects senior access and rejects overlapping jobs and historical local storage downloads');
}
export async function postgresRecoveryBrowserAcceptance(c:{page:Page;origin:string;check:(label:string)=>void}){
 const {page,origin,check}=c;
 await page.setViewportSize({width:1440,height:1000});await page.goto(origin+'/settings');await page.getByRole('heading',{name:'تنظیمات',exact:true}).waitFor();
 for(const title of ['نمایه کسب‌وکار و مالیات','چاپ و ظاهر اسناد','شعبه‌ها','مسیر پذیرش و ارجاع','وضعیت‌های گردش کار تعمیر','سوالات سفارشی پذیرش','انواع دستگاه','فهرست خدمات','دسترسی‌های ریز','گفتگوی داخلی','لیست سیاه دستگاه‌ها','پشتیبان‌گیری']){
  await page.getByRole('tab',{name:title,exact:true}).click();await page.getByRole('heading',{name:title,exact:true}).waitFor();
 }
 const panel=page.getByLabel('کنترل پشتیبان PostgreSQL',{exact:true});await panel.getByText(/منتظر اجرای کارگزار لینوکس/).first().waitFor();
 assert.equal(await panel.getByRole('button',{name:'تهیهٔ نسخهٔ رمزنگاری‌شده',exact:true}).isDisabled(),true);
 await page.waitForResponse(response=>new URL(response.url()).pathname==='/api/backup'&&response.request().method()==='GET');
 for(const width of [320,375,768,1440])for(const dark of [false,true]){await page.setViewportSize({width,height:900});await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'Settings recovery overflow '+width);}
 check('native settings browser opens every section and shows the real pending Linux job with automatic status checks at four viewport widths in both themes');
}
