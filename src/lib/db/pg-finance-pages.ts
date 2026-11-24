import type {PostgresReadTables} from './pg-read-types';
import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {resolvePaging} from '../pagination';
import {bankRegisterTotal} from '../bank-input';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import {pgDay,pgId} from './pg-customer-finance';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

type Query=Record<string,string|undefined>;
const integers=new Set(['id','account_id','to_account_id','bank_account_id','branch_id','customer_id','supplier_id','invoice_id','sale_id','payment_id','user_id','created_by','amount','paid_amount','seq','legacy_review','schedule_id','schedule_term_id','remaining','current_balance','opening_balance','is_active']);
function rows<T>(input:Record<string,unknown>[]){return input.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value!=null&&integers.has(key)?safePostgresInteger(value as string|number|bigint):value]))) as T[];}
function search(sp:Query){const q=(sp.q??'').trim();if(q.length>200||q.includes('\0'))throw new HttpError(400,'جست‌وجو معتبر نیست.');for(const key of ['from','to'])if(sp[key])pgDay(sp[key]);return q;}

export class PostgresFinancePages{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(table:string)=>postgresRelation(this.schema,table);
 async installments(token:string|undefined,branch:number|null,sp:Query){
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'finance.view',branch),query=search(sp),values=[scope.branchId,sp.status??'',sp.from??'',sp.to??'',sp.overdue==='1',query,new Date().toISOString().slice(0,10)];
   const from=`FROM ${this.q('effective_installments')} i LEFT JOIN ${this.q('customers')} cu ON cu.id=i.customer_id LEFT JOIN ${this.q('invoices')} inv ON inv.id=i.invoice_id`,where=`($1::bigint IS NULL OR i.branch_id=$1) AND ($2='' OR i.status=$2) AND ($3='' OR i.due_date>=$3) AND ($4='' OR i.due_date<=$4) AND (NOT $5::boolean OR i.status!='paid' AND i.due_date<$7) AND ($6='' OR concat_ws(' ',cu.first_name,cu.last_name) ILIKE '%'||$6||'%' OR inv.number ILIKE '%'||$6||'%')`;
   const total=safePostgresInteger((await this.db.query(`SELECT count(*) n ${from} WHERE ${where}`,values)).rows[0].n),paging=resolvePaging(sp,total);
   const installments=rows<PostgresReadTables['installments']&{legacy_review:number;schedule_id:number|null;schedule_term_id:number|null;customer_name:string;invoice_number:string|null}>((await this.db.query(`SELECT i.*,concat_ws(' ',cu.first_name,cu.last_name) customer_name,inv.number invoice_number ${from} WHERE ${where} ORDER BY i.due_date,i.id LIMIT $8 OFFSET $9`,[...values,paging.perPage,paging.offset])).rows);
   const remaining=BigInt((await this.db.query(`SELECT COALESCE(SUM(amount-paid_amount) FILTER(WHERE legacy_review=0 AND status IN ('pending','partially_paid','overdue')),0)::text n FROM ${this.q('effective_installments')} WHERE ($1::bigint IS NULL OR branch_id=$1)`,[scope.branchId])).rows[0].n);
   const collected=BigInt((await this.db.query(`SELECT COALESCE(SUM(p.amount-p.refunded),0)::text n FROM ${this.q('installment_receipt_funds')} p WHERE p.direction='in' AND p.settled AND ($1::bigint IS NULL OR p.branch_id=$1) AND (EXISTS(SELECT 1 FROM ${this.q('installments')} i WHERE i.invoice_id=p.invoice_id) OR EXISTS(SELECT 1 FROM ${this.q('installment_schedules')} s WHERE s.invoice_id=p.invoice_id))`,[scope.branchId])).rows[0].n);
   const unpaidInvoices=rows<{id:number;number:string|null;remaining:number}>((await this.db.query(`SELECT id,number,total-paid remaining FROM ${this.q('effective_invoices')} WHERE type!='purchase' AND status NOT IN ('draft','cancelled') AND total>paid AND ($1::bigint IS NULL OR branch_id=$1) ORDER BY id DESC LIMIT 50`,[scope.branchId])).rows);
   return {installments,unpaidInvoices,totals:{remaining,collected},...paging,fp:{status:sp.status??'',from:sp.from??'',to:sp.to??'',q:sp.q??'',overdue:sp.overdue??''},canManage:hasPerm(scope.permissions,'finance.manage'),canReceive:hasPerm(scope.permissions,'payments.create')};
  },{isolation:'repeatable read',readOnly:true});
 }
 async credit(token:string|undefined,branch:number|null,sp:Query){
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'finance.view',branch),query=search(sp),customer=sp.customer_id?pgId(sp.customer_id):null;
   const branches=(await this.db.query(`SELECT id,name FROM ${this.q('branches')} WHERE is_active=1 AND ($1::bigint IS NULL OR id=$1) ORDER BY id`,[scope.branchId])).rows.map(r=>({id:safePostgresInteger(r.id),name:String(r.name)}));
   const where=`EXISTS(SELECT 1 FROM ${this.q('payments')} p WHERE p.customer_id=c.id AND ($1::bigint IS NULL OR p.branch_id=$1) UNION ALL SELECT 1 FROM ${this.q('invoices')} i WHERE i.customer_id=c.id AND ($1::bigint IS NULL OR i.branch_id=$1)) AND ($2='' OR concat_ws(' ',c.first_name,c.last_name) ILIKE '%'||$2||'%' OR c.mobile ILIKE '%'||$2||'%') AND ($3::bigint IS NULL OR c.id=$3)`,args=[scope.branchId,customer?'':query,customer];
   const total=safePostgresInteger((await this.db.query(`SELECT count(*) n FROM ${this.q('customers')} c WHERE ${where}`,args)).rows[0].n),paging=resolvePaging(sp,total);
   const customers=rows<Pick<PostgresReadTables['customers'],'id'|'first_name'|'last_name'|'branch_id'|'mobile'>>((await this.db.query(`SELECT c.id,c.first_name,c.last_name,c.branch_id,c.mobile FROM ${this.q('customers')} c WHERE ${where} ORDER BY c.id DESC LIMIT $4 OFFSET $5`,[...args,paging.perPage,paging.offset])).rows);
   const row=customer?customers[0]??null:null,initialBranch=scope.branchId??(branches.some(b=>b.id===row?.branch_id)?Number(row?.branch_id):branches[0]?.id??0);
   return {rows:customers,row,customer,branches,search:query,paging,total,initialBranch,canManage:hasPerm(scope.permissions,'finance.manage')};
  },{isolation:'repeatable read',readOnly:true});
 }
 async expenses(token:string|undefined,branch:number|null,sp:Query){
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'expenses.view',branch),query=search(sp),values=[scope.branchId,sp.category??'',query],where=`($1::bigint IS NULL OR e.branch_id=$1) AND ($2='' OR e.category=$2) AND ($3='' OR e.vendor ILIKE '%'||$3||'%' OR e.description ILIKE '%'||$3||'%' OR e.category ILIKE '%'||$3||'%')`;
   const total=safePostgresInteger((await this.db.query(`SELECT count(*) n FROM ${this.q('expenses')} e WHERE ${where}`,values)).rows[0].n),paging=resolvePaging(sp,total);
   const expenses=rows<PostgresReadTables['expenses']&{branch_name:string|null;user_name:string|null}>((await this.db.query(`SELECT e.*,b.name branch_name,u.name user_name FROM ${this.q('expenses')} e LEFT JOIN ${this.q('branches')} b ON b.id=e.branch_id LEFT JOIN ${this.q('users')} u ON u.id=e.user_id WHERE ${where} ORDER BY e.date DESC,e.id DESC LIMIT $4 OFFSET $5`,[...values,paging.perPage,paging.offset])).rows);
   const byCategory=(await this.db.query(`SELECT category,COALESCE(SUM(amount),0)::text total FROM ${this.q('expenses')} WHERE ($1::bigint IS NULL OR branch_id=$1) AND date>=$2 GROUP BY category ORDER BY SUM(amount) DESC`,[scope.branchId,new Date().toISOString().slice(0,7)+'-01'])).rows.map(row=>({category:String(row.category??''),total:BigInt(row.total)}));
   return {expenses,byCategory,monthTotal:byCategory.reduce((sum,row)=>sum+row.total,BigInt(0)),...paging};
  },{isolation:'repeatable read',readOnly:true});
 }
 async bank(token:string|undefined,branch:number|null,sp:Query){
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'finance.view',branch);if(!['owner','admin'].includes(scope.session.user.role))throw new HttpError(403,'حساب‌های مرکزی فقط در اختیار مدیر ارشد است.');
   const query=search(sp),values=[sp.account?pgId(sp.account):null,sp.type??'',sp.from??'',sp.to??'',query],where=`($1::bigint IS NULL OR t.account_id=$1) AND ($2='' OR t.type=$2) AND ($3='' OR COALESCE(t.date,substr(t.created_at,1,10))>=$3) AND ($4='' OR COALESCE(t.date,substr(t.created_at,1,10))<=$4) AND ($5='' OR t.ref ILIKE '%'||$5||'%' OR t.description ILIKE '%'||$5||'%')`;
   const txnCount=safePostgresInteger((await this.db.query(`SELECT count(*) n FROM ${this.q('bank_transactions')} t WHERE ${where}`,values)).rows[0].n),paging=resolvePaging(sp,txnCount);
   const accounts=rows<PostgresReadTables['bank_accounts']>((await this.db.query(`SELECT * FROM ${this.q('bank_accounts')} WHERE is_active=1 ORDER BY id`)).rows),txns=rows<PostgresReadTables['bank_transactions']&{account_name:string|null}>((await this.db.query(`SELECT t.*,a.name account_name FROM ${this.q('bank_transactions')} t LEFT JOIN ${this.q('bank_accounts')} a ON a.id=t.account_id WHERE ${where} ORDER BY t.id DESC LIMIT $6 OFFSET $7`,[...values,paging.perPage,paging.offset])).rows);
   return {accounts,txns,txnCount,...paging,fp:{account:sp.account??'',type:sp.type??'',from:sp.from??'',to:sp.to??'',q:sp.q??''},total:bankRegisterTotal(accounts as {current_balance:unknown}[]),canManage:hasPerm(scope.permissions,'finance.manage')};
  },{isolation:'repeatable read',readOnly:true});
 }
 async checks(token:string|undefined,branch:number|null,sp:Query){
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'finance.view',branch),query=search(sp),values=[scope.branchId,sp.kind??'',sp.status??'',sp.account?pgId(sp.account):null,sp.from??'',sp.to??'',query];
   const from=`FROM ${this.q('checks')} c LEFT JOIN ${this.q('customers')} cu ON cu.id=c.customer_id LEFT JOIN ${this.q('bank_accounts')} ba ON ba.id=c.bank_account_id`,name="COALESCE(cu.first_name,'')||' '||COALESCE(cu.last_name,'')",where=`($1::bigint IS NULL OR c.branch_id=$1) AND ($2='' OR c.kind=$2) AND ($3='' OR c.status=$3) AND ($4::bigint IS NULL OR c.bank_account_id=$4) AND ($5='' OR c.due_date>=$5) AND ($6='' OR c.due_date<=$6) AND ($7='' OR c.number ILIKE '%'||$7||'%' OR c.sayad_id ILIKE '%'||$7||'%' OR (${name}) ILIKE '%'||$7||'%')`;
   const total=safePostgresInteger((await this.db.query(`SELECT count(*) n ${from} WHERE ${where}`,values)).rows[0].n),paging=resolvePaging(sp,total),checks=rows<PostgresReadTables['checks']&{customer_name:string|null;bank_account_name:string|null}>((await this.db.query(`SELECT c.*,${name} customer_name,ba.name bank_account_name ${from} WHERE ${where} ORDER BY c.due_date,c.id LIMIT $8 OFFSET $9`,[...values,paging.perPage,paging.offset])).rows),accounts=rows<PostgresReadTables['bank_accounts']>((await this.db.query(`SELECT id,name,bank_name FROM ${this.q('bank_accounts')} WHERE is_active=1 ORDER BY id`)).rows);
   const summary=(await this.db.query(`SELECT kind,status,count(*)::text count,COALESCE(sum(amount),0)::text total FROM ${this.q('checks')} WHERE ($1::bigint IS NULL OR branch_id=$1) GROUP BY kind,status`,[scope.branchId])).rows;
   return {checks,accounts,summary,...paging,filterParams:{kind:sp.kind??'',status:sp.status??'',account:sp.account??'',from:sp.from??'',to:sp.to??'',q:sp.q??''}};
  },{isolation:'repeatable read',readOnly:true});
 }
 async payments(token:string|undefined,branch:number|null,sp:Query){
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'payments.view',branch),query=search(sp),values=[scope.branchId,sp.method??'',sp.direction??'',query],settled=`(p.method NOT IN ('check','cheque') OR EXISTS(SELECT 1 FROM ${this.q('checks')} c WHERE c.payment_id=p.id AND c.status='passed'))`;
   const from=`FROM ${this.q('payments')} p LEFT JOIN ${this.q('customers')} c ON c.id=p.customer_id LEFT JOIN ${this.q('invoices')} i ON i.id=p.invoice_id LEFT JOIN ${this.q('sales')} s ON s.id=p.sale_id`,where=`($1::bigint IS NULL OR p.branch_id=$1) AND ($2='' OR p.method=$2) AND ($3='' OR p.direction=$3) AND ($4='' OR p.number ILIKE '%'||$4||'%' OR (COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'')) ILIKE '%'||$4||'%')`;
   const total=safePostgresInteger((await this.db.query(`SELECT count(*) n ${from} WHERE ${where}`,values)).rows[0].n),paging=resolvePaging(sp,total),payments=rows<PostgresReadTables['payments']&{first_name:string|null;last_name:string|null;invoice_number:string|null;sale_number:string|null;settled:number}>((await this.db.query(`SELECT p.*,${settled} settled,c.first_name,c.last_name,i.number invoice_number,s.number sale_number ${from} WHERE ${where} ORDER BY p.created_at DESC,p.id DESC LIMIT $5 OFFSET $6`,[...values,paging.perPage,paging.offset])).rows),refunds=rows<PostgresReadTables['refunds']&{first_name:string|null;last_name:string|null;user_name:string|null}>((await this.db.query(`SELECT r.*,c.first_name,c.last_name,u.name user_name FROM ${this.q('refunds')} r LEFT JOIN ${this.q('customers')} c ON c.id=r.customer_id LEFT JOIN ${this.q('users')} u ON u.id=r.user_id WHERE ($1::bigint IS NULL OR r.branch_id=$1) ORDER BY r.created_at DESC,r.id DESC LIMIT 5`,[scope.branchId])).rows);
   const now=new Date(),today=now.toISOString().slice(0,10),month=today.slice(0,7)+'-01',until=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1)).toISOString().slice(0,10);
   const cash=(await this.db.query(`WITH cash_events AS(SELECT p.branch_id,CASE WHEN p.method IN ('check','cheque') THEN c.settled_at ELSE p.created_at END event_at,CASE WHEN p.direction='in' THEN p.amount ELSE 0 END inflow FROM ${this.q('payments')} p LEFT JOIN ${this.q('checks')} c ON c.payment_id=p.id WHERE ${settled} UNION ALL SELECT r.branch_id,r.created_at,CASE WHEN p.direction='out' THEN r.amount ELSE 0 END FROM ${this.q('refunds')} r JOIN ${this.q('payments')} p ON p.id=r.payment_id WHERE ${settled}) SELECT COALESCE(SUM(inflow) FILTER(WHERE substr(event_at,1,10)>=$2),0)::text today,COALESCE(SUM(inflow),0)::text month_total FROM cash_events WHERE ($1::bigint IS NULL OR branch_id=$1) AND substr(event_at,1,10)>=$3 AND substr(event_at,1,10)<$4`,[scope.branchId,today,month,until])).rows[0];
   const refunded=BigInt((await this.db.query(`SELECT COALESCE(SUM(amount),0)::text n FROM ${this.q('refunds')} WHERE ($1::bigint IS NULL OR branch_id=$1) AND substr(created_at,1,10)>=$2`,[scope.branchId,month])).rows[0].n);
   return {payments,refunds,...paging,inToday:BigInt(cash.today),inMonth:BigInt(cash.month_total),refunded};
  },{isolation:'repeatable read',readOnly:true});
 }
}
