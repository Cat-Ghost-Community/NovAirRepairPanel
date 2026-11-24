import assert from 'node:assert/strict';
import type {Page} from 'playwright-core';
import type {PostgresDatabase} from '../src/lib/db/postgres';
import {postgresRelation} from '../src/lib/db/postgres-auth';

type Request=(path:string,method?:string,body?:unknown,cookie?:string,key?:string)=>Promise<Response>;
export async function postgresServiceCreditHttpAcceptance(c:{db:PostgresDatabase;schema:string;request:Request;owner:string;reviewer:string;foreign:string;customerId:number;check:(label:string)=>void}){
 const {db,schema,request,owner,reviewer,foreign,customerId,check}=c,q=(name:string)=>postgresRelation(schema,name),selected=owner+'; repaid_branch=1',independent=reviewer+'; repaid_branch=1',day=new Date().toISOString().slice(0,10);
 async function read<T>(response:Response,expected=200):Promise<T>{assert.equal(response.status,expected,await response.clone().text());return response.json() as Promise<T>;}
 const invoice=await read<{id:number}>(await request('/api/invoices','POST',{type:'sale',customer_id:customerId,confirm:true,items:[{kind:'labor',name:'HTTP service correction',qty:1,unit_price:10000}]},selected,'http-service-source'),201);
 const original=(await db.query(`SELECT i.total,i.tax,l.id line_id FROM ${q('invoices')} i JOIN ${q('invoice_items')} l ON l.invoice_id=i.id WHERE i.id=$1`,[invoice.id])).rows[0],event=(await db.query(`SELECT id FROM ${q('accounting_events')} WHERE source_type='invoice' AND source_id=$1 AND event_type='confirm'`,[String(invoice.id)])).rows[0];
 if(!(await db.query(`SELECT 1 FROM ${q('accounting_event_reviews')} WHERE event_id=$1`,[event.id])).rowCount)await read(await request('/api/accounting','POST',{action:'review_event',id:Number(event.id),posting_date:day,reason:'Independent actual service invoice recognition',lines:[{account_code:'1100',debit:Number(original.total),customer_id:customerId},{account_code:'4010',credit:Number(original.total)-Number(original.tax)},...(Number(original.tax)>0?[{account_code:'2020',credit:Number(original.tax)}]:[])]},independent,'http-service-original-ledger'));
 const body={action:'propose',invoice_id:invoice.id,reason:'Actual customer agreement correction',evidence_reference:'HTTP service customer agreement',tax_amount:Number(original.tax)>0?1:0,lines:[{invoice_item_id:Number(original.line_id),net_amount:17}]};
 const note=await read<{id:number;number:string}>(await request('/api/service-credits','POST',body,selected,'http-service-propose'));
 assert.deepEqual(await read(await request('/api/service-credits','POST',body,selected,'http-service-propose')),note);
 assert.equal((await request('/api/service-credits','POST',{action:'approve',id:note.id},selected,'http-service-self-approval')).status,403);
 assert.equal((await request('/api/service-credits?invoice_id='+invoice.id,'GET',undefined,foreign)).status,403);
 assert.equal((await request('/api/service-credits?invoice_id='+invoice.id,'GET',undefined,owner+'; repaid_branch=2')).status,404);
 await read(await request('/api/service-credits','POST',{action:'approve',id:note.id},independent,'http-service-approve'));
 const posted=await read<{journal_id:number}>(await request('/api/service-credits','POST',{action:'post',id:note.id,date:day},selected,'http-service-post'));
 assert.deepEqual(await read(await request('/api/service-credits','POST',{action:'post',id:note.id,date:day},selected,'http-service-post')),posted);
 assert.equal((await request('/api/service-credits','POST',{action:'reverse',id:note.id,date:day,reason:'Original approver must not reverse'},independent,'http-service-approver-reverse')).status,409);
 const reversed=await read<{id:number}>(await request('/api/service-credits','POST',{action:'reverse',id:note.id,date:day,reason:'Documented independent service reversal'},selected,'http-service-reverse'));
 assert.equal((await db.query(`SELECT reversal_of FROM ${q('accounting_journals')} WHERE id=$1`,[reversed.id])).rows[0].reversal_of,String(posted.journal_id));
 const detail=await read<{invoice:{total:number};notes:{status:string}[]}>(await request('/api/service-credits?invoice_id='+invoice.id,'GET',undefined,selected));assert.equal(detail.invoice.total,Number(original.total));assert.equal(detail.notes[0].status,'reversed');
 check('native service-credit HTTP binds real original revenue, independent approval, source posting, exact replay and genuine opposite reversal');
 return {invoiceId:invoice.id};
}
export async function postgresServiceCreditBrowserAcceptance(c:{page:Page;origin:string;invoiceId:number;check:(label:string)=>void}){
 const {page,origin,invoiceId,check}=c;
 await page.goto(origin+'/returns/services?invoice_id='+invoiceId);
 await page.getByRole('heading',{name:'اصلاح مالی خدمات',exact:true}).waitFor();await page.getByText('برگشت‌شده',{exact:true}).waitFor();
 await page.getByRole('textbox',{name:'اعتبار ردیف HTTP service correction',exact:true}).fill('1');
 await page.getByText('دلیل اصلاح',{exact:true}).locator('..').locator('textarea').fill('Browser actual documented service agreement');
 await page.getByText('مرجع تصمیم مشتری و مالیات',{exact:true}).locator('..').locator('input').fill('Browser verified customer reference');
 const response=page.waitForResponse(response=>response.url().endsWith('/api/service-credits')&&response.request().method()==='POST');
 await page.getByRole('button',{name:'ارسال برای تأیید مستقل',exact:true}).click();assert.equal((await response).status(),200);
 await page.getByText('Browser actual documented service agreement',{exact:true}).waitFor();
 for(const width of [320,375,768,1440])for(const dark of [false,true]){await page.setViewportSize({width,height:900});await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'Service credit overflow '+width);}
 check('native service-credit browser submits the existing real form, refreshes history and remains within four viewport widths in both themes');
}
