import {HttpError} from '../http-error';
import {quantityValue} from '../money';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgId} from './pg-customer-finance';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {PostgresPhysicalReturns} from './pg-physical-returns';
import {readPostgresPartyStatement} from './pg-party-statement';

const integers=new Set(['id','invoice_id','branch_id','customer_id','supplier_id','requested_by','authorized_by','zero_credit_approved_by','invoice_item_id','part_id','qty_micro','unit_price','unit_cost','gross_limit','location_id','movement_id','cost_amount','total','original_total','credit_total','subtotal','discount','tax','paid','ref_id','line_discount','cost','net_amount','tax_amount','amount','return_id','note_id','return_line_id','approved_by','journal_id','reversal_id','replaces_note_id','eligible_micro','refundable','native_reserved_before']);
function present(row:Record<string,unknown>){return Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value==null?null:integers.has(key)?safePostgresInteger(value as string|number|bigint):key==='qty'?quantityValue(value):['cost_posted','settled'].includes(key)?Number(value):value]));}
function page(value:string|null){const n=Number(value??1);if(!Number.isSafeInteger(n)||n<1||n>100000)throw new HttpError(400,'صفحهٔ معتبر لازم است.');return n;}
function search(value:string|null){const s=value?.trim()??'';if(s.length>100||s.includes('\0'))throw new HttpError(400,'جست‌وجو معتبر نیست.');return s;}
export class PostgresReturnReads{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(name:string)=>postgresRelation(this.schema,name);
 private async header(id:number,branch:number|null){const row=(await this.db.query(`SELECT r.*,i.number invoice_number,i.customer_id,i.supplier_id FROM ${this.q('business_returns')} r JOIN ${this.q('invoices')} i ON i.id=r.invoice_id WHERE r.id=$1 AND ($2::bigint IS NULL OR r.branch_id=$2) AND NOT EXISTS(SELECT 1 FROM ${this.q('service_credit_documents')} d WHERE d.return_id=r.id)`,[pgId(id),branch])).rows[0];if(!row)throw new HttpError(404,'مرجوعی کالای مرجع یافت نشد.');return row;}
 async read(token:string|undefined,branch:number|null,query:URLSearchParams){
  return this.db.transaction(async()=>{
   const actor=await requirePostgresIdentity(this.db,this.schema,token,'invoices.view',branch),q=this.q,db=this.db;
   if(query.get('view')==='selector'&&query.get('entity')==='bank'){
    const finance=await requirePostgresIdentity(db,this.schema,token,'finance.manage',actor.branchId);if(!['owner','admin'].includes(finance.session.user.role))throw new HttpError(403,'انتخاب گردش مرکزی بانک فقط برای مدیر ارشد مالی مجاز است.');
    const refund=(await db.query(`SELECT f.id,f.amount,f.method,r.kind FROM ${q('refunds')} f JOIN ${q('return_settlements')} s ON s.refund_id=f.id JOIN ${q('business_returns')} r ON r.id=s.return_id WHERE f.id=$1 AND ($2::bigint IS NULL OR r.branch_id=$2) AND f.method IN ('card','transfer') AND NOT EXISTS(SELECT 1 FROM ${q('service_credit_documents')} d WHERE d.return_id=r.id)`,[pgId(query.get('refund_id')),actor.branchId])).rows[0];if(!refund)throw new HttpError(404,'استرداد بانکی مرجع یافت نشد.');
    const p=page(query.get('page')),s=search(query.get('q')),from=`${q('bank_transactions')} t JOIN ${q('bank_accounts')} b ON b.id=t.account_id AND b.is_active=1 JOIN ${q('accounting_events')} e ON e.source_type='bank' AND e.source_id=t.id::text AND e.event_type='movement'`,where=`t.amount=$1 AND t.type=$2 AND t.check_id IS NULL AND t.to_account_id IS NULL AND NOT EXISTS(SELECT 1 FROM ${q('pg_accounting_event_claims')} c WHERE c.event_id=e.id) AND ($3='' OR concat_ws(' ',b.name,t.ref,t.date,t.id::text) ILIKE '%'||$3||'%')`,args=[refund.amount,refund.kind==='customer'?'withdraw':'deposit',s];
    const total=safePostgresInteger((await db.query(`SELECT count(*)::text n FROM ${from} WHERE ${where}`,args)).rows[0].n),options=(await db.query(`SELECT t.id,t.amount,concat_ws(' · ',b.name,t.id::text,t.ref,t.date,'شعبهٔ مبدأ '||e.branch_id::text) label FROM ${from} WHERE ${where} ORDER BY t.id DESC LIMIT 50 OFFSET $4`,[...args,(p-1)*50])).rows;
    return {options:options.map(present),page:p,total,totalPages:Math.max(1,Math.ceil(total/50))};
   }
   if(query.get('view')==='selector')return this.selector(actor.branchId,query);
   if(query.get('view')==='statement'){
    const type=query.get('type');if(type!=='customer'&&type!=='supplier')throw new HttpError(400,'نوع طرف حساب معتبر نیست.');const target=query.has('branch_id')?pgId(query.get('branch_id')):actor.branchId;await requirePostgresIdentity(db,this.schema,token,'finance.view',target);
    const statement=await readPostgresPartyStatement(db,this.schema,type,pgId(query.get('party_id')),target,query.get('from')??'',query.get('to')??'9999-12-31',page(query.get('page')));
    return {...statement,opening:String(statement.opening),closing:String(statement.closing),totals:{debit:String(statement.totals.debit),credit:String(statement.totals.credit)},rows:statement.rows.map(row=>({...row,debit:String(row.debit),credit:String(row.credit),balance:String(row.balance)}))};
   }
   if(query.has('invoice_id')){
    const invoice=(await db.query(`SELECT * FROM ${q('effective_invoices')} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2)`,[pgId(query.get('invoice_id')),actor.branchId])).rows[0];if(!invoice)throw new HttpError(404,'فاکتور یافت نشد.');
    const p=page(query.get('page')),s=search(query.get('q')),args=[invoice.id,s],where=`i.invoice_id=$1 AND i.kind='part' AND i.ref_id IS NOT NULL AND ($2='' OR i.name ILIKE '%'||$2||'%' OR i.sku ILIKE '%'||$2||'%')`,total=safePostgresInteger((await db.query(`SELECT count(*)::text count FROM ${q('invoice_items')} i WHERE ${where}`,args)).rows[0].count);
    const rows=(await db.query(`SELECT i.*,((i.qty::numeric*1000000)::bigint-COALESCE((SELECT sum(l.qty_micro) FROM ${q('business_return_lines')} l JOIN ${q('business_returns')} r ON r.id=l.return_id WHERE l.invoice_item_id=i.id AND r.state<>'rejected' AND l.rejection_release_reference IS NULL),0))::text eligible_micro FROM ${q('invoice_items')} i WHERE ${where} ORDER BY i.id LIMIT 100 OFFSET $3`,[...args,(p-1)*100])).rows;
    return {invoice:present(invoice),items:rows.map(present),page:p,totalPages:Math.max(1,Math.ceil(total/100)),total};
   }
   if(query.has('id')){
    const doc=await this.header(pgId(query.get('id')),actor.branchId),historyPage=page(query.get('history_page'));
    const lines=(await db.query(`SELECT l.*,i.name,i.sku,EXISTS(SELECT 1 FROM ${q('accounting_events')} e JOIN ${q('accounting_event_reviews')} v ON v.event_id=e.id JOIN ${q('accounting_journals')} j ON j.id=v.journal_id AND j.state='posted' WHERE (l.movement_id IS NOT NULL AND e.source_type='stock' AND e.source_id=l.movement_id::text) OR (l.movement_id IS NULL AND e.source_type='return_cost' AND e.source_id=l.id::text)) cost_posted FROM ${q('business_return_lines')} l JOIN ${q('invoice_items')} i ON i.id=l.invoice_item_id WHERE l.return_id=$1 ORDER BY l.id LIMIT 101`,[doc.id])).rows;if(lines.length>100)throw new HttpError(409,'مرجوعی بزرگ به بررسی مستقل نیاز دارد.');
    const note=(await db.query(`SELECT * FROM ${q('credit_notes')} WHERE return_id=$1 ORDER BY id DESC LIMIT 1`,[doc.id])).rows[0],count=safePostgresInteger((await db.query(`SELECT count(*)::text count FROM ${q('credit_notes')} WHERE return_id=$1`,[doc.id])).rows[0].count),history=(await db.query(`SELECT id,number,status,amount,replaces_note_id,journal_id,reversal_id,requested_by,approved_by,created_at FROM ${q('credit_notes')} WHERE return_id=$1 ORDER BY id DESC LIMIT 50 OFFSET $2`,[doc.id,(historyPage-1)*50])).rows;
    const payments=(await db.query(`SELECT id,number,method,direction,GREATEST(0,amount-refunded-allocated-credit_used)::text refundable,settled FROM ${q('installment_receipt_funds')} WHERE invoice_id=$1 AND branch_id=$2 ORDER BY id DESC LIMIT 100`,[doc.invoice_id,doc.branch_id])).rows,effective=(await db.query(`SELECT original_total,credit_total,total FROM ${q('effective_invoices')} WHERE id=$1`,[doc.invoice_id])).rows[0],noteLines=note?(await db.query(`SELECT return_line_id,net_amount FROM ${q('credit_note_lines')} WHERE note_id=$1 ORDER BY id`,[note.id])).rows:[],locations=(await db.query(`SELECT id,name FROM ${q('inventory_locations')} WHERE branch_id=$1 ORDER BY name,id LIMIT 201`,[doc.branch_id])).rows;
    if(locations.length>200)throw new HttpError(409,'انبارهای این شعبه نیازمند صفحه‌بندی پیکربندی‌اند.');
    return {document:present(doc),lines:lines.map(present),note:note?present(note):null,note_history_pages:Math.max(1,Math.ceil(count/50)),note_history:history.map(present),note_lines:noteLines.map(present),obligation:{original_total:safePostgresInteger(effective.original_total),credit_total:safePostgresInteger(effective.credit_total),effective_total:safePostgresInteger(effective.total)},payments:payments.map(present),refund_capacity:note?.status==='posted'?(await new PostgresPhysicalReturns(db,this.schema).capacity(safePostgresInteger(doc.id))).remaining:0,locations:locations.map(present),actor_id:actor.session.user.id};
   }
   const before=Number(query.get('before')??0);if(!Number.isSafeInteger(before)||before<0)throw new HttpError(400,'صفحه‌بندی معتبر نیست.');
   const rows=(await db.query(`SELECT r.*,i.number invoice_number,n.status credit_status,n.amount credit_amount FROM ${q('business_returns')} r JOIN ${q('invoices')} i ON i.id=r.invoice_id LEFT JOIN LATERAL(SELECT status,amount FROM ${q('credit_notes')} WHERE return_id=r.id ORDER BY id DESC LIMIT 1)n ON true WHERE NOT EXISTS(SELECT 1 FROM ${q('service_credit_documents')} d WHERE d.return_id=r.id) AND ($1::bigint=0 OR r.id<$1) AND ($2::bigint IS NULL OR r.branch_id=$2) ORDER BY r.id DESC LIMIT 51`,[before,actor.branchId])).rows;
   return {returns:rows.slice(0,50).map(row=>({...present(row),credit_amount:row.credit_amount==null?null:safePostgresInteger(row.credit_amount)})),next:rows.length>50?safePostgresInteger(rows[49].id):null};
  },{isolation:'repeatable read',readOnly:true});
 }
 private async selector(branch:number|null,query:URLSearchParams){
  const entity=query.get('entity'),s=search(query.get('q')),p=page(query.get('page')),q=this.q;let from:string,where:string,label:string,amount='NULL::bigint',args:unknown[]=[branch,s];
  if(entity==='payment'||entity==='location'){
   const doc=await this.header(pgId(query.get('return_id')),branch);args=[doc.branch_id,s,doc.invoice_id];
   if(entity==='payment'){from=q('installment_receipt_funds')+' p';label='p.number';amount='GREATEST(0,p.amount-p.refunded-p.allocated-p.credit_used)';where=`p.invoice_id=$3 AND p.branch_id=$1 AND p.direction=CASE (SELECT type FROM ${q('invoices')} WHERE id=$3) WHEN 'purchase' THEN 'out' ELSE 'in' END AND p.settled AND ($2='' OR p.number ILIKE '%'||$2||'%')`;}
   else{from=q('inventory_locations')+' p';label='p.name';where="p.branch_id=$1 AND ($2='' OR p.name ILIKE '%'||$2||'%') AND $3::bigint IS NOT NULL";}
  }else if(entity==='invoice'){from=`${q('effective_invoices')} p LEFT JOIN ${q('customers')} c ON c.id=p.customer_id LEFT JOIN ${q('suppliers')} s ON s.id=p.supplier_id`;label="p.number||' · '||COALESCE(NULLIF(concat_ws(' ',c.first_name,c.last_name),''),s.name,'')";amount='p.total';where="p.branch_id IS NOT NULL AND ($1::bigint IS NULL OR p.branch_id=$1) AND p.status NOT IN ('draft','cancelled') AND p.stock_posted=1 AND ($2='' OR p.number ILIKE '%'||$2||'%' OR concat_ws(' ',c.first_name,c.last_name,s.name) ILIKE '%'||$2||'%')";}
  else if(entity==='customer'){from=q('customers')+' p';label="concat_ws(' ',p.first_name,p.last_name)";where=`($1::bigint IS NULL OR EXISTS(SELECT 1 FROM ${q('customer_branch_access')} a WHERE a.customer_id=p.id AND a.branch_id=$1)) AND ($2='' OR concat_ws(' ',p.first_name,p.last_name) ILIKE '%'||$2||'%')`;}
  else if(entity==='supplier'){from=q('suppliers')+' p';label='p.name';where="($1::bigint IS NULL OR $1::bigint IS NOT NULL) AND ($2='' OR p.name ILIKE '%'||$2||'%')";}
  else throw new HttpError(400,'نوع انتخاب معتبر نیست.');
  const total=safePostgresInteger((await this.db.query(`SELECT count(*)::text count FROM ${from} WHERE ${where}`,args)).rows[0].count),rows=(await this.db.query(`SELECT p.id,${label} label,${amount} amount FROM ${from} WHERE ${where} ORDER BY p.id DESC LIMIT 50 OFFSET $${args.length+1}`,[...args,(p-1)*50])).rows;
  return {options:rows.map(present),page:p,total,totalPages:Math.max(1,Math.ceil(total/50))};
 }
}
