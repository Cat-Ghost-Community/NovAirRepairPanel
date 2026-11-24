import type {PostgresReadTables} from './pg-read-types';
import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {resolvePaging} from '../pagination';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgId} from './pg-customer-finance';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

const exact=new Set(['po_total','due_total','not_due','d30','d60','d60p']),integers=new Set(['id','credit_limit','po_count','part_count','open_list_count','open_pos','branch_id','supplier_id','total','items_total','discount','tax','shipping','created_by']);
function rows<T>(input:Record<string,unknown>[]){return input.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value==null?null:exact.has(key)?BigInt(String(value)):integers.has(key)?safePostgresInteger(value as string):value]))) as T[];}
export class PostgresSupplierPages{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(table:string)=>postgresRelation(this.schema,table);
 async list(token:string|undefined,branch:number|null,sp:Record<string,string|undefined>){
  return this.db.transaction(async()=>{
   const actor=await requirePostgresIdentity(this.db,this.schema,token,'suppliers.view',branch),search=sp.q?.trim()??'';if(search.length>200||search.includes('\0'))throw new HttpError(400,'جست‌وجو معتبر نیست.');
   const where=`s.is_archived=0 AND ($1='' OR s.name ILIKE '%'||$1||'%' OR s.company ILIKE '%'||$1||'%' OR s.phone ILIKE '%'||$1||'%' OR s.contact_person ILIKE '%'||$1||'%')`,total=safePostgresInteger((await this.db.query(`SELECT count(*) n FROM ${this.q('suppliers')} s WHERE ${where}`,[search])).rows[0].n),paging=resolvePaging(sp,total);
   const suppliers=rows<PostgresReadTables['suppliers']&{po_count:number;po_total:bigint;part_count:number;open_list_count:number}>((await this.db.query(`SELECT s.*,(SELECT count(*) FROM ${this.q('purchase_orders')} po WHERE po.supplier_id=s.id AND ($2::bigint IS NULL OR po.branch_id=$2)) po_count,(SELECT COALESCE(SUM(po.total),0)::text FROM ${this.q('purchase_orders')} po WHERE po.supplier_id=s.id AND po.status!='cancelled' AND ($2::bigint IS NULL OR po.branch_id=$2)) po_total,(SELECT count(*) FROM ${this.q('parts')} p WHERE p.preferred_supplier_id=s.id) part_count,(SELECT count(*) FROM ${this.q('supplier_purchase_items')} i WHERE i.supplier_id=s.id AND i.status IN ('pending','ordered') AND ($2::bigint IS NULL OR i.branch_id=$2)) open_list_count FROM ${this.q('suppliers')} s WHERE ${where} ORDER BY s.name,s.id LIMIT $3 OFFSET $4`,[search,actor.branchId,paging.perPage,paging.offset])).rows);
   const payables=rows<{id:number;supplier_name:string;open_pos:number;due_total:bigint;not_due:bigint;d30:bigint;d60:bigint;d60p:bigint}>((await this.db.query(`WITH due AS(SELECT supplier_id,COALESCE(due_date,date) due,GREATEST(0,total-paid) balance FROM ${this.q('effective_invoices')} WHERE type='purchase' AND status NOT IN ('draft','cancelled') AND ($1::bigint IS NULL OR branch_id=$1)) SELECT s.id,s.name supplier_name,count(*) open_pos,sum(d.balance)::text due_total,COALESCE(sum(d.balance) FILTER(WHERE d.due>=$2),0)::text not_due,COALESCE(sum(d.balance) FILTER(WHERE d.due<$2 AND d.due>=$3),0)::text d30,COALESCE(sum(d.balance) FILTER(WHERE d.due<$3 AND d.due>=$4),0)::text d60,COALESCE(sum(d.balance) FILTER(WHERE d.due<$4),0)::text d60p FROM due d JOIN ${this.q('suppliers')} s ON s.id=d.supplier_id WHERE d.balance>0 GROUP BY s.id,s.name ORDER BY sum(d.balance) DESC,s.id LIMIT 12`,[actor.branchId,...[0,30,60].map(days=>new Date(Date.now()-days*86400000).toISOString().slice(0,10))])).rows);
   return {suppliers,payables,payablesTotal:payables.reduce((sum,row)=>sum+BigInt(String(row.due_total)),BigInt(0)),...paging};
  },{isolation:'repeatable read',readOnly:true});
 }
 async detail(token:string|undefined,branch:number|null,id:number){
  pgId(id);return this.db.transaction(async()=>{
   const actor=await requirePostgresIdentity(this.db,this.schema,token,'suppliers.view',branch),s=rows<PostgresReadTables['suppliers']>((await this.db.query(`SELECT * FROM ${this.q('suppliers')} WHERE id=$1`,[id])).rows)[0];if(!s)throw new HttpError(404,'تأمین‌کننده یافت نشد.');
   const pos=rows<PostgresReadTables['purchase_orders']>((await this.db.query(`SELECT * FROM ${this.q('purchase_orders')} WHERE supplier_id=$1 AND ($2::bigint IS NULL OR branch_id=$2) ORDER BY created_at DESC,id DESC LIMIT 500`,[id,actor.branchId])).rows),parts=(await this.db.query(`SELECT id,name,sku FROM ${this.q('parts')} WHERE preferred_supplier_id=$1 AND is_active=1 ORDER BY name,id`,[id])).rows.map(row=>({id:safePostgresInteger(row.id),name:String(row.name),sku:row.sku==null?null:String(row.sku)}));
   const purchaseListCount=safePostgresInteger((await this.db.query(`SELECT count(*) n FROM ${this.q('supplier_purchase_items')} WHERE supplier_id=$1 AND status IN ('pending','ordered') AND ($2::bigint IS NULL OR branch_id=$2)`,[id,actor.branchId])).rows[0].n);
   return {s,pos,parts,purchaseListCount,canEdit:hasPerm(actor.permissions,'suppliers.manage'),canOrder:hasPerm(actor.permissions,'purchasing.manage'),purchaseTotal:pos.reduce((sum,row)=>sum+BigInt(String(row.total)),BigInt(0))};
  },{isolation:'repeatable read',readOnly:true});
 }
}
