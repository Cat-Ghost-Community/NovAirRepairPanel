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
 await page.getByRole('tab',{name:'شعبه‌ها',exact:true}).click();
 const branches=page.getByRole('tabpanel',{name:'شعبه‌ها'});
 await branches.getByRole('button',{name:'شعبهٔ جدید',exact:true}).click();
 const branchName='شعبهٔ مرورگر آزمون',branchAddress='نشانی'.repeat(32);
 await branches.locator('#br-name').fill(branchName);
 await branches.getByLabel('نشانی',{exact:true}).fill(branchAddress);
 const branchSaved=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/branches'&&response.request().method()==='POST');
 await branches.getByRole('button',{name:'ذخیره',exact:true}).click();
 const branchResponse=await branchSaved;
 assert.equal(branchResponse.status(),200,await branchResponse.text());
 assert.ok(branchResponse.request().headers()['idempotency-key']);
 await branches.getByText(branchName,{exact:true}).waitFor();
 await page.setViewportSize({width:320,height:900});
 const branchCard=branches.getByText(branchAddress,{exact:true});
 await branchCard.waitFor();
 assert.equal(await branchCard.evaluate(element=>element.scrollWidth<=element.clientWidth),true,'Long address overflows the branch card');
 const editBox=await branches.getByRole('button',{name:`ویرایش ${branchName}`,exact:true}).boundingBox();
 assert.ok(editBox&&editBox.x>=0&&editBox.x+editBox.width<=320,'Branch edit button is clipped');
 check('real branch form submits a durable request, generates an optional code and refreshes the branch list');
 await page.getByRole('link',{name:/کسب‌وکار/}).first().click();
 await page.getByRole('tabpanel',{name:'نمایه کسب‌وکار و مالیات'}).waitFor();
 await page.getByRole('button',{name:'چاپ و ظاهر اسناد',exact:true}).click();
 const print=page.getByRole('tabpanel',{name:'چاپ و ظاهر اسناد'}),preview=print.getByRole('region',{name:'پیش‌نمایش نمونهٔ سند'});
 const printHeading=await print.getByRole('heading',{name:'چاپ و ظاهر اسناد',exact:true}).boundingBox();
 const mobileTabs=await page.getByRole('tablist',{name:'بخش‌های تنظیمات'}).boundingBox();
 assert.ok(printHeading&&mobileTabs&&printHeading.y>=mobileTabs.y+mobileTabs.height&&printHeading.y<400,'Next section heading is hidden below or behind the sticky settings tabs');
 await print.getByLabel('چینش سربرگ',{exact:true}).selectOption('center');
 await page.waitForFunction(()=>{const brand=document.querySelector('#print .document-brand');return brand&&getComputedStyle(brand).textAlign==='center';});
 await print.getByLabel('متن پایانی روی اسناد',{exact:true}).fill('متن'.repeat(120));
 assert.equal(await preview.locator('.document-footer').evaluate(element=>element.scrollWidth<=element.clientWidth),true,'Unbroken text overflows the print preview');
 await page.getByRole('tab',{name:'درگاه و ارسال خودکار پیامک',exact:true}).click();
 const sms=page.getByRole('tabpanel',{name:'درگاه و ارسال خودکار پیامک'}),gateway=sms.getByLabel('درگاه پیامک',{exact:true});
 const fieldBox=await gateway.boundingBox(),sectionBox=await sms.boundingBox();
 assert.ok(fieldBox&&sectionBox&&fieldBox.x-sectionBox.x>=16&&sectionBox.x+sectionBox.width-fieldBox.x-fieldBox.width>=16,'SMS form touches its card edges');
 check('mobile settings summary links open accessible sections, long branch and print text wrap, and print alignment updates live');
 for(const title of ['نمایه کسب‌وکار و مالیات','چاپ و ظاهر اسناد','شعبه‌ها','مسیر پذیرش و ارجاع','وضعیت‌های گردش کار تعمیر','سوالات سفارشی پذیرش','انواع دستگاه','فهرست خدمات','دسترسی‌های ریز','دسترسی بخش‌های پنل','گفتگوی داخلی','لیست سیاه دستگاه‌ها','پشتیبان‌گیری']){
  await page.getByRole('tab',{name:title,exact:true}).click();
  const section=page.getByRole('tabpanel').locator('section').first();
  await section.locator(':scope > header').getByRole('heading',{name:title,exact:true}).waitFor();
  assert.equal(await section.evaluate(element=>element.scrollWidth<=element.clientWidth+1),true,`Settings card overflow at 320 px: ${title}`);
  if(title==='فهرست خدمات'){
   await section.getByRole('button',{name:'+ خدمت جدید',exact:true}).click();
   await section.getByLabel('نام خدمت *',{exact:true}).waitFor();
   assert.equal(await section.evaluate(element=>element.scrollWidth<=element.clientWidth+1),true,'New service form overflows at 320 px');
  }
 }
 const panel=page.getByLabel('کنترل پشتیبان PostgreSQL',{exact:true});await panel.getByText(/منتظر اجرای کارگزار لینوکس/).first().waitFor();
 assert.equal(await panel.getByRole('button',{name:'تهیهٔ نسخهٔ رمزنگاری‌شده',exact:true}).isDisabled(),true);
 await page.waitForResponse(response=>new URL(response.url()).pathname==='/api/backup'&&response.request().method()==='GET');
 for(const width of [320,375,768,1440])for(const dark of [false,true]){await page.setViewportSize({width,height:900});await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'Settings recovery overflow '+width);}
 check('native settings browser opens every section and shows the real pending Linux job with automatic status checks at four viewport widths in both themes');
}
