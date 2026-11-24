import {HttpError} from '../http-error';
import type {RepairReceiptPosition} from '../repair-receipt-position';
import {parsePrintSettings,PRINT_SETTING_KEYS} from '../print-settings';
import {postgresRelation} from './postgres-auth';
import {postgresRepairAccess} from './pg-repair-workflow';
import {postgresRepairReadAccess} from './pg-repair-read';
import {pgId,pgMoney} from './pg-customer-finance';
import type {PostgresDatabase} from './postgres';
import {postgresTextFields,requirePostgresReadFields} from './pg-read-fields';

const source=(q:(name:string)=>string)=>`SELECT t.id,t.status_id,t.technician_id,t.delivery_signed_at,t.number,t.branch_id,t.customer_id,t.device_id,t.created_at,t.repair_type,t.problem,t.condition_notes,t.accessories,t.priority,t.estimated_completion,t.diagnostic_fee,t.security_type,t.delivery_signature,t.delivery_signed_name,t.delivered_at,t.postal_tracking,t.postal_sent_at,s.name status_name,c.first_name,c.last_name,c.salutation,c.mobile,c.phone,c.address,d.brand,d.model,d.type,d.serial,d.imei,d.color,u.name tech_name,b.name branch_name,b.phone branch_phone,b.address branch_address FROM ${q('repair_tickets')} t JOIN ${q('customers')} c ON c.id=t.customer_id JOIN ${q('devices')} d ON d.id=t.device_id JOIN ${q('repair_statuses')} s ON s.id=t.status_id LEFT JOIN ${q('users')} u ON u.id=t.technician_id JOIN ${q('branches')} b ON b.id=t.branch_id`;
function amount(value:unknown){if(typeof value!=='string'&&typeof value!=='bigint'&&typeof value!=='number'||!/^\d+$/.test(String(value)))throw Error('Invalid retained receipt amount');return BigInt(value);}
async function receiptPositions(db:PostgresDatabase,schema:string,tickets:Record<string,unknown>[]){
 const q=(name:string)=>postgresRelation(schema,name),ids=tickets.map(ticket=>pgId(ticket.id)),positions=new Map<number,RepairReceiptPosition>(ids.map(id=>[id,{net:BigInt(0),pending:BigInt(0),review:false}]));
 const rows=(await db.query(`SELECT t.id ticket_id,t.customer_id owner_customer,t.branch_id owner_branch,p.branch_id,p.customer_id,p.amount,p.refunded,p.settled,p.method FROM ${q('repair_tickets')} t JOIN ${q('installment_receipt_funds')} p ON p.ticket_id=t.id AND p.direction='in' WHERE t.id=ANY($1::bigint[]) ORDER BY p.id`,[ids])).rows;
 for(const row of rows){const position=positions.get(pgId(row.ticket_id))!;try{const original=amount(row.amount),refunded=amount(row.refunded);if(!['cash','card','pos','transfer','bank','check','cheque'].includes(String(row.method))||row.customer_id!==row.owner_customer||row.branch_id!==row.owner_branch||refunded>original)throw Error();if(Number(row.settled)===1)position.net+=original-refunded;else if(Number(row.settled)===0)position.pending+=original-refunded;else throw Error();}catch{position.review=true;}}
 return positions;
}
async function settings(db:PostgresDatabase,schema:string){
 const values=(await db.query(`SELECT key,value FROM ${postgresRelation(schema,'settings')} WHERE key=ANY($1::text[])`,[[...PRINT_SETTING_KEYS,'business_name','public_base_url','currency_unit']])).rows,map=Object.fromEntries(values.map(row=>[String(row.key),row.value])),base=map.public_base_url||process.env.APP_ORIGIN;
 let trackingBase:string|null=null;if(base){try{const url=new URL(String(base));if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error();trackingBase=url.origin;}catch{throw new HttpError(503,'نشانی عمومی پیگیری به تنظیم معتبر نیاز دارد.');}}
 return {currencyUnit:map.currency_unit==='rial'?'rial' as const:'toman' as const,documentSettings:parsePrintSettings(map),shop:String(map.business_name||'تعمیرگاه'),trackingBase};
}
function present(row:Record<string,unknown>){const result={...postgresTextFields(row,['number','created_at','repair_type','problem','condition_notes','accessories','priority','estimated_completion','security_type','delivery_signature','delivery_signed_name','delivery_signed_at','delivered_at','postal_tracking','postal_sent_at','status_name','first_name','last_name','salutation','mobile','phone','address','brand','model','type','serial','imei','color','tech_name','branch_name','branch_phone','branch_address']),id:pgId(row.id),customer_id:pgId(row.customer_id),device_id:pgId(row.device_id),branch_id:pgId(row.branch_id),diagnostic_fee:pgMoney(row.diagnostic_fee??0),security_value_enc:null};requirePostgresReadFields(result,['number','type']);return result;}
export async function readPostgresRepairReceipt(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number){
 const q=(name:string)=>postgresRelation(schema,name);return db.transaction(async()=>{
  await postgresRepairAccess(db,schema,token,branch,pgId(id));const visibility=await postgresRepairReadAccess(db,schema,token,branch),row=(await db.query(source(q)+' WHERE t.id=$1',[id])).rows[0];if(!row)throw new HttpError(404,'پذیرش یافت نشد.');
  const positions=await receiptPositions(db,schema,[row]);return {t:present(row),position:positions.get(id)!,hidePrices:visibility.hidePrices,...await settings(db,schema)};
 },{isolation:'repeatable read',readOnly:true});
}
export async function readPostgresRepairGroupReceipt(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,group:string){
 if(typeof group!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(group))throw new HttpError(400,'شناسهٔ قبض گروهی معتبر نیست.');const q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  const visibility=await postgresRepairReadAccess(db,schema,token,branch),rows=(await db.query(source(q)+' WHERE t.group_receipt_id=$1 ORDER BY t.id LIMIT 101',[group])).rows;if(!rows.length)throw new HttpError(404,'قبض یافت نشد.');if(rows.length>100||rows.some(row=>row.customer_id!==rows[0].customer_id||row.branch_id!==rows[0].branch_id))throw new HttpError(409,'مالکیت یا تعداد اعضای قبض به بررسی مستقل نیاز دارد.');
  for(const row of rows)await postgresRepairAccess(db,schema,token,branch,pgId(row.id));
  const positions=await receiptPositions(db,schema,rows),cash=(await db.query(`SELECT r.*,p.number,p.amount,p.refunded,p.allocated,p.credit_used,p.customer_id receipt_customer,p.branch_id receipt_branch,EXISTS(SELECT 1 FROM ${q('accounting_events')} e JOIN ${q('accounting_event_reviews')} v ON v.event_id=e.id JOIN ${q('accounting_journals')} j ON j.id=v.journal_id AND j.state='posted' WHERE e.source_type='payment' AND e.source_id=r.payment_id::text AND e.event_type='receipt') recognized FROM ${q('repair_group_receipts')} r LEFT JOIN ${q('installment_receipt_funds')} p ON p.id=r.payment_id WHERE r.group_id=$1`,[group])).rows[0];
  let groupCash=null;if(cash){if(cash.customer_id!==rows[0].customer_id||cash.branch_id!==rows[0].branch_id||cash.receipt_customer!==cash.customer_id||cash.receipt_branch!==cash.branch_id)throw new HttpError(409,'وجه و مالک قبض گروهی به تطبیق مستقل نیاز دارد.');let available:bigint|null=null;try{const value=amount(cash.amount)-amount(cash.refunded)-amount(cash.allocated)-amount(cash.credit_used);available=value>=BigInt(0)?value:null;}catch{available=null;}
   groupCash={payment_id:pgId(cash.payment_id),number:String(cash.number),amount:pgMoney(cash.amount),refunded:pgMoney(cash.refunded),allocated:pgMoney(cash.allocated),credit_used:pgMoney(cash.credit_used),evidence_reference:String(cash.evidence_reference),confirmed_at:String(cash.confirmed_at),available,accounting_state:cash.recognized?'posted':'pending_review'};
  }
  return {permissions:visibility.permissions,tickets:rows.map(present),amounts:positions,groupCash,hidePrices:visibility.hidePrices,...await settings(db,schema)};
 },{isolation:'repeatable read',readOnly:true});
}
