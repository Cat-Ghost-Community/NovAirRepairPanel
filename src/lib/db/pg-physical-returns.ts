import {createHash} from 'node:crypto';
import {HttpError} from '../http-error';
import {operationHash} from '../operation-identity';
import {quantityMicro,quantityValue,cumulativeCostRial,carryingShareRial,multiplyRial,sumRial,addQuantity,weightedAverageRial} from '../money';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresDurableOperation} from './postgres-operations';
import {postgresRelation,type Scope} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {pgId,pgMoney,pgText,pgRecord,pgDay,nextPostgresNumber,lockPostgresCustomerFunds,refundPostgresReceiptInTransaction,refreshPostgresInvoiceState,postgresFinancialAudit} from './pg-customer-finance';
import {movePostgresStock,postgresCarryingPolicy,planPostgresCarryingMovement,postgresOriginalMovementCost} from './postgres-inventory';
import {capturePostgresFinancialDocument} from './postgres-financial-events';
import {requirePostgresCreditSchedule,applyPostgresCreditSchedule} from './pg-installments';
import {postgresCreateScopedJournal,postgresPostScopedJournal,postgresReverseReturnCreditJournal} from './postgres-journals';
import type {JournalLine} from '../journal-input';
import {actualRepairIssueCost} from './pg-repair-cost';

type Row=Record<string,unknown>;
type Result={id:number;[key:string]:unknown};
const number=(value:unknown)=>safePostgresInteger(value as string|number|bigint);
function words(value:unknown){const result=pgText(value,1000,true);if(result===null)throw new HttpError(400,'مرجع مستند لازم است.');return result;}
function state(row:Row,allowed:string[]){if(!allowed.includes(String(row.state)))throw new HttpError(409,'مرحلهٔ مرجوعی اجازهٔ این عملیات را نمی‌دهد؛ اطلاعات را تازه‌سازی کنید.');}
export const POSTGRES_RETURN_PERMISSIONS:Record<string,string>={request:'invoices.edit',authorize:'invoices.edit',receive:'inventory.manage',inspect:'inventory.manage',dispose:'inventory.manage',release_rejected:'inventory.manage',propose_credit:'finance.manage',approve_credit:'finance.manage',approve_zero_credit:'finance.manage',refund:'payments.refund',reverse_credit:'finance.manage',post_event:'finance.manage'};

