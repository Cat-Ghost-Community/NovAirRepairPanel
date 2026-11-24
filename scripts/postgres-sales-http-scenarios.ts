import assert from 'node:assert/strict';
import type {Page} from 'playwright-core';
import type {PostgresDatabase} from '../src/lib/db/postgres';
import {postgresRelation} from '../src/lib/db/postgres-auth';

type Request=(path:string,method?:string,body?:unknown,cookie?:string,key?:string)=>Promise<Response>;
export async function postgresSalesHttpAcceptance(c:{db:PostgresDatabase;schema:string;request:Request;owner:string;staff:string;customerId:number;check:(label:string)=>void}){
 const {db,schema,request,owner,staff,customerId,check}=c,q=(name:string)=>postgresRelation(schema,name),selected=owner+'; repaid_branch=1';
 async function read<T>(response:Response,expected=200):Promise<T>{assert.equal(response.status,expected,await response.clone().text());return response.json() as Promise<T>;}
 const part=await read<{id:number}>(await request('/api/parts','POST',{name:'Native POS browser item',barcode:'SYNTHETIC-PG-POS-CODE',sku:'SYNTHETIC-PG-POS-SKU',price:101,purchase_price:40,opening_qty:5,quantity_precision:2},selected,'http-pos-part'));
 const catalog=await read<{parts:Array<{id:number;stock:number}>;taxRate:number}>(await request('/api/sales?view=catalog&q=SYNTHETIC-PG-POS-CODE','GET',undefined,staff));assert.equal(catalog.taxRate,0);assert.equal(catalog.parts[0].id,part.id);assert.equal(catalog.parts[0].stock,5);
 const input={customer_id:null,method:'cash',expected_branch_id:1,expected_total:126,items:[{kind:'part',ref_id:part.id,qty:'1.25',unit_price:101}]},sale=await read<{id:number;number:string;total:number}>(await request('/api/sales','POST',input,staff,'http-pos-guest'));assert.deepEqual(await read(await request('/api/sales','POST',input,staff,'http-pos-guest')),sale);assert.equal(sale.total,126);
 const payment=(await db.query(`SELECT customer_id,amount FROM ${q('payments')} WHERE sale_id=$1`,[sale.id])).rows;assert.equal(payment.length,1);assert.equal(payment[0].customer_id,null);assert.equal(Number(payment[0].amount),126);assert.equal(Number((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[part.id])).rows[0].qty),3.75);
 const named=await read<{id:number}>(await request('/api/sales','POST',{customer_id:customerId,method:'card',expected_branch_id:1,expected_total:75,items:[{kind:'labor',name:'Synthetic named POS service',qty:1,unit_price:75}]},staff,'http-pos-named')),invoice=await read<{id:number;total:number;paid:number;status:string}>(await request('/api/invoices','POST',{type:'sale',sale_id:named.id,confirm:true,client_key:'http-pos-formal'},selected,'http-pos-formal'),201);assert.equal(invoice.total,75);assert.equal(invoice.paid,75);assert.equal(invoice.status,'paid');assert.equal(Number((await db.query(`SELECT invoice_id FROM ${q('payments')} WHERE sale_id=$1`,[named.id])).rows[0].invoice_id),invoice.id);
 const page=await request('/pos','GET',undefined,selected),html=await page.text();assert.equal(page.status,200);assert(!/\\?"digest\\?":\\?"[0-9]+/.test(html));assert.ok(html.includes('صندوق فروش'));
 check('native POS HTTP records exact guest cash without a dummy customer, issues actual stock once and links the named sale receipt to its formal invoice without duplicate money or revenue');
 return {partId:part.id,barcode:'SYNTHETIC-PG-POS-CODE'};
}
export async function postgresSalesBrowserAcceptance(c:{page:Page;db:PostgresDatabase;schema:string;origin:string;partId:number;barcode:string;check:(label:string)=>void}){
 const {page,db,schema,origin,partId,barcode,check}=c,q=(name:string)=>postgresRelation(schema,name);
 await page.context().addCookies([{name:'repaid_branch',value:'1',url:origin}]);await page.goto(origin+'/pos');const input=page.getByRole('textbox',{name:'جستجوی کالا یا اسکن بارکد',exact:true});await input.fill(barcode);await input.press('Enter');await page.getByRole('button',{name:/ثبت فروش/}).waitFor({state:'visible'});
 const checkout=page.getByRole('button',{name:/ثبت فروش/});await page.waitForFunction(()=>{const buttons=Array.from(document.querySelectorAll('button'));return buttons.some(button=>button.textContent?.includes('ثبت فروش')&&!button.disabled);});
 const before=Number((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[partId])).rows[0].qty),pending=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/sales'&&response.request().method()==='POST');await checkout.click();const response=await pending;assert.equal(response.status(),200,await response.text());const sale=await response.json();await page.getByText(sale.number,{exact:false}).first().waitFor();assert.equal(Number((await db.query(`SELECT qty FROM ${q('inventory_stock')} WHERE part_id=$1`,[partId])).rows[0].qty),before-1);assert.equal((await db.query(`SELECT id FROM ${q('payments')} WHERE sale_id=$1`,[sale.id])).rowCount,1);
 for(const width of [320,375,768,1440])for(const dark of [false,true]){await page.setViewportSize({width,height:900});await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'POS overflow '+width);}
 check('real native POS browser accepts an immediate barcode Enter before search debounce, checks out once and preserves exact stock and cash at four viewport widths in both themes');
 await page.setViewportSize({width:1440,height:900});
 const searchPattern='**/api/search?*';let failSearch=true;
 await page.route(searchPattern,async route=>{if(failSearch){failSearch=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic temporary search failure'})});}else await route.continue();});
 try{
  await page.keyboard.press('Control+k');const dialog=page.getByRole('dialog',{name:'جستجوی سراسری',exact:true});await dialog.getByRole('textbox').fill(barcode);
  await dialog.getByRole('alert').filter({hasText:'Synthetic temporary search failure'}).waitFor();await dialog.getByRole('button',{name:'تلاش دوباره',exact:true}).click();
  await dialog.getByRole('button',{name:/Native POS browser item/}).click();await page.waitForURL(origin+'/parts/'+partId);
  assert.equal(await page.getByRole('dialog',{name:'جستجوی سراسری',exact:true}).count(),0);
 }finally{await page.unroute(searchPattern);}
 check('native header Ctrl+K search reports a temporary failure, retries against the actual PostgreSQL endpoint and navigates to the real part');
}
