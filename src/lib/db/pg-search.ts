import {HttpError} from '../http-error';
import {customerDisplayName} from '../customer-identity';
import {fmtMoney,type CurrencyUnit} from '../format';
import {hasPerm} from '../perms-shared';
import {statusFa} from '../status-fa';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRepairReadAccess} from './pg-repair-read';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {searchDocument,searchFields} from './pg-reliability-migration';

type Result={id:number;title:string;subtitle:string;href:string};
export async function searchPostgresApplication(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,input:string){
 const search=input.trim();if(search.length>200||search.includes('\0'))throw new HttpError(400,'عبارت جست‌وجو معتبر نیست.');
 const literal=search.replace(/[\\%_]/g,'\\$&');
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,undefined,branch),q=(name:string)=>postgresRelation(schema,name),can=(perm:string)=>hasPerm(scope.permissions,perm),id=(row:Record<string,unknown>)=>safePostgresInteger(row.id as string),text=(value:unknown)=>value==null?'':String(value);
  if(!search)return {};
  const trigrams=q('pg_search_trigrams');
  const candidate=(table:keyof typeof searchFields,alias:string,query:string)=>`(char_length(${query}::text)<3 OR ${trigrams}(${searchDocument(table,alias)}) @> ${trigrams}(${query}))`;
  let tickets:Result[]=[],customers:Result[]=[],devices:Result[]=[],parts:Result[]=[],invoices:Result[]=[],suppliers:Result[]=[];
  if(can('repairs.view')){
   const access=await postgresRepairReadAccess(db,schema,token,scope.branchId);
   const rows=(await db.query(`WITH hits AS (
     SELECT r.id FROM ${q('repair_tickets')} r WHERE ${candidate('repair_tickets','r','$5')} AND r.number ILIKE ('%'||$4||'%') COLLATE "default"
     UNION SELECT r.id FROM ${q('customers')} c JOIN ${q('repair_tickets')} r ON r.customer_id=c.id
      WHERE ${candidate('customers','c','$5')} AND (c.mobile ILIKE ('%'||$4||'%') COLLATE "default" OR c.first_name ILIKE ('%'||$4||'%') COLLATE "default" OR c.last_name ILIKE ('%'||$4||'%') COLLATE "default")
     UNION SELECT r.id FROM ${q('devices')} d JOIN ${q('repair_tickets')} r ON r.device_id=d.id
      WHERE ${candidate('devices','d','$5')} AND (d.serial ILIKE ('%'||$4||'%') COLLATE "default" OR d.imei ILIKE ('%'||$4||'%') COLLATE "default")
   ) SELECT t.id,t.number,c.first_name,c.last_name,c.salutation,d.brand,d.model,s.name status_name FROM hits JOIN ${q('repair_tickets')} t ON t.id=hits.id
   JOIN ${q('customers')} c ON c.id=t.customer_id JOIN ${q('devices')} d ON d.id=t.device_id JOIN ${q('repair_statuses')} s ON s.id=t.status_id
   WHERE ($1::bigint IS NULL OR t.branch_id=$1) AND (NOT $2::boolean OR t.technician_id=$3 OR t.technician2_id=$3) ORDER BY t.created_at DESC,t.id DESC LIMIT 8`,[scope.branchId,access.assigned,scope.session.user.id,literal,search])).rows;
   tickets=rows.map(row=>({id:id(row),title:text(row.number)+' — '+customerDisplayName(row),subtitle:[row.brand,row.model].filter(Boolean).join(' ')+' · '+text(row.status_name),href:'/repairs/'+id(row)}));
  }
  if(can('customers.view')){
   const rows=(await db.query(`SELECT c.id,c.first_name,c.last_name,c.salutation,c.company,c.mobile,c.email FROM ${q('customers')} c WHERE c.is_archived=0 AND ${candidate('customers','c','$3')} AND ($1::bigint IS NULL OR EXISTS(SELECT 1 FROM ${q('customer_branch_access')} a WHERE a.customer_id=c.id AND a.branch_id=$1)) AND (COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') ILIKE ('%'||$2||'%') COLLATE "default" OR c.company ILIKE ('%'||$2||'%') COLLATE "default" OR c.mobile ILIKE ('%'||$2||'%') COLLATE "default" OR c.email ILIKE ('%'||$2||'%') COLLATE "default" OR c.code ILIKE ('%'||$2||'%') COLLATE "default") ORDER BY c.id DESC LIMIT 8`,[scope.branchId,literal,search])).rows;
   customers=rows.map(row=>({id:id(row),title:row.company?text(row.company)+' ('+customerDisplayName(row)+')':customerDisplayName(row),subtitle:[row.mobile,row.email].filter(Boolean).join(' '),href:'/customers/'+id(row)}));
  }
  if(can('devices.view')){
   const rows=(await db.query(`WITH hits AS (
     SELECT d.id FROM ${q('devices')} d WHERE ${candidate('devices','d','$3')} AND (d.model ILIKE ('%'||$2||'%') COLLATE "default" OR d.brand ILIKE ('%'||$2||'%') COLLATE "default" OR d.serial ILIKE ('%'||$2||'%') COLLATE "default" OR d.imei ILIKE ('%'||$2||'%') COLLATE "default")
     UNION SELECT d.id FROM ${q('customers')} c JOIN ${q('devices')} d ON d.customer_id=c.id
      WHERE ${candidate('customers','c','$3')} AND COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') ILIKE ('%'||$2||'%') COLLATE "default"
   ) SELECT d.id,d.brand,d.model,d.type,d.serial,d.imei,c.first_name,c.last_name,c.salutation FROM hits JOIN ${q('devices')} d ON d.id=hits.id
   JOIN ${q('customers')} c ON c.id=d.customer_id WHERE d.is_archived=0 AND ($1::bigint IS NULL OR EXISTS(SELECT 1 FROM ${q('device_branch_access')} a WHERE a.device_id=d.id AND a.branch_id=$1)) ORDER BY d.id DESC LIMIT 8`,[scope.branchId,literal,search])).rows;
   devices=rows.map(row=>({id:id(row),title:[row.brand,row.model].filter(Boolean).join(' '),subtitle:[row.type,row.serial??row.imei,customerDisplayName(row)].filter(Boolean).join(' · '),href:'/devices/'+id(row)}));
  }
  if(can('inventory.view')){
   const rows=(await db.query(`SELECT id,sku,name,category FROM ${q('parts')} p WHERE p.is_active=1 AND ${candidate('parts','p','$2')} AND (name ILIKE ('%'||$1||'%') COLLATE "default" OR sku ILIKE ('%'||$1||'%') COLLATE "default" OR barcode ILIKE ('%'||$1||'%') COLLATE "default" OR compatibility ILIKE ('%'||$1||'%') COLLATE "default") ORDER BY id DESC LIMIT 8`,[literal,search])).rows;
   parts=rows.map(row=>({id:id(row),title:text(row.name),subtitle:[row.sku,row.category].filter(Boolean).join(' · '),href:'/parts/'+id(row)}));
  }
  if(can('invoices.view')){
   const currency=(await db.query(`SELECT value FROM ${q('settings')} WHERE key='currency_unit'`)).rows[0]?.value;
   const unit:CurrencyUnit=currency==='rial'?'rial':'toman';
   const rows=(await db.query(`WITH hits AS (
     SELECT i.id FROM ${q('invoices')} i WHERE ${candidate('invoices','i','$3')} AND i.number ILIKE ('%'||$2||'%') COLLATE "default"
     UNION SELECT i.id FROM ${q('customers')} c JOIN ${q('invoices')} i ON i.customer_id=c.id
      WHERE ${candidate('customers','c','$3')} AND COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') ILIKE ('%'||$2||'%') COLLATE "default"
   ) SELECT i.id,i.number,i.total,i.status,c.first_name,c.last_name,c.salutation FROM hits JOIN ${q('effective_invoices')} i ON i.id=hits.id
   JOIN ${q('customers')} c ON c.id=i.customer_id WHERE ($1::bigint IS NULL OR i.branch_id=$1) ORDER BY i.id DESC LIMIT 8`,[scope.branchId,literal,search])).rows;
   invoices=rows.map(row=>({id:id(row),title:text(row.number),subtitle:customerDisplayName(row)+' · '+fmtMoney(safePostgresInteger(row.total),unit)+' · '+statusFa(text(row.status)),href:'/invoices/'+id(row)}));
  }
  if(can('suppliers.view')){
   const rows=(await db.query(`SELECT id,name,phone FROM ${q('suppliers')} s WHERE s.is_archived=0 AND ${candidate('suppliers','s','$2')} AND (name ILIKE ('%'||$1||'%') COLLATE "default" OR company ILIKE ('%'||$1||'%') COLLATE "default" OR phone ILIKE ('%'||$1||'%') COLLATE "default") ORDER BY id DESC LIMIT 8`,[literal,search])).rows;
   suppliers=rows.map(row=>({id:id(row),title:text(row.name),subtitle:text(row.phone),href:'/suppliers/'+id(row)}));
  }
  return {tickets,customers,devices,parts,invoices,suppliers};
 },{isolation:'repeatable read'});
}
