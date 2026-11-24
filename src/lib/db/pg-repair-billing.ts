import {createHash} from 'node:crypto';
import {HttpError} from '../http-error';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {postgresRepairAccess} from './pg-repair-workflow';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgId,pgMoney,pgRecord,lockPostgresCustomerFunds,createPostgresInvoice,confirmPostgresInvoiceInTransaction,createPostgresReceiptInTransaction,postgresInvoicePosition,postgresFinancialAudit} from './pg-customer-finance';
import type {PostgresDatabase} from './postgres';

export async function invoicePostgresRepair(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number,key:string|null){
 const initial=await postgresRepairAccess(db,schema,token,branch,pgId(id),{permission:'invoices.create'}),target=pgId(initial.ticket.branch_id);
 return postgresDurableOperation(db,schema,token??'',{permission:'invoices.create',branchId:target,operation:'repair.invoice',key,payload:{ticket_id:id},authorizeReplay:async()=>{await postgresRepairAccess(db,schema,token,target,id,{permission:'invoices.create'});}},async scope=>{
  const result=await createPostgresInvoice(db,schema,token,target,{type:'repair',ticket_id:id,customer_id:pgId(initial.ticket.customer_id),confirm:true,notes:'خدمات تعمیر'},'repair_invoice_'+createHash('sha256').update(String(key)).digest('hex').slice(0,48));
  if(result.status==='draft')await confirmPostgresInvoiceInTransaction(db,schema,scope,result.id);
  const position=await postgresInvoicePosition(db,schema,result.id);return {...result,status:position.status,total:position.original_total,paid:position.net_paid};
 });
}
export async function settlePostgresRepair(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number,payload:unknown,key:string|null){
 const b=pgRecord(payload),amount=pgMoney(b.amount??0),method=typeof b.method==='string'?b.method:'cash';if(!['cash','card','pos','bank','transfer','other','credit'].includes(method)||method==='credit'&&amount>0||b.mark_delivered!=null&&typeof b.mark_delivered!=='boolean')throw new HttpError(400,'روش دریافت یا وضعیت تحویل معتبر نیست.');
 if(b.mark_delivered===true)throw new HttpError(409,'تحویل نهایی فقط با امضای مشتری در صفحهٔ پیگیری ثبت می‌شود؛ تسویه را جداگانه ثبت کنید.');
 const q=(name:string)=>postgresRelation(schema,name),initial=await postgresRepairAccess(db,schema,token,branch,pgId(id),{permission:'repairs.edit'}),target=pgId(initial.ticket.branch_id);
 return postgresDurableOperation(db,schema,token??'',{permission:'repairs.edit',branchId:target,operation:'repair.settle',key,payload:{ticket_id:id,...b},authorizeReplay:async()=>{await postgresRepairAccess(db,schema,token,target,id,{permission:'repairs.edit'});if(amount)await requirePostgresIdentity(db,schema,token,'payments.create',target);}},async scope=>{
  if(amount)await requirePostgresIdentity(db,schema,token,'payments.create',target);
  const peek=(await db.query(`SELECT customer_id FROM ${q('repair_tickets')} WHERE id=$1 AND branch_id=$2`,[id,target])).rows[0];if(!peek)throw new HttpError(404,'پذیرش یافت نشد.');await lockPostgresCustomerFunds(db,schema,pgId(peek.customer_id));
  const {ticket}=await postgresRepairAccess(db,schema,token,target,id,{permission:'repairs.edit',mutation:true,lock:true,scope});if(String(ticket.customer_id)!==String(peek.customer_id))throw new HttpError(409,'مالک پذیرش تغییر کرده است؛ اطلاعات تازه را بررسی کنید.');
  if(ticket.status_name==='Cancelled')throw new HttpError(409,'پذیرش لغوشده به اصلاح مستند نیاز دارد.');const invoices=(await db.query(`SELECT id,status FROM ${q('invoices')} WHERE ticket_id=$1 AND status!='cancelled' ORDER BY id LIMIT 2`,[id])).rows;if(invoices.length>1)throw new HttpError(409,'چند فاکتور فعال نیازمند تطبیق مستقل است.');if(invoices[0]?.status==='draft')throw new HttpError(409,'ابتدا پیش‌نویس فاکتور را نهایی کنید.');
  const receipt=amount?await createPostgresReceiptInTransaction(db,schema,scope,{customer_id:pgId(ticket.customer_id),ticket_id:id,invoice_id:invoices[0]?.id==null?null:pgId(invoices[0].id),amount,method,notes:'تسویهٔ پذیرش'}):null;
  const result={done:true,method,amount,payment_id:receipt?.id??null,delivered:false};await postgresFinancialAudit(db,schema,scope,'settle','repair_ticket',id,{...result,branch_id:target});return result;
 });
}
