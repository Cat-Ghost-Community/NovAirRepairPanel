import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {resolvePaging} from '../pagination';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgDay} from './pg-customer-finance';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

type Totals={c:number;subtotal:string;discount:string;tax:string;total:string};
function totals(row:Record<string,unknown>):Totals{return {c:safePostgresInteger(String(row.c)),subtotal:String(row.subtotal),discount:String(row.discount),tax:String(row.tax),total:String(row.total)};}

/** Stored document amounts, not a reconstruction using today's tax settings.
 * POS receipts represented by a confirmed invoice are counted only as invoices.
 * Credit notes remain a separate, explicitly dated source-document adjustment. */
export async function postgresVatReport(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,from:string,to:string,query:Record<string,string|undefined>={}){
 pgDay(from);pgDay(to);if(from>=to)throw new HttpError(400,'بازهٔ گزارش معتبر نیست.');
 return db.transaction(async()=>{
  const actor=await requirePostgresIdentity(db,schema,token,'finance.view',branch);if(!hasPerm(actor.permissions,'reports.view'))throw new HttpError(403,'دسترسی گزارش‌ها مجاز نیست.');
  const q=(name:string)=>postgresRelation(schema,name),args=[actor.branchId,from,to];
  const source=`FROM ${q('invoices')} i WHERE ($1::bigint IS NULL OR i.branch_id=$1) AND COALESCE(i.type,'repair')!='purchase' AND i.status NOT IN ('draft','cancelled') AND COALESCE(NULLIF(i.date,''),left(i.created_at,10))>=$2 AND COALESCE(NULLIF(i.date,''),left(i.created_at,10))<$3`;
  const sum=totals((await db.query(`SELECT COUNT(*) c,COALESCE(SUM(i.subtotal),0)::text subtotal,COALESCE(SUM(i.discount),0)::text discount,COALESCE(SUM(i.tax),0)::text tax,COALESCE(SUM(i.total),0)::text total ${source}`,args)).rows[0]),paging=resolvePaging(query,sum.c);
  const invoices=(await db.query(`SELECT i.id,i.number,COALESCE(NULLIF(i.date,''),left(i.created_at,10)) date,i.subtotal,i.discount,i.tax,i.total,i.status,COALESCE(NULLIF(c.company,''),NULLIF(concat_ws(' ',c.first_name,c.last_name),''),'—') customer_name ${source.replace(' WHERE ',` LEFT JOIN ${q('customers')} c ON c.id=i.customer_id WHERE `)} ORDER BY date,i.id LIMIT $4 OFFSET $5`,[...args,paging.perPage,paging.offset])).rows.map(row=>({id:safePostgresInteger(row.id),number:String(row.number),date:String(row.date),subtotal:String(row.subtotal),discount:String(row.discount),tax:String(row.tax),total:String(row.total),status:String(row.status),customer_name:String(row.customer_name)}));
  const byBranch=(await db.query(`SELECT i.branch_id,COALESCE(b.name,'بدون شعبه') branch_name,COUNT(*) c,COALESCE(SUM(i.subtotal),0)::text subtotal,COALESCE(SUM(i.discount),0)::text discount,COALESCE(SUM(i.tax),0)::text tax,COALESCE(SUM(i.total),0)::text total ${source.replace(' WHERE ',` LEFT JOIN ${q('branches')} b ON b.id=i.branch_id WHERE `)} GROUP BY i.branch_id,b.name ORDER BY SUM(i.tax) DESC,i.branch_id LIMIT 2001`,args)).rows.map(row=>({...totals(row),branch_id:row.branch_id==null?null:safePostgresInteger(row.branch_id),branch_name:String(row.branch_name)}));
  if(byBranch.length>2000)throw new HttpError(409,'تعداد شعب بیش از ظرفیت این گزارش است؛ شعبه را انتخاب کنید.');
  const salesTax=totals((await db.query(`SELECT COUNT(*) c,COALESCE(SUM(s.subtotal),0)::text subtotal,COALESCE(SUM(s.discount),0)::text discount,COALESCE(SUM(s.tax),0)::text tax,COALESCE(SUM(s.total),0)::text total FROM ${q('sales')} s WHERE ($1::bigint IS NULL OR s.branch_id=$1) AND s.created_at>=$2 AND s.created_at<$3 AND s.status NOT IN ('draft','cancelled') AND NOT EXISTS(SELECT 1 FROM ${q('invoices')} i WHERE i.sale_id=s.id AND i.status NOT IN ('draft','cancelled'))`,args)).rows[0]);
  const creditRow=(await db.query(`SELECT COUNT(*) c,COALESCE(SUM(n.net_amount),0)::text net,COALESCE(SUM(n.tax_amount),0)::text tax,COALESCE(SUM(n.amount),0)::text total,COUNT(*) FILTER(WHERE j.id IS NULL) source_dated FROM ${q('credit_notes')} n JOIN ${q('invoices')} i ON i.id=n.invoice_id LEFT JOIN ${q('accounting_journals')} j ON j.id=n.journal_id AND j.state IN ('posted','reversed') WHERE n.status='posted' AND COALESCE(i.type,'repair')!='purchase' AND ($1::bigint IS NULL OR n.branch_id=$1) AND COALESCE(j.posting_date,left(n.created_at,10))>=$2 AND COALESCE(j.posting_date,left(n.created_at,10))<$3`,args)).rows[0];
  const settings=new Map((await db.query(`SELECT key,value FROM ${q('settings')} WHERE key=ANY($1::text[])`,[['tax_rate','duty_rate']])).rows.map(row=>[String(row.key),String(row.value)]));
  return {totals:sum,salesTax,byBranch,invoices,taxRate:Number(settings.get('tax_rate')??0),dutyRate:Number(settings.get('duty_rate')??0),all:actor.branchId==null,paging,credits:{c:safePostgresInteger(creditRow.c),net:String(creditRow.net),tax:String(creditRow.tax),total:String(creditRow.total),sourceDated:safePostgresInteger(creditRow.source_dated)}};
 },{isolation:'repeatable read',readOnly:true});
}
