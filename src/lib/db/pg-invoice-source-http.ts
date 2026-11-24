import type {NextRequest} from 'next/server';
import {HttpError} from '../http-error';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {postgresRelation} from './postgres-auth';
import {pgId,pgMoney,exactQuantity,postgresRepairInvoiceSource} from './pg-customer-finance';
import {readPostgresRepair} from './pg-repair-read';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {requirePostgresIdentity} from './pg-app-auth';

export async function postgresInvoiceSource(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number,kind:'sale'|'repair'){
 const q=(table:string)=>postgresRelation(schema,table);pgId(id);
 return db.transaction(async()=>{
  // Source snapshots are read under the same MVCC snapshot as their existing
  // invoice and receipts. The create command independently rechecks all sources.
  const existing=async()=>{const found=(await db.query(`SELECT id,number,status,total FROM ${q('invoices')} WHERE ${kind==='sale'?'sale_id':'ticket_id'}=$1 AND status!='cancelled' ORDER BY id LIMIT 2`,[id])).rows;if(found.length>1)throw new HttpError(409,'چند فاکتور فعال برای سند مبدا وجود دارد؛ تطبیق لازم است.');const row=found[0];return row?{id:pgId(row.id),number:String(row.number),status:String(row.status),total:pgMoney(row.total)}:null;};
  const item=(row:Record<string,unknown>)=>({kind:String(row.kind),ref_id:row.ref_id==null?null:pgId(row.ref_id),name:String(row.name),qty:Number(exactQuantity(row.qty)),unit_price:pgMoney(row.unit_price),discount:0,cost:pgMoney(row.cost),employee_id:row.added_by==null?null:pgId(row.added_by)});
  if(kind==='repair'){
   const bundle=await readPostgresRepair(db,schema,token,branch,id,{perPage:200});
   if(bundle.hidePrices)throw new HttpError(403,'نمایش مبالغ برای این حساب مجاز نیست.');
   if(bundle.availableAdvance==null||bundle.pendingAdvance==null)throw new HttpError(409,'پیش‌دریافت پذیرش نیازمند تطبیق مستقل است.');
   const t=bundle.t,source=await postgresRepairInvoiceSource(db,schema,t),raw=source.items.map(row=>({...row,added_by:row.employee_id}));
   return {advances:{settled:bundle.availableAdvance,pending:bundle.pendingAdvance},ticket:{id,number:String(t.number),customer_id:pgId(t.customer_id),customer_name:[t.first_name,t.last_name].filter(Boolean).join(' '),customer_mobile:t.mobile??null,device:[t.brand,t.model].filter(Boolean).join(' '),device_type:t.type??null,problem:t.problem??null,status_name:t.status_name??null,tech_id:t.technician_id==null?null:pgId(t.technician_id),tech_name:t.tech_name??null},existing_invoice:await existing(),source_totals:source.totals??null,items:raw.map(item)};
  }
  const actor=await requirePostgresIdentity(db,schema,token,'invoices.view',branch),row=(await db.query(`SELECT s.*,c.first_name,c.last_name,c.company,c.mobile FROM ${q('sales')} s LEFT JOIN ${q('customers')} c ON c.id=s.customer_id WHERE s.id=$1 AND ($2::bigint IS NULL OR s.branch_id=$2)`,[id,actor.branchId])).rows[0];if(!row)throw new HttpError(404,'فروش یافت نشد.');
  const raw=(await db.query(`SELECT * FROM ${q('sale_items')} WHERE sale_id=$1 ORDER BY id LIMIT 301`,[id])).rows;if(raw.length>300)throw new HttpError(409,'تعداد اقلام فروش بیش از ظرفیت یک فاکتور است.');
  const payments=(await db.query(`SELECT method,amount FROM ${q('payments')} WHERE sale_id=$1 AND branch_id=$2 ORDER BY id LIMIT 1001`,[id,row.branch_id])).rows;if(payments.length>1000)throw new HttpError(409,'تعداد اسناد وجه فروش به بررسی مستقل نیاز دارد.');
  return {sale:{id,number:String(row.number),customer_id:row.customer_id==null?null:pgId(row.customer_id),customer_name:row.customer_id==null?null:String(row.company||[row.first_name,row.last_name].filter(Boolean).join(' ')),customer_mobile:row.mobile??null,total:pgMoney(row.total),subtotal:pgMoney(row.subtotal),tax:pgMoney(row.tax),discount:pgMoney(row.discount),status:String(row.status),created_at:row.created_at,payments:payments.map(p=>({method:String(p.method),amount:safePostgresInteger(p.amount)}))},existing_invoice:await existing(),items:raw.map(item)};
 },{isolation:'repeatable read',readOnly:true});
}
export async function postgresInvoiceSourceHttp(req:NextRequest,id:string,kind:'sale'|'repair'){
 try{const ctx=await postgresFinancialRequest(req,kind==='sale'?'invoices.view':'invoices.create');return Response.json(await postgresInvoiceSource(ctx.database,ctx.schema,ctx.token,ctx.branchId,pgId(id),kind),{headers:{'Cache-Control':'no-store'}});}catch(error){return postgresFailure(error);}
}