export class PostgresPhysicalReturns{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(name:string)=>postgresRelation(this.schema,name);
 private async repairBasis(invoice:Row,part:number){
  const source=await actualRepairIssueCost(this.db,this.schema,number(invoice.ticket_id),number(invoice.branch_id),{originalIssuesOnly:true}),movements=source.snapshot.movements.filter(move=>move.part_id===part),qty=movements.reduce((sum,move)=>sum+BigInt(move.qty_micro),BigInt(0)),amount=sumRial(movements.map(move=>move.amount));
  if(qty<=BigInt(0))throw new HttpError(409,'خروج واقعی قطعهٔ تعمیر موجود نیست؛ بهای برآوردی استفاده نشد.');
  return {qty_micro:number(qty),amount,unit_cost:number((BigInt(amount)*BigInt(1000000)+qty/BigInt(2))/qty),source_hash:source.source_hash,movement_ids:movements.map(move=>move.id)};
 }
 private async header(id:number){const row=(await this.db.query(`SELECT r.* FROM ${this.q('business_returns')} r WHERE r.id=$1 AND NOT EXISTS(SELECT 1 FROM ${this.q('service_credit_documents')} d WHERE d.return_id=r.id) FOR UPDATE`,[pgId(id)])).rows[0];if(!row)throw new HttpError(404,'مرجوعی کالای مرجع یافت نشد.');return row;}
 private async lines(id:number){const rows=(await this.db.query(`SELECT * FROM ${this.q('business_return_lines')} WHERE return_id=$1 ORDER BY part_id,id LIMIT 101`,[id])).rows;if(rows.length>100)throw new HttpError(409,'مرجوعی بزرگ به بررسی مستقل نیاز دارد.');return rows;}
 private async eventReturn(id:number){return (await this.db.query(`SELECT r.* FROM ${this.q('accounting_events')} e JOIN ${this.q('business_returns')} r ON (e.source_type='credit_note' AND EXISTS(SELECT 1 FROM ${this.q('credit_notes')} n WHERE n.id::text=e.source_id AND n.return_id=r.id)) OR (e.source_type='return_cost' AND EXISTS(SELECT 1 FROM ${this.q('business_return_lines')} l WHERE l.id::text=e.source_id AND l.return_id=r.id AND l.movement_id IS NULL)) OR (e.source_type='stock' AND EXISTS(SELECT 1 FROM ${this.q('business_return_lines')} l JOIN ${this.q('inventory_movements')} m ON m.id=l.movement_id WHERE m.id::text=e.source_id AND m.ref_type='business_return' AND m.ref_id=l.id AND l.return_id=r.id)) OR (e.source_type='refund' AND EXISTS(SELECT 1 FROM ${this.q('return_settlements')} settled WHERE settled.refund_id::text=e.source_id AND settled.return_id=r.id)) WHERE e.id=$1 AND NOT EXISTS(SELECT 1 FROM ${this.q('service_credit_documents')} d WHERE d.return_id=r.id)`,[pgId(id)])).rows[0];}
 async command(token:string|undefined,branch:number|null,input:unknown,key:unknown):Promise<Result>{
  const body=pgRecord(input),action=String(body.action??'');if(!Object.hasOwn(POSTGRES_RETURN_PERMISSIONS,action))throw new HttpError(400,'عملیات مرجوعی معتبر نیست.');const permission=POSTGRES_RETURN_PERMISSIONS[action];
  const fields:Record<string,string[]>={request:['invoice_id','reason','delivery_reference','lines'],authorize:['id','accept'],receive:['id','reference'],inspect:['id','reference','lines'],dispose:['id','reference','confirmed'],release_rejected:['id','reference'],propose_credit:['id','reason','evidence_reference','tax_amount','lines'],approve_credit:['id'],approve_zero_credit:['id','reference'],refund:['id','payment_id','amount','method','reference','confirmed'],reverse_credit:['id','date','reason'],post_event:['id','date','reason','lines','bank_transaction_id','bank_reference']};
  if(Object.keys(body).some(key=>key!=='action'&&!fields[action].includes(key)))throw new HttpError(400,'فیلد ناشناخته در درخواست مرجوعی است.');
  const actor=await requirePostgresIdentity(this.db,this.schema,token,permission,branch),q=this.q,db=this.db;
  const reference=action==='request'?(await db.query(`SELECT id invoice_id,branch_id FROM ${q('invoices')} WHERE id=$1`,[pgId(body.invoice_id)])).rows[0]:action==='post_event'?await this.eventReturn(pgId(body.id)):['approve_credit','reverse_credit'].includes(action)?(await db.query(`SELECT r.* FROM ${q('business_returns')} r JOIN ${q('credit_notes')} n ON n.return_id=r.id WHERE n.id=$1 AND NOT EXISTS(SELECT 1 FROM ${q('service_credit_documents')} d WHERE d.return_id=r.id)`,[pgId(body.id)])).rows[0]:(await db.query(`SELECT r.* FROM ${q('business_returns')} r WHERE r.id=$1 AND NOT EXISTS(SELECT 1 FROM ${q('service_credit_documents')} d WHERE d.return_id=r.id)`,[pgId(body.id)])).rows[0];
  if(!reference||actor.branchId!=null&&number(reference.branch_id)!==actor.branchId)throw new HttpError(404,'سند مرجع در شعبهٔ مجاز یافت نشد.');
  const target=number(reference.branch_id),invoiceId=number(reference.invoice_id);
  return postgresDurableOperation(db,this.schema,token??'',{permission,branchId:target,operation:'business_return',scope:'business',key,payload:body,legacyJsonResponse:true,authorizeReplay:async current=>{if((action==='reverse_credit'||action==='post_event'&&body.bank_transaction_id!=null)&&!['owner','admin'].includes(current.session.user.role))throw new HttpError(403,'برگشت مستقل مدیر ارشد لازم است.');}},async scope=>{
   const party=(await db.query(`SELECT customer_id FROM ${q('invoices')} WHERE id=$1`,[invoiceId])).rows[0];if(party?.customer_id)await lockPostgresCustomerFunds(db,this.schema,number(party.customer_id));
   const invoice=(await db.query(`SELECT * FROM ${q('invoices')} WHERE id=$1 AND branch_id=$2 FOR UPDATE`,[invoiceId,target])).rows[0];if(!invoice)throw new HttpError(404,'فاکتور اصلی یافت نشد.');
   await db.query(`SELECT set_config('repaid.return_actor',$1,true),set_config('repaid.return_action',$2,true),set_config('repaid.return_key',$3,true),set_config('repaid.service_actor','',true),set_config('repaid.return_auto_policy','',true)`,[String(scope.session.user.id),action,String(key)]);
   let row:Row,result:Result;
   if(action==='request'){result=await this.request(scope,invoice,body);row=await this.header(result.id);}
   else{
    row=await this.header(number(reference.id));await db.query(`SELECT set_config('repaid.return_id',$1,true)`,[String(row.id)]);
    switch(action){
     case 'authorize':{state(row,['requested']);if(typeof body.accept!=='boolean')throw new HttpError(400,'نتیجهٔ بررسی معتبر نیست.');const next=body.accept?'authorized':'rejected';await db.query(`UPDATE ${q('business_returns')} SET state=$1,authorized_by=$2 WHERE id=$3`,[next,scope.session.user.id,row.id]);result={id:number(row.id),state:next};break;}
     case 'receive':{state(row,row.kind==='customer'?['authorized']:['dispatched']);await db.query(`UPDATE ${q('business_returns')} SET state='received',receipt_reference=$1 WHERE id=$2`,[words(body.reference),row.id]);result={id:number(row.id),state:'received'};break;}
     case 'inspect':result=await this.inspect(row,body);break;
     case 'dispose':result=await this.dispose(scope,row,invoice,body);break;
     case 'release_rejected':result=await this.release(row,body.reference);break;
     case 'propose_credit':result=await this.propose(scope,row,invoice,body);break;
     case 'approve_credit':result=await this.approve(scope,row,invoice,pgId(body.id));break;
     case 'approve_zero_credit':result=await this.zero(scope,row,invoice,body.reference);break;
     case 'refund':result=await this.refund(scope,row,body);break;
     case 'reverse_credit':{const note=(await db.query(`SELECT * FROM ${q('credit_notes')} WHERE id=$1 AND return_id=$2 FOR UPDATE`,[pgId(body.id),row.id])).rows[0];if(!note||note.status!=='posted')throw new HttpError(409,'اعتبارنامهٔ قطعی یافت نشد.');await requirePostgresCreditSchedule(db,this.schema,number(note.id),'credit_reversal');const reversed=await postgresReverseReturnCreditJournal(db,this.schema,scope,number(note.id),pgDay(body.date),words(body.reason));await db.query(`UPDATE ${q('credit_notes')} SET status='reversed',reversal_id=$1 WHERE id=$2`,[reversed.id,note.id]);await applyPostgresCreditSchedule(db,this.schema,number(note.id),'credit_reversal',scope);await refreshPostgresInvoiceState(db,this.schema,invoiceId);await db.query(`UPDATE ${q('business_returns')} SET state='credit_pending' WHERE id=$1`,[row.id]);result={...reversed,note_id:number(note.id)};break;}
     case 'post_event':result=await this.postEvent(scope,row,invoice,pgId(body.id),body);break;
     default:throw new HttpError(400,'عملیات معتبر نیست.');
    }
   }
   if(['dispose','receive','approve_credit','approve_zero_credit','post_event','refund'].includes(action)){
    const automatic=await this.automatic(scope,await this.header(number(row.id)),invoice);result={...result,...automatic};
    if(action==='approve_credit'){const current=(await db.query(`SELECT status FROM ${q('credit_notes')} WHERE id=$1`,[result.id])).rows[0];result.status=String(current.status);}
   }
   const command=number((await db.query(`INSERT INTO ${q('pg_return_commands')}(actor_id,actor_name,branch_id,return_id,action,operation_key,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[scope.session.user.id,scope.session.user.name,target,row.id,action,String(key),operationHash(body)])).rows[0].id);
   await db.query(`SELECT set_config('repaid.return_id',$1,true),set_config('repaid.return_command',$2,true)`,[String(row.id),String(command)]);
   await postgresFinancialAudit(db,this.schema,scope,action,'business_return',number(row.id),{...result,return_id:number(row.id),command_id:command});
   return {...result,return_id:number(row.id),command_id:command};
  });
 }
 private async request(scope:Scope,invoice:Row,body:Row):Promise<Result>{
  const db=this.db,q=this.q;if(['draft','cancelled'].includes(String(invoice.status))||Number(invoice.stock_posted)!==1)throw new HttpError(409,'مرجوعی کالا به فاکتور قطعی دارای سابقهٔ موجودی نیاز دارد.');
  if(invoice.type==='repair'&&!(await db.query(`SELECT t.id FROM ${q('repair_tickets')} t JOIN ${q('repair_statuses')} s ON s.id=t.status_id WHERE t.id=$1 AND s.name='Delivered' AND t.delivered_at IS NOT NULL`,[invoice.ticket_id])).rowCount)throw new HttpError(409,'مرجوعی قطعهٔ تعمیر نیازمند تحویل واقعی پذیرش است.');
  if(!Array.isArray(body.lines)||!body.lines.length||body.lines.length>100)throw new HttpError(400,'بین یک تا صد ردیف یکتا لازم است.');
  const entries=body.lines.map(value=>{const line=pgRecord(value);return {id:pgId(line.invoice_item_id),qty:line.qty};});if(new Set(entries.map(line=>line.id)).size!==entries.length)throw new HttpError(400,'ردیف تکراری مجاز نیست.');
  const prepared=[],repairReserved=new Map<number,number>();
  for(const entry of entries){const source=(await db.query(`SELECT i.*,p.quantity_precision,COALESCE((SELECT sum(l.qty_micro) FROM ${q('business_return_lines')} l JOIN ${q('business_returns')} r ON r.id=l.return_id WHERE l.invoice_item_id=i.id AND r.state<>'rejected' AND l.rejection_release_reference IS NULL),0)::text reserved_micro FROM ${q('invoice_items')} i JOIN ${q('parts')} p ON p.id=i.ref_id WHERE i.id=$1 AND i.invoice_id=$2 AND i.kind='part'`,[entry.id,invoice.id])).rows[0];
   if(!source)throw new HttpError(400,'ردیف کالا متعلق به فاکتور اصلی نیست.');if(source.cost==null&&invoice.type!=='repair')throw new HttpError(409,'بهای مستند ردیف اصلی نامشخص است؛ صفر فرض نمی‌شود.');
   const inputQty=entry.qty;if(typeof inputQty!=='string'&&typeof inputQty!=='number')throw new HttpError(400,'تعداد مرجوعی معتبر نیست.');
   let qty:number;try{qty=quantityMicro(inputQty,number(source.quantity_precision));}catch{throw new HttpError(400,'تعداد و دقت مرجوعی معتبر نیست.');}
   const reserved=number(source.reserved_micro);if(qty<=0||BigInt(qty)+BigInt(reserved)>BigInt(quantityMicro(source.qty)))throw new HttpError(409,'تعداد مرجوعی از ماندهٔ واقعی بیشتر است.');
   let cost=pgMoney(source.cost??0);if(invoice.type==='repair'){
    const basis=await this.repairBasis(invoice,number(source.ref_id)),held=(await db.query(`SELECT COALESCE(sum(l.qty_micro),0)::text qty FROM ${q('business_return_lines')} l JOIN ${q('business_returns')} r ON r.id=l.return_id JOIN ${q('invoices')} i ON i.id=r.invoice_id WHERE i.ticket_id=$1 AND l.part_id=$2 AND r.state<>'rejected' AND l.rejection_release_reference IS NULL`,[invoice.ticket_id,source.ref_id])).rows[0],batch=repairReserved.get(number(source.ref_id))??0;
    if(BigInt(held.qty)+BigInt(batch)+BigInt(qty)>BigInt(basis.qty_micro))throw new HttpError(409,'مجموع مرجوعی از خروج واقعی قطعهٔ همین پذیرش بیشتر است.');repairReserved.set(number(source.ref_id),batch+qty);cost=basis.unit_cost;
   }
   prepared.push({source,qty,cost,unitPrice:pgMoney(source.unit_price),limit:cumulativeCostRial(pgMoney(source.unit_price),reserved+qty)-cumulativeCostRial(pgMoney(source.unit_price),reserved)});
  }
  const numberText=await nextPostgresNumber(db,this.schema,'business_return','RET-'),row=(await db.query(`INSERT INTO ${q('business_returns')}(number,invoice_id,branch_id,kind,reason,delivery_reference,requested_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[numberText,invoice.id,invoice.branch_id,invoice.type==='purchase'?'supplier':'customer',words(body.reason),words(body.delivery_reference),scope.session.user.id])).rows[0],id=number(row.id);
  await db.query(`SELECT set_config('repaid.return_id',$1,true)`,[String(id)]);
  for(const entry of prepared)await db.query(`INSERT INTO ${q('business_return_lines')}(return_id,invoice_item_id,part_id,qty_micro,unit_price,unit_cost,gross_limit) VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,entry.source.id,entry.source.ref_id,entry.qty,entry.unitPrice,entry.cost,entry.limit]);
  return {id,number:numberText,state:'requested'};
 }
 private async inspect(row:Row,body:Row):Promise<Result>{
  state(row,row.kind==='customer'?['received','inspected']:['authorized','inspected']);const items=await this.lines(number(row.id)),reference=words(body.reference);
  if(!Array.isArray(body.lines)||body.lines.length!==items.length)throw new HttpError(400,'نتیجهٔ بازرسی همهٔ ردیف‌ها لازم است.');const decisions=body.lines.map(value=>pgRecord(value));if(new Set(decisions.map(value=>pgId(value.id))).size!==items.length)throw new HttpError(400,'ردیف تکراری بازرسی مجاز نیست.');
  for(const decision of decisions){const item=items.find(item=>number(item.id)===pgId(decision.id));if(!item||item.movement_id!=null||item.cost_amount!=null)throw new HttpError(409,'ردیف تعیین‌تکلیف‌شده قابل بازنویسی نیست.');const disposition=String(decision.disposition??'');
   if(item.rejection_release_reference){if(disposition!=='rejected')throw new HttpError(409,'کالای تحویل‌مجددشده نیازمند درخواست تازه است.');continue;}
   const allowed=row.kind==='customer'?['restock','damaged','disposed','quarantined','rejected']:['supplier','quarantined','rejected'];if(!allowed.includes(disposition))throw new HttpError(400,'تعیین تکلیف کالا معتبر نیست.');let location:number|null=null;
   if(['restock','supplier'].includes(disposition)){location=pgId(decision.location_id);if(!(await this.db.query(`SELECT id FROM ${this.q('inventory_locations')} WHERE id=$1 AND branch_id=$2`,[location,row.branch_id])).rowCount)throw new HttpError(400,'انبار متعلق به شعبهٔ مرجوعی نیست.');}
   await this.db.query(`UPDATE ${this.q('business_return_lines')} SET disposition=$1,inspection_note=$2,location_id=$3 WHERE id=$4`,[disposition,words(decision.note),location,item.id]);
  }
  await this.db.query(`UPDATE ${this.q('business_returns')} SET state='inspected',inspection_reference=$1 WHERE id=$2`,[reference,row.id]);return {id:number(row.id),state:'inspected'};
 }
 private async release(row:Row,reference:unknown):Promise<Result>{
  state(row,['inspected']);const proof=words(reference),items=await this.lines(number(row.id)),rejected=items.filter(item=>item.disposition==='rejected'&&!item.rejection_release_reference);if(!rejected.length)throw new HttpError(409,'ردیف ردشدهٔ منتظر تحویل مجدد وجود ندارد.');
  for(const item of rejected)await this.db.query(`UPDATE ${this.q('business_return_lines')} SET rejection_release_reference=$1 WHERE id=$2`,[proof,item.id]);if(items.every(item=>item.disposition==='rejected'))await this.db.query(`UPDATE ${this.q('business_returns')} SET state='rejected' WHERE id=$1`,[row.id]);return {id:number(row.id),released:true};
 }
 private async dispose(scope:Scope,row:Row,invoice:Row,body:Row):Promise<Result>{
  state(row,['inspected']);const reference=words(body.reference);if(body.confirmed!==true)throw new HttpError(400,'انجام واقعی تعیین تکلیف کالا را تأیید کنید.');const items=await this.lines(number(row.id)),db=this.db,q=this.q;
  if(items.some(item=>!item.disposition||item.disposition==='quarantined'||item.disposition==='rejected'&&!item.rejection_release_reference))throw new HttpError(409,'قرنطینه یا تحویل مجدد ردیف ردشده را ابتدا تعیین تکلیف کنید.');
  for(const part of [...new Set(items.map(item=>number(item.part_id)))].sort((a,b)=>a-b))await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'inventory-part:'+part]);
  for(const item of items){if(item.disposition==='rejected')continue;if(item.movement_id!=null||item.cost_amount!=null)throw new HttpError(409,'تعیین تکلیف قبلی قابل تکرار نیست.');
   const repair=invoice.type==='repair'?await this.repairBasis(invoice,number(item.part_id)):null,qty=number(item.qty_micro)/1000000,original=(await db.query(`SELECT qty,cost FROM ${q('invoice_items')} WHERE id=$1`,[item.invoice_item_id])).rows[0],previous=(await db.query(`SELECT l.qty_micro,l.cost_amount,l.unit_cost FROM ${q('business_return_lines')} l JOIN ${q('business_returns')} r ON r.id=l.return_id JOIN ${q('invoices')} original_invoice ON original_invoice.id=r.invoice_id WHERE ((NOT $3::boolean AND l.invoice_item_id=$1) OR ($3::boolean AND original_invoice.ticket_id=$4 AND l.part_id=$5)) AND l.id<>$2 AND l.disposition<>'rejected' AND (l.cost_amount IS NOT NULL OR r.state IN ('disposed','dispatched','credit_pending','completed'))`,[item.invoice_item_id,item.id,repair!==null,invoice.ticket_id,item.part_id])).rows;
   const priorQty=previous.reduce((sum,line)=>sum+number(line.qty_micro),0),priorCost=sumRial(previous.map(line=>line.cost_amount==null?multiplyRial(pgMoney(line.unit_cost),number(line.qty_micro)/1000000):pgMoney(line.cost_amount))),carrying=repair??(row.kind==='customer'?await postgresOriginalMovementCost(db,this.schema,number(invoice.id),number(item.invoice_item_id)):null);
   if(repair&&priorCost!==carryingShareRial(repair.amount,priorQty,repair.qty_micro))throw new HttpError(409,'بهای مرجوعی قبلی قطعهٔ تعمیر با خروج واقعی تطبیق ندارد؛ اصلاح مستقل لازم است.');
   let cost=row.kind==='customer'?(carrying?carryingShareRial(carrying.amount,priorQty+number(item.qty_micro),carrying.qty_micro):cumulativeCostRial(pgMoney(item.unit_cost),priorQty+number(item.qty_micro)))-priorCost:0;
   if(cost<0)throw new HttpError(409,'بهای برگشت‌های قبلی از سهم واقعی بیشتر است.');
   const valuation:Row={method:repair?'repair_issue_cumulative_v1':carrying?'original_carrying_cumulative_v3':'original_cost_cumulative_v2',...(repair?{source_hash:repair.source_hash,movement_ids:repair.movement_ids}:{}),original_qty_micro:carrying?.qty_micro??quantityMicro(original.qty),original_cost:carrying?.amount??multiplyRial(pgMoney(item.unit_cost),quantityValue(original.qty)),prior_qty_micro:priorQty,prior_cost:priorCost,cost_amount:cost};
   if(['restock','supplier'].includes(String(item.disposition))){
    const part=(await db.query(`SELECT avg_cost FROM ${q('parts')} WHERE id=$1 FOR UPDATE`,[item.part_id])).rows[0],unitCost=row.kind==='supplier'?pgMoney(part.avg_cost):pgMoney(item.unit_cost),policy=await postgresCarryingPolicy(db,this.schema,number(row.branch_id));
    if(row.kind==='supplier'){
     const stock=(await db.query(`SELECT qty,carrying_value,valuation_json FROM ${q('inventory_stock')} WHERE part_id=$1 AND location_id=$2 FOR UPDATE`,[item.part_id,item.location_id])).rows[0];if(!stock||quantityValue(stock.qty)<qty)throw new HttpError(409,'موجودی کافی برای ارسال واقعی به تأمین‌کننده نیست.');
     cost=multiplyRial(unitCost,quantityValue(stock.qty))-multiplyRial(unitCost,addQuantity(quantityValue(stock.qty),-qty));const exact=await planPostgresCarryingMovement(db,this.schema,{branch:number(row.branch_id),qty:-qty,unitCost,currentQty:quantityValue(stock.qty),currentValue:stock.carrying_value,state:stock.valuation_json});if(exact)cost=exact.amount;Object.assign(valuation,{method:'carrying_cost_depletion_v2',cost_amount:cost,before_qty:stock.qty,before_avg:unitCost});
    }else if(policy){if(!carrying)throw new HttpError(409,'بهای دفتری ردیف اصلی مستند نیست؛ پیوند فرضی برای مرجوعی ساخته نشد.');}
    else{
     const stocks=(await db.query(`SELECT s.qty,s.location_id,l.branch_id FROM ${q('inventory_stock')} s JOIN ${q('inventory_locations')} l ON l.id=s.location_id WHERE s.part_id=$1 ORDER BY s.location_id FOR UPDATE OF s`,[item.part_id])).rows,totalQty=stocks.reduce((sum,stock)=>addQuantity(sum,quantityValue(stock.qty)),0),oldAvg=pgMoney(part.avg_cost),newAvg=weightedAverageRial(oldAvg,totalQty,unitCost,qty),before=sumRial(stocks.map(stock=>multiplyRial(oldAvg,quantityValue(stock.qty)))),after=sumRial(stocks.map(stock=>multiplyRial(newAvg,addQuantity(quantityValue(stock.qty),number(stock.location_id)===number(item.location_id)?qty:0))))+(stocks.some(stock=>number(stock.location_id)===number(item.location_id))?0:multiplyRial(newAvg,qty));
     if(after-before!==cost||stocks.some(stock=>stock.branch_id!==row.branch_id&&quantityValue(stock.qty)>0&&oldAvg!==newAvg))throw new HttpError(409,'میانگین گرد‌شده یا ارزش شعبهٔ دیگر با بهای واقعی مرجوعی تطبیق ندارد؛ سیاست ارزش‌گذاری دقیق لازم است.');Object.assign(valuation,{before_value:before,after_value:after,before_avg:oldAvg,after_avg:newAvg});
    }
    await db.query(`UPDATE ${q('business_return_lines')} SET cost_amount=$1,valuation_json=$2 WHERE id=$3`,[cost,JSON.stringify(valuation),item.id]);
    const moved=await movePostgresStock(db,this.schema,{part_id:number(item.part_id),location_id:number(item.location_id),qty:row.kind==='supplier'?-qty:qty,type:row.kind==='supplier'?'supplier_return':'return',unit_cost:unitCost,extended_cost:cost,ref_type:'business_return',ref_id:number(item.id),branch_id:number(row.branch_id),user_id:scope.session.user.id,note:String(row.number)+': '+String(item.disposition)},scope);
    await db.query(`UPDATE ${q('business_return_lines')} SET movement_id=$1 WHERE id=$2`,[moved.id,item.id]);
   }else{await db.query(`UPDATE ${q('business_return_lines')} SET cost_amount=$1,valuation_json=$2 WHERE id=$3`,[cost,JSON.stringify(valuation),item.id]);if(cost>0)await capturePostgresFinancialDocument(db,this.schema,'return_cost',number(item.id),'disposition',scope.session.user.id,number(row.branch_id),cost);}
  }
  const next=row.kind==='supplier'?'dispatched':'disposed';await db.query(`UPDATE ${q('business_returns')} SET state=$1,disposition_reference=$2 WHERE id=$3`,[next,reference,row.id]);return {id:number(row.id),state:next};
 }
 private async creditCapacity(invoice:Row,returnId:number,entries:{id:number;amount:number}[],tax:number,exclude?:number){
  const q=this.q,items=(await this.lines(returnId)).filter(item=>item.disposition!=='rejected');
  if(entries.length!==items.length||new Set(entries.map(entry=>entry.id)).size!==items.length)throw new HttpError(400,'مبالغ همهٔ ردیف‌های مرجوعی را بدون تکرار مشخص کنید.');
  for(const entry of entries){const item=items.find(item=>number(item.id)===entry.id);if(!item||entry.amount>pgMoney(item.gross_limit))throw new HttpError(400,'اعتبار ردیف از مبلغ کالای مرجوعی بیشتر است.');
   const budget=(await this.db.query(`SELECT x.total,COALESCE((SELECT sum(c.net_amount) FROM ${q('credit_note_lines')} c JOIN ${q('credit_notes')} n ON n.id=c.note_id JOIN ${q('business_return_lines')} l ON l.id=c.return_line_id WHERE l.invoice_item_id=x.id AND n.status IN ('approved','posted') AND ($2::bigint IS NULL OR n.id<>$2)),0)::text previous FROM ${q('invoice_items')} x WHERE x.id=$1`,[item.invoice_item_id,exclude??null])).rows[0];if(BigInt(budget.previous)+BigInt(entry.amount)>BigInt(budget.total))throw new HttpError(409,'اعتبار تجمعی از خالص ردیف اصلی بیشتر است.');
  }
  const net=sumRial(entries.map(entry=>entry.amount)),total=sumRial([net,tax]),prior=(await this.db.query(`SELECT COALESCE(sum(amount),0)::text amount,COALESCE(sum(tax_amount),0)::text tax FROM ${q('credit_notes')} WHERE invoice_id=$1 AND status IN ('approved','posted') AND ($2::bigint IS NULL OR id<>$2)`,[invoice.id,exclude??null])).rows[0];
  if(total<=0||BigInt(total)+BigInt(prior.amount)>BigInt(String(invoice.total))||BigInt(tax)+BigInt(prior.tax)>BigInt(String(invoice.tax)))throw new HttpError(409,'اعتبار یا مالیات تجمعی از سند اصلی بیشتر است.');return {net,total};
 }
 private async propose(scope:Scope,row:Row,invoice:Row,body:Row):Promise<Result>{
  const q=this.q,db=this.db,draft=(await db.query(`SELECT * FROM ${q('credit_notes')} WHERE return_id=$1 ORDER BY id DESC LIMIT 1 FOR UPDATE`,[row.id])).rows[0];
  state(row,[...(row.kind==='customer'?['disposed']:['received']),...(draft?.status==='reversed'||draft?.replaces_note_id?['credit_pending']:[])]);
  if(draft&&!['draft','reversed'].includes(String(draft.status)))throw new HttpError(409,'اعتبارنامه پس از تأیید قابل بازنویسی نیست.');
  const reason=words(body.reason),reference=words(body.evidence_reference),tax=pgMoney(body.tax_amount??0);if(!Array.isArray(body.lines)||!body.lines.length||body.lines.length>100)throw new HttpError(400,'ردیف‌های واقعی مرجوعی لازم است.');
  const entries=body.lines.map(value=>{const entry=pgRecord(value);return {id:pgId(entry.return_line_id),amount:pgMoney(entry.net_amount)};}),totals=await this.creditCapacity(invoice,number(row.id),entries,tax,draft?.status==='draft'?number(draft.id):undefined);
  let id:number,numberText:string;
  if(draft?.status==='draft'){
   if(number(draft.requested_by)!==scope.session.user.id)throw new HttpError(403,'فقط پیشنهاددهنده می‌تواند پیش‌نویس را اصلاح کند.');id=number(draft.id);numberText=String(draft.number);
   await db.query(`UPDATE ${q('credit_notes')} SET amount=$1,net_amount=$2,tax_amount=$3,reason=$4,evidence_reference=$5 WHERE id=$6`,[totals.total,totals.net,tax,reason,reference,id]);await db.query(`DELETE FROM ${q('credit_note_lines')} WHERE note_id=$1`,[id]);
  }else{
   if(draft?.status==='reversed'&&draft.reason===reason&&draft.evidence_reference===reference)throw new HttpError(400,'مبنای بازصدور و مرجع بازبینی تازه لازم است.');
   numberText=await nextPostgresNumber(db,this.schema,'credit_note',row.kind==='customer'?'CN-':'SCN-');
   id=number((await db.query(`INSERT INTO ${q('credit_notes')}(number,return_id,invoice_id,branch_id,customer_id,supplier_id,amount,net_amount,tax_amount,reason,evidence_reference,requested_by,replaces_note_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,[numberText,row.id,invoice.id,row.branch_id,row.kind==='customer'?invoice.customer_id:null,row.kind==='supplier'?invoice.supplier_id:null,totals.total,totals.net,tax,reason,reference,scope.session.user.id,draft?.status==='reversed'?draft.id:null])).rows[0].id);
  }
  for(const entry of entries)await db.query(`INSERT INTO ${q('credit_note_lines')}(note_id,return_line_id,net_amount) VALUES($1,$2,$3)`,[id,entry.id,entry.amount]);return {id,number:numberText,status:'draft'};
 }
 private async approve(scope:Scope,row:Row,invoice:Row,noteId:number):Promise<Result>{
  const db=this.db,q=this.q,note=(await db.query(`SELECT * FROM ${q('credit_notes')} WHERE id=$1 AND return_id=$2 FOR UPDATE`,[noteId,row.id])).rows[0];if(!note||note.status!=='draft')throw new HttpError(409,'اعتبارنامه در مرحلهٔ تأیید نیست.');if(number(note.requested_by)===scope.session.user.id)throw new HttpError(403,'تأیید مستقل اعتبارنامه لازم است.');
  state(row,[...(row.kind==='customer'?['disposed']:['received']),'credit_pending']);
  const entries=(await db.query(`SELECT return_line_id,net_amount FROM ${q('credit_note_lines')} WHERE note_id=$1 ORDER BY id`,[noteId])).rows.map(entry=>({id:number(entry.return_line_id),amount:pgMoney(entry.net_amount)}));await this.creditCapacity(invoice,number(row.id),entries,pgMoney(note.tax_amount),noteId);await requirePostgresCreditSchedule(db,this.schema,noteId,'credit');
  if(row.kind==='supplier'){const cost=(await db.query(`SELECT COALESCE(sum(m.extended_cost),0)::text amount,bool_and(m.extended_cost IS NOT NULL) complete FROM ${q('business_return_lines')} l JOIN ${q('inventory_movements')} m ON m.id=l.movement_id WHERE l.return_id=$1 AND l.disposition='supplier'`,[row.id])).rows[0];if(cost.complete!==true||BigInt(cost.amount)!==BigInt(String(note.net_amount)))throw new HttpError(409,'اعتبار تأمین‌کننده باید دقیقاً با بهای دفتری واقعی خروج تطبیق داشته باشد.');}
  await db.query(`UPDATE ${q('credit_notes')} SET status='approved',approved_by=$1 WHERE id=$2`,[scope.session.user.id,noteId]);await db.query(`UPDATE ${q('business_returns')} SET state='credit_pending' WHERE id=$1`,[row.id]);
  const event=await capturePostgresFinancialDocument(db,this.schema,'credit_note',noteId,'recognition',scope.session.user.id,number(row.branch_id));return {id:noteId,event_id:event,status:'approved'};
 }
 private async zero(scope:Scope,row:Row,invoice:Row,reference:unknown):Promise<Result>{
  state(row,row.kind==='customer'?['disposed']:['received']);if(number(row.requested_by)===scope.session.user.id)throw new HttpError(403,'تأیید صفر نیز باید مستقل باشد.');const current=(await this.db.query(`SELECT total FROM ${this.q('effective_invoices')} WHERE id=$1`,[invoice.id])).rows[0];
  if(BigInt(current.total)!==BigInt(0)||(await this.db.query(`SELECT id FROM ${this.q('credit_notes')} WHERE return_id=$1 LIMIT 1`,[row.id])).rowCount||row.kind==='supplier'&&(await this.lines(number(row.id))).some(item=>pgMoney(item.unit_cost)>0))throw new HttpError(409,'صفر بودن اصلاح مالی مستند نیست؛ اعتبار یا بهای کالا حذف نشد.');
  await this.db.query(`UPDATE ${this.q('business_returns')} SET zero_credit_approved_by=$1,zero_credit_reference=$2,state='credit_pending' WHERE id=$3`,[scope.session.user.id,words(reference),row.id]);await this.refresh(number(row.id));return {id:number(row.id),zero_credit_approved:true};
 }
 async capacity(returnId:number){
  const q=this.q,note=(await this.db.query(`SELECT n.*,i.type FROM ${q('credit_notes')} n JOIN ${q('invoices')} i ON i.id=n.invoice_id WHERE n.return_id=$1 AND n.status='posted'`,[returnId])).rows[0];if(!note)throw new HttpError(409,'ابتدا اعتبارنامهٔ واقعی را در دفترکل ثبت کنید.');
  const settled=(await this.db.query(`SELECT COALESCE(sum(amount),0)::text amount FROM ${q('return_settlements')} WHERE return_id=$1`,[returnId])).rows[0],invoice=(await this.db.query(`SELECT total,paid FROM ${q('effective_invoices')} WHERE id=$1`,[note.invoice_id])).rows[0],free=(await this.db.query(`SELECT COALESCE(sum(GREATEST(0,amount-refunded-allocated-credit_used)),0)::text amount FROM ${q('installment_receipt_funds')} WHERE invoice_id=$1 AND branch_id=$2 AND direction=$3 AND settled`,[note.invoice_id,note.branch_id,note.type==='purchase'?'out':'in'])).rows[0];
  const amounts=[BigInt(String(note.amount))-BigInt(settled.amount),BigInt(invoice.paid)-BigInt(invoice.total),BigInt(free.amount)],remaining=amounts.reduce((a,b)=>a<b?a:b);return {note,remaining:remaining>BigInt(0)?safePostgresInteger(remaining):0};
 }
 private async refund(scope:Scope,row:Row,body:Row):Promise<Result>{
  const capacity=await this.capacity(number(row.id)),amount=pgMoney(body.amount,true);if(amount>capacity.remaining)throw new HttpError(409,'مبلغ از وجه واقعی و اعتبار قابل استرداد بیشتر است.');if(body.confirmed!==true)throw new HttpError(400,'انجام واقعی استرداد را تأیید کنید.');
  const payment=(await this.db.query(`SELECT p.id FROM ${this.q('payments')} p JOIN ${this.q('invoices')} i ON i.id=p.invoice_id WHERE p.id=$1 AND p.invoice_id=$2 AND p.branch_id=$3 AND p.direction=$4 AND ((p.direction='in' AND p.customer_id IS NOT DISTINCT FROM i.customer_id) OR (p.direction='out' AND p.supplier_id IS NOT DISTINCT FROM i.supplier_id))`,[pgId(body.payment_id),row.invoice_id,row.branch_id,row.kind==='supplier'?'out':'in'])).rows[0];if(!payment)throw new HttpError(404,'پرداخت اصلی متعلق به فاکتور مرجوعی نیست.');
  const reference=words(body.reference);return refundPostgresReceiptInTransaction(this.db,this.schema,scope,{payment_id:number(payment.id),amount,method:String(body.method??''),reason:String(row.number)+': '+reference,return_id:number(row.id),confirmed:true,document_reference:reference});
 }
 async refresh(returnId:number){
  const db=this.db,q=this.q,row=(await db.query(`SELECT * FROM ${q('business_returns')} WHERE id=$1`,[returnId])).rows[0];if(!row||['requested','authorized','received','inspected','rejected','dispatched'].includes(String(row.state)))return;
  if(!row.zero_credit_approved_by&&!(await db.query(`SELECT id FROM ${q('credit_notes')} WHERE return_id=$1 AND status='posted'`,[returnId])).rowCount)return;
  const pending=(await db.query(`SELECT l.id FROM ${q('business_return_lines')} l WHERE l.return_id=$1 AND l.disposition<>'rejected' AND COALESCE(l.cost_amount,l.unit_cost)>0 AND NOT EXISTS(SELECT 1 FROM ${q('accounting_events')} e JOIN ${q('accounting_event_reviews')} v ON v.event_id=e.id JOIN ${q('accounting_journals')} j ON j.id=v.journal_id AND j.state='posted' WHERE (l.movement_id IS NOT NULL AND e.source_type='stock' AND e.source_id=l.movement_id::text) OR (l.movement_id IS NULL AND e.source_type='return_cost' AND e.source_id=l.id::text)) LIMIT 1`,[returnId])).rows;
  await db.query(`UPDATE ${q('business_returns')} SET state=$1 WHERE id=$2 AND state IS DISTINCT FROM $1`,[pending.length?'credit_pending':'completed',returnId]);
 }
 private async postEvent(scope:Scope,row:Row,invoice:Row,eventId:number,body:Row,policy?:Row):Promise<Result>{
  const db=this.db,q=this.q,event=(await db.query(`SELECT * FROM ${q('accounting_events')} WHERE id=$1 AND branch_id=$2`,[eventId,row.branch_id])).rows[0];if(!event||createHash('sha256').update(String(event.payload_json)).digest('hex')!==event.payload_hash)throw new HttpError(409,'رویداد مالی یا مدرک منبع معتبر نیست.');
  const prior=(await db.query(`SELECT j.id,j.state FROM ${q('accounting_event_reviews')} v JOIN ${q('accounting_journals')} j ON j.id=v.journal_id WHERE v.event_id=$1`,[eventId])).rows[0];if(prior){if(prior.state!=='posted')throw new HttpError(409,'رویداد قبلی برگشت‌شده نیازمند بررسی مستقل است.');return {id:number(row.id),event_id:eventId,journal_id:number(prior.id),duplicate:true};}
  if(!Array.isArray(body.lines)||body.lines.length<2||body.lines.length>200)throw new HttpError(400,'سطرهای واقعی دفترکل لازم است.');
  const lines:JournalLine[]=body.lines.map(value=>{const line=pgRecord(value);return {account_code:String(line.account_code??''),debit:pgMoney(line.debit??0),credit:pgMoney(line.credit??0),memo:pgText(line.memo,500)??undefined,customer_id:line.customer_id==null?null:pgId(line.customer_id),supplier_id:line.supplier_id==null?null:pgId(line.supplier_id),employee_id:line.employee_id==null?null:pgId(line.employee_id),part_id:line.part_id==null?null:pgId(line.part_id),bank_account_id:line.bank_account_id==null?null:pgId(line.bank_account_id)};});
  const payload=pgRecord(JSON.parse(String(event.payload_json))),control=pgMoney(payload.control_amount,true);if(sumRial(lines.map(line=>line.debit??0))!==control||sumRial(lines.map(line=>line.credit??0))!==control)throw new HttpError(400,'جمع سطرها با کنترل دقیق منبع تطبیق ندارد.');
  const side=(code:string,side:'debit'|'credit')=>sumRial(lines.filter(line=>line.account_code===code).map(line=>line[side]??0));
  let note:Row|undefined,bankLink:{refund:number;transaction:number;event:number;reference:string}|undefined;
  if(event.source_type==='credit_note'){
   note=(await db.query(`SELECT * FROM ${q('credit_notes')} WHERE id::text=$1 AND return_id=$2 FOR UPDATE`,[event.source_id,row.id])).rows[0];if(!note||note.status!=='approved')throw new HttpError(409,'اعتبارنامهٔ مستقلاً تأییدشده لازم است.');await requirePostgresCreditSchedule(db,this.schema,number(note.id),'credit');
   const customer=row.kind==='customer',account=customer?'1100':'2000',taxCode=customer?'2020':'1200',netCodes=customer?['4000','4010']:['1310'],creditSide=customer?'credit':'debit',netSide=customer?'debit':'credit';
   if(side(account,creditSide)!==pgMoney(note.amount)||side(account,netSide)!==0||side(taxCode,netSide)!==pgMoney(note.tax_amount)||sumRial(netCodes.map(code=>side(code,netSide)))!==pgMoney(note.net_amount)||lines.some(line=>![account,taxCode,...netCodes].includes(line.account_code)))throw new HttpError(400,'تفکیک اعتبارنامه با حساب کنترل، مالیات و مبلغ خالص تطبیق ندارد.');
   for(const line of lines){if(line.account_code===account){const field=customer?'customer_id':'supplier_id',party=customer?note.customer_id:note.supplier_id;if(line[field]!=null&&line[field]!==number(party))throw new HttpError(400,'طرف حساب اعتبارنامه متفاوت است.');line[field]=number(party);}else if((line[creditSide]??0)!==0)throw new HttpError(400,'جهت ثبت مالیات یا درآمد اعتبارنامه معتبر نیست.');}
   if(!customer)for(const line of lines.filter(line=>line.account_code==='1310')){if(line.supplier_id!=null&&line.supplier_id!==number(note.supplier_id))throw new HttpError(400,'طرف مطالبهٔ تأمین‌کننده متفاوت است.');line.supplier_id=number(note.supplier_id);}
   if(customer){const transferred=(await db.query(`SELECT COALESCE(sum(remaining),0)::text amount FROM ${q('active_customer_credit')} WHERE invoice_id=$1`,[invoice.id])).rows[0],effective=(await db.query(`SELECT total FROM ${q('effective_invoices')} WHERE id=$1`,[invoice.id])).rows[0];if(BigInt(transferred.amount)>BigInt(effective.total)-BigInt(String(note.amount)))throw new HttpError(409,'پیش از کاهش تعهد، اعتبار منتقل‌شدهٔ مازاد را آزاد کنید.');}
   const recognized=(await db.query(`SELECT DISTINCT j.id FROM ${q('accounting_events')} e JOIN ${q('accounting_event_reviews')} v ON v.event_id=e.id JOIN ${q('accounting_journals')} j ON j.id=v.journal_id AND j.state='posted' AND j.branch_id=$2 WHERE (e.source_type='invoice' AND e.source_id=$1 AND e.event_type='confirm') OR ($3::bigint IS NOT NULL AND e.source_type='sale' AND e.source_id=$3::text)`,[String(invoice.id),invoice.branch_id,invoice.sale_id])).rows;
   if(!recognized.length)throw new HttpError(409,'شناسایی اصل فاکتور یا فروش در دفترکل را ابتدا تکمیل کنید.');
   if(!customer){const original=(await db.query(`SELECT COALESCE(sum(credit-debit),0)::text amount FROM ${q('accounting_lines')} WHERE journal_id=ANY($1::bigint[]) AND account_code='2000' AND supplier_id=$2`,[recognized.map(row=>row.id),note.supplier_id])).rows[0],previous=(await db.query(`SELECT COALESCE(sum(amount),0)::text amount FROM ${q('credit_notes')} WHERE invoice_id=$1 AND status='posted'`,[invoice.id])).rows[0];if(BigInt(previous.amount)+BigInt(String(note.amount))>BigInt(original.amount))throw new HttpError(409,'برگشت بدهی از بدهی واقعی شناسایی‌شدهٔ همین تأمین‌کننده بیشتر است.');}
   if(customer)for(const code of netCodes){const original=(await db.query(`SELECT COALESCE(sum(credit-debit),0)::text amount FROM ${q('accounting_lines')} WHERE journal_id=ANY($1::bigint[]) AND account_code=$2`,[recognized.map(row=>row.id),code])).rows[0],previous=(await db.query(`SELECT COALESCE(sum(l.debit-l.credit),0)::text amount FROM ${q('credit_notes')} n JOIN ${q('accounting_journals')} j ON j.id=n.journal_id AND j.state='posted' JOIN ${q('accounting_lines')} l ON l.journal_id=j.id AND l.account_code=$2 WHERE n.invoice_id=$1 AND n.status='posted'`,[invoice.id,code])).rows[0];if(BigInt(previous.amount)+BigInt(side(code,'debit'))>BigInt(original.amount))throw new HttpError(409,'برگشت درآمد از درآمد واقعی همان سرفصل بیشتر است.');}
  }else if(event.source_type==='refund'){
   const refund=(await db.query(`SELECT f.*,p.direction,p.customer_id original_customer,p.supplier_id original_supplier FROM ${q('refunds')} f JOIN ${q('payments')} p ON p.id=f.payment_id JOIN ${q('return_settlements')} s ON s.refund_id=f.id WHERE f.id::text=$1 AND s.return_id=$2 AND p.invoice_id=$3 AND f.branch_id=$4`,[event.source_id,row.id,invoice.id,row.branch_id])).rows[0];
   if(!refund||pgMoney(refund.amount)!==control||!['cash','card','transfer'].includes(String(refund.method))||refund.direction!==(row.kind==='customer'?'in':'out')||!(await db.query(`SELECT id FROM ${q('credit_notes')} WHERE return_id=$1 AND status='posted'`,[row.id])).rowCount)throw new HttpError(409,'رویداد استرداد به اعتبارنامه و وجه نقد واقعی مرجوعی نیاز دارد.');
   let bankAccount:number|null=null;
   if(refund.method!=='cash'){
    if(policy||!['owner','admin'].includes(scope.session.user.role))throw new HttpError(403,'پیوند گردش بانکی فقط با تأیید مدیر ارشد مالی مجاز است.');
    const reference=words(body.bank_reference);if(reference.length<5)throw new HttpError(400,'مرجع مستند بانکی حداقل پنج نویسه لازم دارد.');
    const movement=(await db.query(`SELECT t.*,e.id bank_event_id FROM ${q('bank_transactions')} t JOIN ${q('bank_accounts')} b ON b.id=t.account_id AND b.is_active=1 JOIN ${q('accounting_events')} e ON e.source_type='bank' AND e.source_id=t.id::text AND e.event_type='movement' WHERE t.id=$1 AND t.type=$2 AND t.amount=$3 AND t.check_id IS NULL AND t.to_account_id IS NULL AND NOT EXISTS(SELECT 1 FROM ${q('pg_accounting_event_claims')} c WHERE c.event_id=e.id) FOR UPDATE OF e`,[pgId(body.bank_transaction_id),row.kind==='customer'?'withdraw':'deposit',control])).rows[0];
    if(!movement||pgDay(body.date)<String(movement.date).slice(0,10)||pgDay(body.date)<String(refund.created_at).slice(0,10))throw new HttpError(409,'گردش واقعی بانک با مبلغ، جهت یا تاریخ استرداد تطبیق ندارد یا قبلاً شناسایی شده است.');
    bankAccount=number(movement.account_id);bankLink={refund:number(refund.id),transaction:number(movement.id),event:number(movement.bank_event_id),reference};
   }else if(body.bank_transaction_id!=null||body.bank_reference!=null)throw new HttpError(400,'استرداد نقدی گردش بانکی ندارد.');
   const money=bankAccount===null?'1000':'1020',debit=row.kind==='customer'?'1100':money,credit=row.kind==='customer'?money:'2000';
   for(const line of lines){if(line.account_code==='1020'){if(line.bank_account_id!=null&&line.bank_account_id!==bankAccount)throw new HttpError(400,'حساب بانک با گردش واقعی متفاوت است.');line.bank_account_id=bankAccount;}else if(line.bank_account_id!=null)throw new HttpError(400,'تفصیلی بانک فقط برای حساب بانک مجاز است.');}
   if(side(debit,'debit')!==control||side(debit,'credit')!==0||side(credit,'credit')!==control||side(credit,'debit')!==0||lines.some(line=>![debit,credit].includes(line.account_code)))throw new HttpError(400,'سرفصل‌های استرداد نقدی با اصل وجه و طرف حساب تطبیق ندارند.');
   for(const line of lines){if(line.account_code==='1100'){if(line.customer_id!=null&&line.customer_id!==number(refund.original_customer))throw new HttpError(400,'طرف وجه استرداد متفاوت است.');line.customer_id=number(refund.original_customer);}if(line.account_code==='2000'){if(line.supplier_id!=null&&line.supplier_id!==number(refund.original_supplier))throw new HttpError(400,'طرف وجه استرداد متفاوت است.');line.supplier_id=number(refund.original_supplier);}}
  }else{
   const item=(await db.query(`SELECT * FROM ${q('business_return_lines')} WHERE return_id=$1 AND ((movement_id IS NOT NULL AND movement_id::text=$2 AND $3='stock') OR (movement_id IS NULL AND id::text=$2 AND $3='return_cost')) FOR UPDATE`,[row.id,event.source_id,event.source_type])).rows[0];if(!item||pgMoney(item.cost_amount)!==control||!['restock','supplier','damaged','disposed'].includes(String(item.disposition)))throw new HttpError(409,'بهای واقعی یا تعیین تکلیف کالا با رویداد تطبیق ندارد.');
   const debit=row.kind==='supplier'?'1310':item.disposition==='restock'?'1110':'6020',creditCodes=row.kind==='supplier'?['1110']:['5000','5010'];
   if(side(debit,'debit')!==control||side(debit,'credit')!==0||sumRial(creditCodes.map(code=>side(code,'credit')))!==control||creditCodes.some(code=>side(code,'debit')!==0)||lines.some(line=>![debit,...creditCodes].includes(line.account_code)))throw new HttpError(400,'سرفصل‌های بهای واقعی مرجوعی تطبیق ندارند.');
   if(row.kind==='supplier')for(const line of lines.filter(line=>line.account_code==='1310')){if(line.supplier_id!=null&&line.supplier_id!==number(invoice.supplier_id))throw new HttpError(400,'طرف مطالبهٔ تأمین‌کننده متفاوت است.');line.supplier_id=number(invoice.supplier_id);}
   if(row.kind==='customer'){
    const source=(await db.query(`SELECT DISTINCT j.id FROM ${q('accounting_events')} e JOIN ${q('accounting_event_reviews')} v ON v.event_id=e.id JOIN ${q('accounting_journals')} j ON j.id=v.journal_id AND j.state='posted' AND j.branch_id=$2 WHERE (e.source_type='invoice' AND e.source_id=$1 AND e.event_type='repair_cost_recognition') OR (e.source_type='stock' AND EXISTS(SELECT 1 FROM ${q('inventory_movements')} m WHERE m.id::text=e.source_id AND ((m.ref_type='invoice' AND m.ref_id=$3 AND m.source_line_id=$4) OR (m.ref_type IN ('repair','ticket') AND m.ref_id=$5 AND m.part_id=$6) OR (m.ref_type='ticket_item' AND EXISTS(SELECT 1 FROM ${q('ticket_items')} x WHERE x.id=m.ref_id AND x.ticket_id=$5 AND x.ref_id=$6)))))`,[String(invoice.id),invoice.branch_id,invoice.id,item.invoice_item_id,invoice.ticket_id,item.part_id])).rows;
    if(!source.length)throw new HttpError(409,'سند بهای اصلی کالا باید ابتدا در دفترکل نهایی شود؛ هزینهٔ فرضی برگشت داده نشد.');
    for(const code of creditCodes){const original=(await db.query(`SELECT COALESCE(sum(debit-credit),0)::text amount FROM ${q('accounting_lines')} WHERE journal_id=ANY($1::bigint[]) AND account_code=$2`,[source.map(row=>row.id),code])).rows[0],prior=(await db.query(`SELECT COALESCE(sum(l.credit-l.debit),0)::text amount FROM ${q('business_return_lines')} x JOIN ${q('business_returns')} r ON r.id=x.return_id JOIN ${q('accounting_events')} e ON (x.movement_id IS NOT NULL AND e.source_type='stock' AND e.source_id=x.movement_id::text) OR (x.movement_id IS NULL AND e.source_type='return_cost' AND e.source_id=x.id::text) JOIN ${q('accounting_event_reviews')} v ON v.event_id=e.id JOIN ${q('accounting_journals')} j ON j.id=v.journal_id AND j.state='posted' JOIN ${q('accounting_lines')} l ON l.journal_id=j.id AND l.account_code=$3 WHERE r.invoice_id=$1 AND (x.invoice_item_id=$2 OR $4::boolean)`,[invoice.id,item.invoice_item_id,code,invoice.type==='repair'])).rows[0];if(BigInt(prior.amount)+BigInt(side(code,'credit'))>BigInt(original.amount))throw new HttpError(409,'بهای برگشتی از بهای واقعی شناسایی‌شده بیشتر است.');}
   }
  }
  const journal=await postgresCreateScopedJournal(db,this.schema,scope,{branch_id:number(row.branch_id),posting_date:pgDay(body.date),memo:words(body.reason),event_key:'physical-return-event:'+eventId,source_type:'financial_event',source_id:String(eventId),lines});
  if(bankLink)await db.query(`INSERT INTO ${q('pg_refund_bank_links')}(refund_id,return_id,bank_transaction_id,bank_event_id,refund_event_id,journal_id,actor_id,command_key,reference) VALUES($1,$2,$3,$4,$5,$6,$7,current_setting('repaid.return_key'),$8)`,[bankLink.refund,row.id,bankLink.transaction,bankLink.event,eventId,journal.id,scope.session.user.id,bankLink.reference]);
  if(policy)await db.query(`INSERT INTO ${q('accounting_event_reviews')}(event_id,journal_id,reason,approved_by) VALUES($1,$2,$3,$4)`,[eventId,journal.id,'اجرای خودکار سیاست مصوب '+String(policy.id),policy.approved_by]);
  await postgresPostScopedJournal(db,this.schema,scope,journal.id,journal.request_hash,eventId);
  if(policy)await db.query(`INSERT INTO ${q('accounting_automatic_postings')}(event_id,policy_id,journal_id,executed_by) VALUES($1,$2,$3,$4)`,[eventId,policy.id,journal.id,event.actor_id]);
  if(note){await db.query(`UPDATE ${q('credit_notes')} SET status='posted',journal_id=$1 WHERE id=$2`,[journal.id,note.id]);await applyPostgresCreditSchedule(db,this.schema,number(note.id),'credit',scope);await refreshPostgresInvoiceState(db,this.schema,number(invoice.id));}
  await this.refresh(number(row.id));return {id:number(row.id),event_id:eventId,journal_id:journal.id,state:'posted'};
 }
 private async automatic(trigger:Scope,row:Row,invoice:Row){
  const db=this.db,q=this.q,date=new Date().toISOString().slice(0,10),posted:number[]=[],review=new Set<number>();
  const recognized=(await db.query(`SELECT j.id FROM ${q('accounting_events')} e JOIN ${q('accounting_event_reviews')} v ON v.event_id=e.id JOIN ${q('accounting_journals')} j ON j.id=v.journal_id AND j.state='posted' AND j.branch_id=$2 WHERE (e.source_type='invoice' AND e.source_id=$1 AND e.event_type='confirm') OR ($3::bigint IS NOT NULL AND e.source_type='sale' AND e.source_id=$3::text) LIMIT 1`,[String(invoice.id),row.branch_id,invoice.sale_id])).rowCount;
  if(!recognized)return {automatic_posted:posted,automatic_review_required:[] as number[]};
  // There are two ordered dependencies: credit recognition, then the customer's
  // return cost. A second pass can discover only that newly enabled cost stage.
  for(let pass=0;pass<2;pass++){
   let changed=false;
   const events=(await db.query(`SELECT e.* FROM ${q('accounting_events')} e WHERE e.branch_id=$1 AND left(e.created_at,10)=$2 AND NOT EXISTS(SELECT 1 FROM ${q('accounting_event_reviews')} v WHERE v.event_id=e.id) AND ((e.source_type='credit_note' AND EXISTS(SELECT 1 FROM ${q('credit_notes')} n WHERE n.id::text=e.source_id AND n.return_id=$3 AND n.status='approved')) OR (e.source_type='refund' AND EXISTS(SELECT 1 FROM ${q('return_settlements')} s WHERE s.return_id=$3 AND s.refund_id::text=e.source_id)) OR (e.source_type IN ('stock','return_cost') AND EXISTS(SELECT 1 FROM ${q('business_return_lines')} l WHERE l.return_id=$3 AND ((e.source_type='stock' AND l.movement_id::text=e.source_id) OR (e.source_type='return_cost' AND l.id::text=e.source_id AND l.movement_id IS NULL))))) ORDER BY e.id`,[row.branch_id,date,row.id])).rows;
   for(const event of events){const id=number(event.id);if(review.has(id))continue;const payload=pgRecord(JSON.parse(String(event.payload_json))),control=pgMoney(payload.control_amount);if(control<=0)continue;
    let kind:string|undefined,debit:string|undefined,credit:string|undefined;
    if(event.source_type==='credit_note'){
     const note=(await db.query(`SELECT * FROM ${q('credit_notes')} WHERE id::text=$1 AND status='approved'`,[event.source_id])).rows[0],bounds=(await db.query(`SELECT COALESCE(sum(total),0)::text total,COALESCE(sum(line_discount),0)::text discount FROM ${q('invoice_items')} WHERE invoice_id=$1`,[invoice.id])).rows[0],returned=(await db.query(`SELECT COALESCE(sum(gross_limit),0)::text amount FROM ${q('business_return_lines')} WHERE return_id=$1 AND disposition<>'rejected'`,[row.id])).rows[0];
     if(!note||pgMoney(invoice.tax)!==0||pgMoney(invoice.discount)!==0||pgMoney(note.tax_amount)!==0||BigInt(bounds.discount)!==BigInt(0)||BigInt(bounds.total)!==BigInt(String(invoice.total))||BigInt(returned.amount)!==BigInt(String(note.net_amount)))continue;
     if(row.kind==='customer'){const revenue=(await db.query(`SELECT l.account_code,sum(l.credit-l.debit)::text amount FROM ${q('accounting_lines')} l JOIN ${q('accounting_journals')} j ON j.id=l.journal_id AND j.state='posted' AND j.branch_id=$2 WHERE l.account_code IN ('4000','4010') AND EXISTS(SELECT 1 FROM ${q('accounting_event_reviews')} v JOIN ${q('accounting_events')} e ON e.id=v.event_id WHERE v.journal_id=j.id AND ((e.source_type='invoice' AND e.source_id=$1 AND e.event_type='confirm') OR ($3::bigint IS NOT NULL AND e.source_type='sale' AND e.source_id=$3::text))) GROUP BY l.account_code HAVING sum(l.credit-l.debit)>0`,[String(invoice.id),invoice.branch_id,invoice.sale_id])).rows;if(revenue.length!==1||BigInt(revenue[0].amount)<BigInt(control))continue;kind='customer_return_credit_v1';debit=String(revenue[0].account_code);credit='1100';}
     else{kind='supplier_return_credit_v1';debit='2000';credit='1310';}
    }else if(event.source_type==='refund'){
     const refund=(await db.query(`SELECT f.method FROM ${q('refunds')} f JOIN ${q('return_settlements')} s ON s.refund_id=f.id WHERE f.id::text=$1 AND s.return_id=$2`,[event.source_id,row.id])).rows[0];if(refund?.method!=='cash')continue;
     kind=row.kind==='customer'?'return_cash_refund_v1':'supplier_return_cash_v1';debit=row.kind==='customer'?'1100':'1000';credit=row.kind==='customer'?'1000':'2000';
    }else{
     const line=(await db.query(`SELECT * FROM ${q('business_return_lines')} WHERE return_id=$1 AND (($3='stock' AND movement_id::text=$2) OR ($3='return_cost' AND id::text=$2 AND movement_id IS NULL))`,[row.id,event.source_id,event.source_type])).rows[0];if(!line)continue;
     if(row.kind==='supplier'){kind=number(line.qty_micro)%1000000?'supplier_return_stock_v2':'supplier_return_stock_v1';debit='1310';credit='1110';}
     else{
      if(!(await db.query(`SELECT 1 FROM ${q('credit_notes')} WHERE return_id=$1 AND status='posted' UNION ALL SELECT 1 FROM ${q('business_returns')} WHERE id=$1 AND zero_credit_approved_by IS NOT NULL LIMIT 1`,[row.id])).rowCount)continue;
      const valuation=pgRecord(JSON.parse(String(line.valuation_json))),part=(await db.query(`SELECT avg_cost FROM ${q('parts')} WHERE id=$1`,[line.part_id])).rows[0],precise=number(line.qty_micro)%1000000!==0||['original_carrying_cumulative_v3','repair_issue_cumulative_v1'].includes(String(valuation.method))||valuation.before_avg!==valuation.after_avg||pgMoney(part.avg_cost)!==pgMoney(line.unit_cost);
      kind=event.source_type==='return_cost'?(precise?'return_damage_cost_v2':'return_damage_cost_v1'):(precise?'return_restock_cost_v2':'return_restock_cost_v1');debit=event.source_type==='return_cost'?'6020':'1110';credit=invoice.type==='repair'?'5010':'5000';
     }
    }
    const policy=(await db.query(`SELECT * FROM ${q('accounting_recognition_policies')} WHERE branch_id=$1 AND kind=$2 AND status='approved' AND min_event_id<$3 AND effective_date<=$4 ORDER BY id DESC LIMIT 1 FOR SHARE`,[row.branch_id,kind,id,date])).rows[0];if(!policy)continue;
    const raw=(await db.query(`SELECT id,name,email,role,branch_id,avatar_color FROM ${q('users')} WHERE id=$1 AND is_active=1 AND (role IN ('owner','admin') OR branch_id=$2)`,[event.actor_id,row.branch_id])).rows[0];
    if(!raw){review.add(id);await postgresFinancialAudit(db,this.schema,trigger,'automatic_review_required','accounting_event',id,{reason:'Source actor is no longer available; independent manual review required',policy_id:number(policy.id)});continue;}
    const sourceScope:Scope={session:{user:{id:number(raw.id),name:String(raw.name),email:String(raw.email),role:String(raw.role),branch_id:raw.branch_id==null?null:number(raw.branch_id),avatar_color:String(raw.avatar_color??'#0ea5e9')}},branchId:number(row.branch_id)};
    try{
     await db.transaction(async()=>{await db.query(`SELECT set_config('repaid.return_auto_policy',$1,true)`,[String(policy.id)]);const result=await this.postEvent(sourceScope,row,invoice,id,{date,reason:'اجرای سیاست مصوب مرجوعی '+String(policy.id),lines:[{account_code:debit,debit:control},{account_code:credit,credit:control}]},policy);await postgresFinancialAudit(db,this.schema,sourceScope,'automatic_post','accounting_event',id,{policy_id:number(policy.id),journal_id:result.journal_id,triggered_by:trigger.session.user.id,policy_approved_by:number(policy.approved_by)});});posted.push(id);changed=true;
    }catch(error){if(!(error instanceof HttpError)||error.status!==409)throw error;review.add(id);await postgresFinancialAudit(db,this.schema,trigger,'automatic_review_required','accounting_event',id,{policy_id:number(policy.id),reason:error.message});}
   }
   if(!changed)break;
  }
  return {automatic_posted:posted,automatic_review_required:[...review]};
 }
}
