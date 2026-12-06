import {postgresTextFields} from './pg-read-fields';
import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {resolvePaging} from '../pagination';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRepairReadAccess} from './pg-repair-read';
import {postgresWarrantyBranch} from './pg-warranty';
import {postgresRelation} from './postgres-auth';
import {pgDay} from './pg-customer-finance';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export class PostgresOfficePages{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(name:string)=>postgresRelation(this.schema,name);
 async audit(token:string|undefined,branch:number|null,sp:Record<string,string|undefined>){
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'audit.view',branch);if(!['owner','admin'].includes(scope.session.user.role))throw new HttpError(403,'دسترسی به رخدادهای سراسری مجاز نیست.');
   const action=sp.action??'';if(action.length>100||action.includes('\0'))throw new HttpError(400,'عملیات معتبر نیست.');
   const values=[scope.branchId,action],where="($1::bigint IS NULL OR a.branch_id=$1) AND ($2='' OR a.action=$2)",total=safePostgresInteger((await this.db.query(`SELECT count(*) n FROM ${this.q('audit_logs')} a WHERE ${where}`,values)).rows[0].n),paging=resolvePaging(sp,total);
   const logs=(await this.db.query(`SELECT a.id,a.action,a.entity,a.entity_id,a.user_id,a.branch_id,a.created_at,u.name user_name,
    CASE WHEN a.entity='repair_note' AND n.id IS NULL THEN NULL ELSE a."before" END AS "before",
    CASE WHEN a.entity='repair_note' AND n.id IS NULL THEN NULL ELSE a."after" END AS "after"
    FROM ${this.q('audit_logs')} a LEFT JOIN ${this.q('users')} u ON u.id=a.user_id
    LEFT JOIN ${this.q('repair_notes')} n ON a.entity='repair_note' AND n.id=a.entity_id AND n.kind IN ('internal','public','customer')
    WHERE ${where} ORDER BY a.created_at DESC,a.id DESC LIMIT $3 OFFSET $4`,[...values,paging.perPage,paging.offset])).rows.map(row=>({...postgresTextFields(row,['created_at','user_name','before','after']),action:String(row.action),entity:String(row.entity),id:safePostgresInteger(row.id),entity_id:row.entity_id==null?null:safePostgresInteger(row.entity_id),user_id:row.user_id==null?null:safePostgresInteger(row.user_id),branch_id:row.branch_id==null?null:safePostgresInteger(row.branch_id)}));
   const actions=(await this.db.query(`SELECT DISTINCT action FROM ${this.q('audit_logs')} WHERE ($1::bigint IS NULL OR branch_id=$1) ORDER BY action`,[scope.branchId])).rows;
   return {logs,actions,...paging};
  },{isolation:'repeatable read',readOnly:true});
 }
 async labels(token:string|undefined,branch:number|null){
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'inventory.view',branch),access=hasPerm(scope.permissions,'repairs.view')?await postgresRepairReadAccess(this.db,this.schema,token,scope.branchId):null;
   const parts=(await this.db.query(`SELECT id,name,barcode,price FROM ${this.q('parts')} WHERE is_active=1 ORDER BY name,id LIMIT 200`)).rows.map(row=>({id:safePostgresInteger(row.id),name:String(row.name),barcode:row.barcode==null?null:String(row.barcode),price:safePostgresInteger(row.price)}));
   const recentTickets=access?(await this.db.query(`SELECT t.id,t.number,COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') customer,COALESCE(d.brand,'')||' '||COALESCE(d.model,'') device FROM ${this.q('repair_tickets')} t JOIN ${this.q('customers')} c ON c.id=t.customer_id JOIN ${this.q('devices')} d ON d.id=t.device_id WHERE ($1::bigint IS NULL OR t.branch_id=$1) AND (NOT $2::boolean OR t.technician_id=$3 OR t.technician2_id=$3) ORDER BY t.created_at DESC,t.id DESC LIMIT 30`,[scope.branchId,access.assigned,scope.session.user.id])).rows.map(row=>({id:safePostgresInteger(row.id),number:String(row.number),customer:String(row.customer).trim(),device:String(row.device).trim()})):[];
   return {parts,recentTickets};
  },{isolation:'repeatable read',readOnly:true});
 }
 async calendar(token:string|undefined,branch:number|null,start:string,end:string){
  pgDay(start);pgDay(end);if(start>end)throw new HttpError(400,'بازه تقویم معتبر نیست.');
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'finance.view',branch),values=[start,end,scope.branchId];
   const checks=(await this.db.query(`SELECT c.*,NULLIF(btrim(COALESCE(cu.first_name,'')||' '||COALESCE(cu.last_name,'')),'') cust_name,s.name sup_name FROM ${this.q('checks')} c LEFT JOIN ${this.q('customers')} cu ON cu.id=c.customer_id LEFT JOIN ${this.q('suppliers')} s ON s.id=c.supplier_id WHERE c.due_date>=$1 AND c.due_date<=$2 AND c.status IN ('in_hand','in_bank') AND ($3::bigint IS NULL OR c.branch_id=$3) ORDER BY c.due_date,c.id LIMIT 500`,values)).rows.map(row=>({...postgresTextFields(row,['due_date','cust_name','sup_name','payer_payee']),id:safePostgresInteger(row.id),kind:String(row.kind),status:String(row.status),amount:safePostgresInteger(row.amount)}));
   const inst=(await this.db.query(`SELECT i.*,NULLIF(btrim(COALESCE(cu.first_name,'')||' '||COALESCE(cu.last_name,'')),'') cust_name FROM ${this.q('effective_installments')} i LEFT JOIN ${this.q('customers')} cu ON cu.id=i.customer_id WHERE i.due_date>=$1 AND i.due_date<=$2 AND i.status!='paid' AND i.legacy_review=0 AND ($3::bigint IS NULL OR i.branch_id=$3) ORDER BY i.due_date,i.id LIMIT 500`,values)).rows.map(row=>({...postgresTextFields(row,['due_date','cust_name']),id:safePostgresInteger(row.id),invoice_id:row.invoice_id==null?null:safePostgresInteger(row.invoice_id),status:String(row.status),amount:safePostgresInteger(row.amount),paid_amount:safePostgresInteger(row.paid_amount??0),seq:safePostgresInteger(row.seq)}));
   const warr=(await this.db.query(`SELECT w.*,p.name part_name,NULLIF(btrim(COALESCE(cu.first_name,'')||' '||COALESCE(cu.last_name,'')),'') cust_name FROM ${this.q('warranties')} w LEFT JOIN ${this.q('parts')} p ON p.id=w.part_id LEFT JOIN ${this.q('customers')} cu ON cu.id=w.customer_id WHERE w.deleted_at IS NULL AND w.end_date>=$1 AND w.end_date<=$2 AND w.status='active' AND ($3::bigint IS NULL OR ${postgresWarrantyBranch(this.schema)}=$3) ORDER BY w.end_date,w.id LIMIT 500`,values)).rows;
   return {checks,inst,warr};
  },{isolation:'repeatable read',readOnly:true});
 }
}
