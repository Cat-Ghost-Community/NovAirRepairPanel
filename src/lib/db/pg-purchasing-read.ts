import {HttpError} from '../http-error';
import {resolvePaging} from '../pagination';
import {quantityValue} from '../money';
import {pgId} from './pg-customer-finance';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export type PurchaseOrderRow={id:number;number:string;supplier_id:number;supplier_name:string;branch_id:number;status:string;date:string;expected_date:string|null;created_at:string;total:number;items_total:number;tax:number;discount:number;shipping:number;requester_name:string|null;creator_display_name:string|null;creator_account:string|null;urgency:string|null;requirements:string|null;notes:string|null};
export type PurchaseOrderItem={id:number;part_id:number|null;name:string;part_name:string|null;sku:string|null;qty:number;received_qty:number;unit_cost:number;total:number};
const statuses=['draft','sent','partially_received','received','cancelled'];
function orderRow(row:Record<string,unknown>):PurchaseOrderRow{
 const result={...row};
 for(const name of ['id','supplier_id','branch_id','created_by','total','items_total','tax','discount','shipping'])if(result[name]!=null)result[name]=safePostgresInteger(String(result[name]));
 return result as PurchaseOrderRow;
}
const header=(q:(name:string)=>string)=>`FROM ${q('purchase_orders')} po JOIN ${q('suppliers')} s ON s.id=po.supplier_id LEFT JOIN ${q('users')} u ON u.id=po.created_by`;
const creator="COALESCE(po.creator_name,u.name) creator_display_name,COALESCE(po.creator_username,u.email) creator_account";

export async function listPostgresPurchaseOrders(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,query:Record<string,string|undefined>={}){
 if(query.status&&!statuses.includes(query.status))throw new HttpError(400,'وضعیت سفارش معتبر نیست.');
 const supplier=query.supplier?pgId(query.supplier):null;
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,'purchasing.view',branch),q=(name:string)=>postgresRelation(schema,name);
  const from=header(q),where='($1::bigint IS NULL OR po.branch_id=$1) AND ($2::text IS NULL OR po.status=$2) AND ($3::bigint IS NULL OR po.supplier_id=$3)',values=[scope.branchId,query.status||null,supplier];
  const total=safePostgresInteger((await db.query(`SELECT COUNT(*) n ${from} WHERE ${where}`,values)).rows[0].n),paging=resolvePaging(query,total);
  const rows=(await db.query(`SELECT po.*,s.name supplier_name,${creator},(SELECT COALESCE(SUM(qty),0) FROM ${q('purchase_order_items')} i WHERE i.po_id=po.id) total_qty,(SELECT COALESCE(SUM(received_qty),0) FROM ${q('purchase_order_items')} i WHERE i.po_id=po.id) received_qty ${from} WHERE ${where} ORDER BY po.created_at DESC,po.id DESC LIMIT $4 OFFSET $5`,[...values,paging.perPage,paging.offset])).rows;
  return {pos:rows.map(row=>({...orderRow(row),total_qty:quantityValue(String(row.total_qty)),received_qty:quantityValue(String(row.received_qty))})),...paging};
 },{isolation:'repeatable read',readOnly:true});
}

export async function detailPostgresPurchaseOrder(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number){
 pgId(id);
 return db.transaction(async()=>{
  const scope=await requirePostgresIdentity(db,schema,token,'purchasing.view',branch),q=(name:string)=>postgresRelation(schema,name);
  const row=(await db.query(`SELECT po.*,s.name supplier_name,${creator} ${header(q)} WHERE po.id=$1 AND ($2::bigint IS NULL OR po.branch_id=$2)`,[id,scope.branchId])).rows[0];if(!row)return null;
  const items=(await db.query(`SELECT i.*,p.name part_name,p.sku FROM ${q('purchase_order_items')} i LEFT JOIN ${q('parts')} p ON p.id=i.part_id WHERE i.po_id=$1 ORDER BY i.id`,[id])).rows.map(row=>{
   const result={...row};for(const name of ['id','part_id','unit_cost','total'])if(result[name]!=null)result[name]=safePostgresInteger(String(result[name]));
   for(const name of ['qty','received_qty'])result[name]=quantityValue(String(result[name]));return result as PurchaseOrderItem;
  });
  const receipts=(await db.query(`SELECT id,number,created_at FROM ${q('goods_receipts')} WHERE po_id=$1 ORDER BY created_at DESC,id DESC`,[id])).rows.map(row=>({id:safePostgresInteger(row.id),number:String(row.number),created_at:String(row.created_at)}));
  const invoices=(await db.query(`SELECT id,number,status FROM ${q('invoices')} WHERE purchase_order_id=$1 AND branch_id=$2 AND status!='cancelled' ORDER BY id LIMIT 2`,[id,row.branch_id])).rows;
  if(invoices.length>1)throw new HttpError(409,'بیش از یک تعهد فعال برای سفارش وجود دارد؛ بررسی مالی لازم است.');
  const linkedInvoice=invoices[0]?{id:safePostgresInteger(invoices[0].id),number:String(invoices[0].number),status:String(invoices[0].status)}:null;
  return {po:orderRow(row),items,receipts,linkedInvoice};
 },{isolation:'repeatable read',readOnly:true});
}
