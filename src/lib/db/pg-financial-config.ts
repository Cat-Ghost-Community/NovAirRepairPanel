import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {percentRial,rial} from '../money';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

/** Display settings only. Financial commands always calculate authoritative
 * amounts again under their own transaction; a client rate is never trusted. */
export async function postgresFinancialConfig(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null){
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,undefined,branch),can=(permission:string)=>hasPerm(scope.permissions,permission);
  if(!can('purchasing.manage')&&!can('invoices.view'))throw new HttpError(403,'دسترسی به تنظیمات مالی مجاز نیست.');
  const rows=(await db.query(`SELECT key,value FROM ${postgresRelation(schema,'settings')} WHERE key=ANY($1::text[])`,[['tax_rate','duty_rate','round_to','vat_enabled','business_name']])).rows,settings=new Map(rows.map(row=>[String(row.key),String(row.value)]));
  const rate=(key:string)=>{const value=settings.get(key)??'0';try{percentRial(100,value);const number=Number(value);if(!Number.isFinite(number)||number>100)throw Error('Invalid percentage');return number;}catch{throw new HttpError(409,'نرخ مالی نیازمند بررسی مدیر است.');}};
  let roundTo:number;try{roundTo=rial(settings.get('round_to')??'0');}catch{throw new HttpError(409,'تنظیم گرد کردن مبلغ نیازمند بررسی مدیر است.');}
  return {tax_rate:settings.get('vat_enabled')==='0'?0:rate('tax_rate'),duty_rate:rate('duty_rate'),round_to:roundTo,vat_configured:settings.has('tax_rate'),business_name:settings.get('business_name')??'RePaird',branch_id:scope.branchId,can_edit_price:can('invoices.edit'),can_pay:can('payments.create'),can_purchase:can('purchasing.manage'),can_invoice:can('invoices.create')};
 },{isolation:'repeatable read',readOnly:true});
}
