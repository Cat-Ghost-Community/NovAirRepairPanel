import {HttpError} from '../http-error';
import {customerDisplayName} from '../customer-identity';
import {fmtMoney,type CurrencyUnit} from '../format';
import {hasPerm} from '../perms-shared';
import {statusFa} from '../status-fa';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRepairReadAccess} from './pg-repair-read';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

type Result={id:number;title:string;subtitle:string;href:string};
export async function searchPostgresApplication(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,input:string){
 const search=input.trim();if(search.length>200||search.includes('\0'))throw new HttpError(400,'عبارت جست‌وجو معتبر نیست.');
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,undefined,branch),q=(name:string)=>postgresRelation(schema,name),can=(perm:string)=>hasPerm(scope.permissions,perm),id=(row:Record<string,unknown>)=>safePostgresInteger(row.id as string),text=(value:unknown)=>value==null?'':String(value);
  if(!search)return {};
  let tickets:Result[]=[],customers:Result[]=[],devices:Result[]=[],parts:Result[]=[],invoices:Result[]=[],suppliers:Result[]=[];
  if(can('repairs.view')){
   const access=await postgresRepairReadAccess(db,schema,token,scope.branchId);
   const rows=(await db.query(`SELECT t.id,t.number,c.first_name,c.last_name,c.salutation,d.brand,d.model,s.name status_name FROM ${q('repair_tickets')} t JOIN ${q('customers')} c ON c.id=t.customer_id JOIN ${q('devices')} d ON d.id=t.device_id JOIN ${q('repair_statuses')} s ON s.id=t.status_id WHERE ($1::bigint IS NULL OR t.branch_id=$1) AND (NOT $2::boolean OR t.technician_id=$3 OR t.technician2_id=$3) AND (t.number ILIKE '%'||$4||'%' OR c.mobile ILIKE '%'||$4||'%' OR d.serial ILIKE '%'||$4||'%' OR d.imei ILIKE '%'||$4||'%' OR c.first_name ILIKE '%'||$4||'%' OR c.last_name ILIKE '%'||$4||'%') ORDER BY t.created_at DESC,t.id DESC LIMIT 8`,[scope.branchId,access.assigned,scope.session.user.id,search])).rows;
   tickets=rows.map(row=>({id:id(row),title:text(row.number)+' — '+customerDisplayName(row),subtitle:[row.brand,row.model].filter(Boolean).join(' ')+' · '+text(row.status_name),href:'/repairs/'+id(row)}));
  }
  if(can('customers.view')){
   const rows=(await db.query(`SELECT c.id,c.first_name,c.last_name,c.salutation,c.company,c.mobile,c.email FROM ${q('customers')} c WHERE ($1::bigint IS NULL OR EXISTS(SELECT 1 FROM ${q('customer_branch_access')} a WHERE a.customer_id=c.id AND a.branch_id=$1)) AND (COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') ILIKE '%'||$2||'%' OR c.company ILIKE '%'||$2||'%' OR c.mobile ILIKE '%'||$2||'%' OR c.email ILIKE '%'||$2||'%' OR c.code ILIKE '%'||$2||'%') ORDER BY c.id DESC LIMIT 8`,[scope.branchId,search])).rows;
   customers=rows.map(row=>({id:id(row),title:row.company?text(row.company)+' ('+customerDisplayName(row)+')':customerDisplayName(row),subtitle:[row.mobile,row.email].filter(Boolean).join(' '),href:'/customers/'+id(row)}));
  }
  if(can('devices.view')){
   const rows=(await db.query(`SELECT d.id,d.brand,d.model,d.type,d.serial,d.imei,c.first_name,c.last_name,c.salutation FROM ${q('devices')} d JOIN ${q('customers')} c ON c.id=d.customer_id WHERE ($1::bigint IS NULL OR EXISTS(SELECT 1 FROM ${q('device_branch_access')} a WHERE a.device_id=d.id AND a.branch_id=$1)) AND (d.model ILIKE '%'||$2||'%' OR d.brand ILIKE '%'||$2||'%' OR d.serial ILIKE '%'||$2||'%' OR d.imei ILIKE '%'||$2||'%' OR COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') ILIKE '%'||$2||'%') ORDER BY d.id DESC LIMIT 8`,[scope.branchId,search])).rows;
   devices=rows.map(row=>({id:id(row),title:[row.brand,row.model].filter(Boolean).join(' '),subtitle:[row.type,row.serial??row.imei,customerDisplayName(row)].filter(Boolean).join(' · '),href:'/devices/'+id(row)}));
  }
  if(can('inventory.view')){
   const rows=(await db.query(`SELECT id,sku,name,category FROM ${q('parts')} WHERE name ILIKE '%'||$1||'%' OR sku ILIKE '%'||$1||'%' OR barcode ILIKE '%'||$1||'%' OR compatibility ILIKE '%'||$1||'%' ORDER BY id DESC LIMIT 8`,[search])).rows;
   parts=rows.map(row=>({id:id(row),title:text(row.name),subtitle:[row.sku,row.category].filter(Boolean).join(' · '),href:'/parts/'+id(row)}));
  }
  if(can('invoices.view')){
   const currency=(await db.query(`SELECT value FROM ${q('settings')} WHERE key='currency_unit'`)).rows[0]?.value;
   const unit:CurrencyUnit=currency==='rial'?'rial':'toman';
   const rows=(await db.query(`SELECT i.id,i.number,i.total,i.status,c.first_name,c.last_name,c.salutation FROM ${q('effective_invoices')} i JOIN ${q('customers')} c ON c.id=i.customer_id WHERE ($1::bigint IS NULL OR i.branch_id=$1) AND (i.number ILIKE '%'||$2||'%' OR COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') ILIKE '%'||$2||'%') ORDER BY i.id DESC LIMIT 8`,[scope.branchId,search])).rows;
   invoices=rows.map(row=>({id:id(row),title:text(row.number),subtitle:customerDisplayName(row)+' · '+fmtMoney(safePostgresInteger(row.total),unit)+' · '+statusFa(text(row.status)),href:'/invoices/'+id(row)}));
  }
  if(can('suppliers.view')){
   const rows=(await db.query(`SELECT id,name,phone FROM ${q('suppliers')} WHERE name ILIKE '%'||$1||'%' OR company ILIKE '%'||$1||'%' OR phone ILIKE '%'||$1||'%' ORDER BY id DESC LIMIT 8`,[search])).rows;
   suppliers=rows.map(row=>({id:id(row),title:text(row.name),subtitle:text(row.phone),href:'/suppliers/'+id(row)}));
  }
  return {tickets,customers,devices,parts,invoices,suppliers};
 },{isolation:'repeatable read'});
}
