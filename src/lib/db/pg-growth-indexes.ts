import {postgresRelation} from './postgres-auth';

/** Nonunique access paths for existing queries. Financial proofs, historical
 * receipts and their uniqueness rules stay unchanged. Applied administratively
 * before startup, never as request-time DDL. */
export function postgresGrowthIndexStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 return [
  `CREATE INDEX pg_purchase_branch_recent ON ${q('purchase_orders')}(branch_id,created_at DESC,id DESC)`,
  `CREATE INDEX pg_purchase_branch_status_recent ON ${q('purchase_orders')}(branch_id,status,created_at DESC,id DESC)`,
  `CREATE INDEX pg_purchase_item_parent ON ${q('purchase_order_items')}(po_id,id)`,
  `CREATE INDEX pg_purchase_receipt_parent ON ${q('goods_receipts')}(po_id,created_at DESC,id DESC)`,
  `CREATE INDEX pg_invoice_purchase_parent ON ${q('invoices')}(purchase_order_id,id) WHERE purchase_order_id IS NOT NULL`,
  `CREATE INDEX pg_operation_result_id ON ${q('operation_receipts')}(actor_id,branch_id,operation,((result_json::jsonb)->>'id'))`,
  `CREATE INDEX pg_operation_result_work ON ${q('operation_receipts')}(actor_id,branch_id,operation,((result_json::jsonb)->>'work_id'))`,
  `ANALYZE ${['purchase_orders','purchase_order_items','goods_receipts','invoices','operation_receipts'].map(q).join(',')}`,
 ];
}
