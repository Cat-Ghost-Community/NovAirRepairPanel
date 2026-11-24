import {customerDisplayName} from '../customer-identity';
import {hasPerm} from '../perms-shared';
import {resolvePaging} from '../pagination';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {PostgresWarranties,postgresWarrantyBranch,warrantyRow} from './pg-warranty';

export type WarrantyPageRow={id:number;ticket_id:number|null;customer_id:number|null;version:number;kind:string;status:string;deleted_at:string|null;deletion_reason:string|null;start_date:string|null;end_date:string;terms:string|null;covered:string|null;excluded:string|null;created_at:string;first_name:string|null;last_name:string|null;salutation:string|null;ticket_number:string|null;claim_count:number};
export type WarrantyClaimPageRow={id:number;version:number;status:string;deleted_at:string|null;deletion_reason:string|null;warranty_deleted_at:string|null;ticket_number:string|null;first_name:string|null;last_name:string|null;salutation:string|null;reason:string;resolution:string|null;cost:number;created_at:string};

export async function postgresWarrantyPage(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,query:Record<string,string|undefined>){
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,'warranty.view',branch),q=(name:string)=>postgresRelation(schema,name),archived=query.archived==='1',today=new Date().toISOString().slice(0,10);
  const paging=resolvePaging(query,0),data=await new PostgresWarranties(db,schema).list(token,scope.branchId,{status:query.status,archived,q:query.q,page:Number(query.page??1),perPage:paging.perPage});
  const visibility=`($1::bigint IS NULL OR ${postgresWarrantyBranch(schema)}=$1)`;
  const claimsFrom=`FROM ${q('warranty_claims')} wc JOIN ${q('warranties')} w ON w.id=wc.warranty_id LEFT JOIN ${q('repair_tickets')} t ON t.id=COALESCE(wc.ticket_id,w.ticket_id) LEFT JOIN ${q('customers')} c ON c.id=COALESCE(w.customer_id,t.customer_id)`;
  const claimsWhere=`${visibility} AND (CASE WHEN $2::boolean THEN wc.deleted_at IS NOT NULL OR w.deleted_at IS NOT NULL ELSE wc.deleted_at IS NULL AND w.deleted_at IS NULL END) AND ($3='' OR COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') ILIKE '%'||$3||'%' OR t.number ILIKE '%'||$3||'%' OR wc.reason ILIKE '%'||$3||'%')`,values=[scope.branchId,archived,query.q?.trim()??''];
  const claimTotal=safePostgresInteger((await db.query(`SELECT COUNT(*) n ${claimsFrom} WHERE ${claimsWhere}`,values)).rows[0].n),claimPaging=resolvePaging({page:query.claim_page,perPage:'50'},claimTotal);
  const claims=(await db.query(`SELECT wc.*,w.deleted_at warranty_deleted_at,t.number ticket_number,c.first_name,c.last_name,c.salutation ${claimsFrom} WHERE ${claimsWhere} ORDER BY wc.created_at DESC,wc.id DESC LIMIT $4 OFFSET $5`,[...values,claimPaging.perPage,claimPaging.offset])).rows.map(warrantyRow) as WarrantyClaimPageRow[];
  const activeWhere=`${visibility} AND w.deleted_at IS NULL AND w.status='active' AND w.end_date>=$2 AND (w.start_date IS NULL OR w.start_date<=$2)`;
  const active=safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM ${q('warranties')} w WHERE ${activeWhere}`,[scope.branchId,today])).rows[0].n);
  const openClaims=safePostgresInteger((await db.query(`SELECT COUNT(*) n FROM ${q('warranty_claims')} wc JOIN ${q('warranties')} w ON w.id=wc.warranty_id WHERE ${visibility} AND w.deleted_at IS NULL AND wc.deleted_at IS NULL AND wc.status IN ('open','investigating')`,[scope.branchId])).rows[0].n);
  const customers=(await db.query(`SELECT c.id,COALESCE(c.first_name,'') first_name,COALESCE(c.last_name,'') last_name FROM ${q('customers')} c WHERE ($1::bigint IS NULL OR EXISTS(SELECT 1 FROM ${q('customer_branch_access')} a WHERE a.customer_id=c.id AND a.branch_id=$1)) ORDER BY c.first_name,c.id LIMIT 500`,[scope.branchId])).rows.map(row=>({id:safePostgresInteger(row.id),first_name:String(row.first_name),last_name:String(row.last_name)}));
  const tickets=(await db.query(`SELECT id,number,customer_id FROM ${q('repair_tickets')} WHERE ($1::bigint IS NULL OR branch_id=$1) ORDER BY id DESC LIMIT 300`,[scope.branchId])).rows.map(row=>({id:safePostgresInteger(row.id),number:String(row.number),customer_id:safePostgresInteger(row.customer_id)}));
  const activeWarranties=(await db.query(`SELECT w.id,w.kind,w.end_date,t.number ticket_number,c.first_name,c.last_name,c.salutation FROM ${q('warranties')} w LEFT JOIN ${q('repair_tickets')} t ON t.id=w.ticket_id LEFT JOIN ${q('customers')} c ON c.id=w.customer_id WHERE ${activeWhere} ORDER BY w.end_date,w.id`,[scope.branchId,today])).rows.map(row=>({id:safePostgresInteger(row.id),kind:String(row.kind),end_date:String(row.end_date),ticket_number:row.ticket_number==null?null:String(row.ticket_number),customer:customerDisplayName(row)}));
  return {...data,warranties:data.warranties as WarrantyPageRow[],claims,claimTotal,claimPaging,active,openClaims,customers,tickets,activeWarranties,canManage:hasPerm(scope.permissions,'warranty.manage'),canCreate:hasPerm(scope.permissions,'warranty.create')};
 },{isolation:'repeatable read'});
}
