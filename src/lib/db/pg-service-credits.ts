import {createHash} from 'node:crypto';
import {HttpError} from '../http-error';
import {sumRial} from '../money';
import {operationHash} from '../operation-identity';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRelation,type Scope} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {postgresDurableOperation} from './postgres-operations';
import {pgRecord,pgId,pgMoney,pgDay,pgText,nextPostgresNumber,lockPostgresCustomerFunds,refreshPostgresInvoiceState,postgresFinancialAudit} from './pg-customer-finance';
import {requirePostgresCreditSchedule,applyPostgresCreditSchedule} from './pg-installments';
import {capturePostgresFinancialDocument} from './postgres-financial-events';
import {postgresCreateScopedJournal,postgresPostScopedJournal,postgresReverseServiceCreditJournal} from './postgres-journals';

type Row=Record<string,unknown>;
type ServiceCreditResult={id:number;number?:string;return_id?:number;status?:string;journal_id?:number;event_id?:number;state?:string;duplicate?:boolean;note_id?:number;command_id?:number};
const amount=(value:unknown)=>safePostgresInteger(value as string|number|bigint);
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
function words(value:unknown){const text=pgText(value,1000,true);if(text===null)throw new HttpError(400,'مرجع مستند لازم است.');return text;}
function page(value:unknown){const n=Number(value??1);if(!Number.isSafeInteger(n)||n<1||n>100000)throw new HttpError(400,'صفحه معتبر نیست.');return n;}
const noteNumbers=['id','return_id','invoice_id','branch_id','customer_id','supplier_id','amount','net_amount','tax_amount','requested_by','approved_by','journal_id','reversal_id','replaces_note_id'];
function present(row:Row,keys:string[]){return Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value!=null&&keys.includes(key)?amount(value):value]));}

export class PostgresServiceCredits{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(name:string)=>postgresRelation(this.schema,name);
 async read(token:string|undefined,branch:number|null,input:{invoice_id?:unknown;page?:unknown;history_page?:unknown;q?:unknown}){
  return this.db.transaction(async()=>{
   const actor=await requirePostgresIdentity(this.db,this.schema,token,'finance.view',branch);await requirePostgresIdentity(this.db,this.schema,token,'invoices.view',branch);
   const p=page(input.page),history=page(input.history_page),q=this.q;
   if(input.invoice_id==null){const search=String(input.q??'').trim();if(search.length>100||search.includes('\0'))throw new HttpError(400,'جست‌وجو معتبر نیست.');
    const rows=(await this.db.query(`SELECT i.id,i.number,c.first_name,c.last_name FROM ${q('invoices')} i JOIN ${q('customers')} c ON c.id=i.customer_id WHERE i.type!='purchase' AND i.status NOT IN ('draft','cancelled') AND ($1::bigint IS NULL OR i.branch_id=$1) AND NOT EXISTS(SELECT 1 FROM ${q('invoice_items')} l WHERE l.invoice_id=i.id AND l.kind NOT IN ('service','labor','fee')) AND ($2='' OR i.number ILIKE '%'||$2||'%' OR concat_ws(' ',c.first_name,c.last_name) ILIKE '%'||$2||'%') ORDER BY i.id DESC LIMIT 21 OFFSET $3`,[actor.branchId,search,(p-1)*20])).rows;
    return {invoices:rows.slice(0,20).map(row=>present(row,['id'])),hasMore:rows.length>20};
   }
   const invoice=(await this.db.query(`SELECT * FROM ${q('effective_invoices')} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2)`,[pgId(input.invoice_id),actor.branchId])).rows[0];if(!invoice)throw new HttpError(404,'فاکتور یافت نشد.');
   const items=(await this.db.query(`SELECT i.id,i.name,i.total,COALESCE((SELECT sum(l.net_amount) FROM ${q('service_credit_lines')} l JOIN ${q('credit_notes')} n ON n.id=l.note_id WHERE l.invoice_item_id=i.id AND n.status IN ('approved','posted')),0)::text credited FROM ${q('invoice_items')} i WHERE i.invoice_id=$1 AND i.kind IN ('service','labor','fee') ORDER BY i.id LIMIT 51 OFFSET $2`,[invoice.id,(p-1)*50])).rows;
   const notes=(await this.db.query(`SELECT n.* FROM ${q('credit_notes')} n JOIN ${q('service_credit_documents')} d ON d.return_id=n.return_id WHERE n.invoice_id=$1 ORDER BY n.id DESC LIMIT 21 OFFSET $2`,[invoice.id,(history-1)*20])).rows;
   return {invoice:present(invoice,['id','original_total','credit_total','total','paid']),items:items.slice(0,50).map(row=>present(row,['id','total','credited'])),hasMore:items.length>50,notes:notes.slice(0,20).map(row=>present(row,noteNumbers)),historyMore:notes.length>20,actor_id:actor.session.user.id};
  },{isolation:'repeatable read',readOnly:true});
 }
 private async original(invoice:Row){
  const q=this.q,db=this.db;
  if(invoice.type==='purchase'||invoice.customer_id==null||['draft','cancelled'].includes(String(invoice.status)))throw new HttpError(409,'اصلاح خدمت به فاکتور قطعی مشتری نیاز دارد.');
  const lines=(await db.query(`SELECT id,kind,name,qty,unit_price,line_discount,total FROM ${q('invoice_items')} WHERE invoice_id=$1 ORDER BY id LIMIT 201`,[invoice.id])).rows;
  if(!lines.length||lines.length>200||lines.some(line=>!['service','labor','fee'].includes(String(line.kind))))throw new HttpError(409,'این مسیر فقط برای یک تا دویست ردیف خدمت مستقل است.');
  const source=(await db.query(`SELECT j.id FROM ${q('accounting_events')} e JOIN ${q('accounting_event_reviews')} r ON r.event_id=e.id JOIN ${q('accounting_journals')} j ON j.id=r.journal_id WHERE e.source_type='invoice' AND e.source_id=$1 AND e.event_type='confirm' AND j.state='posted' AND j.branch_id=$2`,[String(invoice.id),invoice.branch_id])).rows;
  if(source.length!==1)throw new HttpError(409,'سند درآمد اولیه باید در دفترکل نهایی شده باشد؛ افتتاحیه یا درآمد حدسی جایگزین آن نیست.');
  const revenue=(await db.query(`SELECT account_code,sum(credit-debit)::text amount FROM ${q('accounting_lines')} WHERE journal_id=$1 AND account_code IN ('4000','4010') GROUP BY account_code HAVING sum(credit-debit)>0`,[source[0].id])).rows;
  if(revenue.length!==1)throw new HttpError(409,'تفکیک درآمد اولیه به بررسی مستقل نیاز دارد.');
  return {journal_id:amount(source[0].id),revenue_account:String(revenue[0].account_code),revenue:amount(revenue[0].amount),invoice:present(invoice,['id','total','tax','branch_id','customer_id']),lines:lines.map(row=>present(row,['id','unit_price','line_discount','total']))};
 }
 private async capacity(invoice:Row,proof:Awaited<ReturnType<PostgresServiceCredits['original']>>,net:number,tax:number,entries:{id:number;amount:number}[],exclude?:number){
  const q=this.q,prior=(await this.db.query(`SELECT COALESCE(sum(amount),0)::text amount,COALESCE(sum(tax_amount),0)::text tax,COALESCE(sum(net_amount),0)::text net FROM ${q('credit_notes')} WHERE invoice_id=$1 AND status IN ('approved','posted') AND ($2::bigint IS NULL OR id<>$2)`,[invoice.id,exclude??null])).rows[0];
  if(BigInt(net)+BigInt(prior.net)>BigInt(proof.revenue)||BigInt(net)+BigInt(tax)+BigInt(prior.amount)>BigInt(String(invoice.total))||BigInt(tax)+BigInt(prior.tax)>BigInt(String(invoice.tax)))throw new HttpError(409,'اعتبار تجمعی از درآمد، مبلغ یا مالیات واقعی سند اصلی بیشتر است.');
  for(const line of entries){const original=proof.lines.find(row=>row.id===line.id),priorLine=(await this.db.query(`SELECT COALESCE(sum(l.net_amount),0)::text amount FROM ${q('service_credit_lines')} l JOIN ${q('credit_notes')} n ON n.id=l.note_id WHERE l.invoice_item_id=$1 AND n.status IN ('approved','posted') AND ($2::bigint IS NULL OR n.id<>$2)`,[line.id,exclude??null])).rows[0];
   if(!original||line.amount<=0||BigInt(line.amount)+BigInt(priorLine.amount)>BigInt(String(original.total)))throw new HttpError(409,'اعتبار تجمعی از خالص ردیف اصلی بیشتر است.');
  }
 }
 async command(token:string|undefined,branch:number|null,input:unknown,key:unknown):Promise<ServiceCreditResult>{
  const body=pgRecord(input),action=String(body.action??'');if(!['propose','approve','reject','post','reverse'].includes(action))throw new HttpError(400,'عملیات معتبر نیست.');
  const allowed=action==='propose'?['action','invoice_id','reason','evidence_reference','tax_amount','lines','replaces_note_id']:action==='post'?['action','id','date']:action==='reverse'?['action','id','date','reason']:['action','id'];
  if(Object.keys(body).some(field=>!allowed.includes(field)))throw new HttpError(400,'فیلد ناشناخته در درخواست اصلاح خدمت است.');
  return this.db.transaction(async()=>{
   const db=this.db,q=this.q,actor=await requirePostgresIdentity(db,this.schema,token,'finance.manage',branch);
   const ref=action==='propose'?(await db.query(`SELECT id,branch_id,customer_id FROM ${q('invoices')} WHERE id=$1`,[pgId(body.invoice_id)])).rows[0]:(await db.query(`SELECT i.id,i.branch_id,i.customer_id FROM ${q('invoices')} i JOIN ${q('credit_notes')} n ON n.invoice_id=i.id JOIN ${q('service_credit_documents')} d ON d.return_id=n.return_id WHERE n.id=$1`,[pgId(body.id)])).rows[0];
   if(!ref||actor.branchId!=null&&amount(ref.branch_id)!==actor.branchId)throw new HttpError(404,'سند مرجع یافت نشد.');
   const target=amount(ref.branch_id);
   return postgresDurableOperation(db,this.schema,token??'',{permission:'finance.manage',branchId:target,operation:'service_credit',key,payload:body,legacyJsonResponse:true,authorizeReplay:async current=>{if(action==='reverse'&&!['owner','admin'].includes(current.session.user.role))throw new HttpError(403,'برگشت مستقل توسط مدیر ارشد لازم است.');if(action!=='propose'&&!(await db.query(`SELECT n.id FROM ${q('credit_notes')} n JOIN ${q('service_credit_documents')} d ON d.return_id=n.return_id WHERE n.id=$1 AND n.invoice_id=$2`,[pgId(body.id),ref.id])).rowCount)throw new HttpError(404,'سند اصلاح یافت نشد.');}},async scope=>{
    if(ref.customer_id!=null)await lockPostgresCustomerFunds(db,this.schema,amount(ref.customer_id));
    await db.query(`SELECT id FROM ${q('invoices')} WHERE id=$1 FOR UPDATE`,[ref.id]);
    await db.query(`SELECT set_config('repaid.service_actor',$1,true),set_config('repaid.service_key',$2,true),set_config('repaid.return_actor','',true)`,[String(scope.session.user.id),String(key)]);
    const invoice=(await db.query(`SELECT * FROM ${q('invoices')} WHERE id=$1`,[ref.id])).rows[0],proof=await this.original(invoice);
    let noteId:number,result:ServiceCreditResult;
    if(action==='propose'){
     const reason=words(body.reason),evidence=words(body.evidence_reference),tax=pgMoney(body.tax_amount??0);
     if(!Array.isArray(body.lines)||!body.lines.length||body.lines.length>200)throw new HttpError(400,'بین یک تا دویست ردیف یکتا لازم است.');
     const entries=body.lines.map(value=>{const line=pgRecord(value);if(Object.keys(line).some(key=>!['invoice_item_id','net_amount'].includes(key)))throw new HttpError(400,'ردیف خدمت معتبر نیست.');return {id:pgId(line.invoice_item_id),amount:pgMoney(line.net_amount,true)};});
     if(new Set(entries.map(line=>line.id)).size!==entries.length)throw new HttpError(400,'ردیف‌های تکراری مجاز نیست.');
     const net=sumRial(entries.map(line=>line.amount)),total=sumRial([net,tax]);await this.capacity(invoice,proof,net,tax,entries);
     let returnId:number,replaces:number|null=null;
     if(body.replaces_note_id!=null){const old=(await db.query(`SELECT n.*,d.original_journal_id FROM ${q('credit_notes')} n JOIN ${q('service_credit_documents')} d ON d.return_id=n.return_id WHERE n.id=$1 AND n.invoice_id=$2 FOR UPDATE OF n`,[pgId(body.replaces_note_id),invoice.id])).rows[0];
      if(!old||old.status!=='reversed'||!old.reversal_id||amount(old.original_journal_id)!==proof.journal_id||(await db.query(`SELECT id FROM ${q('credit_notes')} WHERE replaces_note_id=$1`,[old.id])).rowCount)throw new HttpError(409,'فقط نسخهٔ برگشت‌شده و بدون جایگزین قابل بازصدور است.');
      if(old.reason===reason&&old.evidence_reference===evidence)throw new HttpError(400,'مبنای بازصدور و مرجع بازبینی تازه لازم است.');returnId=amount(old.return_id);replaces=amount(old.id);
     }else{
      const number=await nextPostgresNumber(db,this.schema,'service_correction','SVC-');returnId=amount((await db.query(`INSERT INTO ${q('business_returns')}(number,invoice_id,branch_id,kind,reason,delivery_reference,requested_by) VALUES($1,$2,$3,'customer',$4,$5,$6) RETURNING id`,[number,invoice.id,target,reason,evidence,scope.session.user.id])).rows[0].id);
      const json=JSON.stringify(proof);await db.query(`INSERT INTO ${q('service_credit_documents')}(return_id,original_journal_id,revenue_account,source_json,source_hash) VALUES($1,$2,$3,$4,$5)`,[returnId,proof.journal_id,proof.revenue_account,json,hash(json)]);
     }
     const number=await nextPostgresNumber(db,this.schema,'credit_note','CN-');noteId=amount((await db.query(`INSERT INTO ${q('credit_notes')}(number,return_id,invoice_id,branch_id,customer_id,amount,net_amount,tax_amount,reason,evidence_reference,requested_by,replaces_note_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,[number,returnId,invoice.id,target,invoice.customer_id,total,net,tax,reason,evidence,scope.session.user.id,replaces])).rows[0].id);
     for(const line of entries)await db.query(`INSERT INTO ${q('service_credit_lines')}(note_id,invoice_item_id,net_amount) VALUES($1,$2,$3)`,[noteId,line.id,line.amount]);
     result={id:noteId,number,return_id:returnId,status:'draft'};
    }else{
     noteId=pgId(body.id);const note=(await db.query(`SELECT n.*,d.revenue_account FROM ${q('credit_notes')} n JOIN ${q('service_credit_documents')} d ON d.return_id=n.return_id WHERE n.id=$1 FOR UPDATE OF n`,[noteId])).rows[0];
     if(!note)throw new HttpError(404,'اصلاح خدمت یافت نشد.');
     if(action==='approve'||action==='reject'){
      if(note.status!=='draft')throw new HttpError(409,'سند در مرحلهٔ تصمیم نیست.');if(amount(note.requested_by)===scope.session.user.id)throw new HttpError(403,'تصمیم مستقل لازم است.');
      if(action==='approve'){
       const entries=(await db.query(`SELECT invoice_item_id,net_amount FROM ${q('service_credit_lines')} WHERE note_id=$1 ORDER BY invoice_item_id`,[noteId])).rows.map(row=>({id:amount(row.invoice_item_id),amount:amount(row.net_amount)}));
       await this.capacity(invoice,proof,amount(note.net_amount),amount(note.tax_amount),entries,noteId);await requirePostgresCreditSchedule(db,this.schema,noteId,'credit');
       await db.query(`UPDATE ${q('business_returns')} SET state='authorized',authorized_by=$1 WHERE id=$2 AND state='requested'`,[scope.session.user.id,note.return_id]);
       await db.query(`UPDATE ${q('credit_notes')} SET status='approved',approved_by=$1 WHERE id=$2`,[scope.session.user.id,noteId]);await db.query(`UPDATE ${q('business_returns')} SET state='credit_pending' WHERE id=$1`,[note.return_id]);
       await capturePostgresFinancialDocument(db,this.schema,'credit_note',noteId,'recognition',scope.session.user.id,target);
      }else await db.query(`UPDATE ${q('credit_notes')} SET status='void',approved_by=$1 WHERE id=$2`,[scope.session.user.id,noteId]);
      result={id:noteId,status:action==='approve'?'approved':'void'};
     }else if(action==='post')result=await this.post(scope,note,pgDay(body.date));
     else{
      if(note.status!=='posted')throw new HttpError(409,'اعتبارنامهٔ قطعی یافت نشد.');await requirePostgresCreditSchedule(db,this.schema,noteId,'credit_reversal');
      const reversed=await postgresReverseServiceCreditJournal(db,this.schema,scope,noteId,pgDay(body.date),words(body.reason));
      await db.query(`UPDATE ${q('credit_notes')} SET status='reversed',reversal_id=$1 WHERE id=$2`,[reversed.id,noteId]);await applyPostgresCreditSchedule(db,this.schema,noteId,'credit_reversal',scope);
      await db.query(`UPDATE ${q('business_returns')} SET state='credit_pending' WHERE id=$1`,[note.return_id]);await refreshPostgresInvoiceState(db,this.schema,amount(note.invoice_id));result={...reversed,note_id:noteId};
     }
    }
    const commandId=amount((await db.query(`INSERT INTO ${q('pg_service_credit_commands')}(actor_id,branch_id,note_id,action,operation_key,request_hash) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[scope.session.user.id,target,noteId,action,String(key),operationHash(body)])).rows[0].id);
    await db.query(`SELECT set_config('repaid.service_note',$1,true),set_config('repaid.service_command',$2,true)`,[String(noteId),String(commandId)]);
    await postgresFinancialAudit(db,this.schema,scope,action,'service_credit',noteId,{invoice_id:amount(invoice.id),branch_id:target,...result,command_id:commandId});
    return {...result,note_id:noteId,command_id:commandId};
   });
  });
 }
 private async post(scope:Scope,note:Row,date:string){
  const db=this.db,q=this.q,id=amount(note.id);if(note.status==='posted')return {id,journal_id:amount(note.journal_id),duplicate:true};if(note.status!=='approved')throw new HttpError(409,'تأیید مستقل سند لازم است.');
  await requirePostgresCreditSchedule(db,this.schema,id,'credit');
  const transferred=(await db.query(`SELECT COALESCE(sum(remaining),0)::text amount FROM ${q('active_customer_credit')} WHERE invoice_id=$1`,[note.invoice_id])).rows[0];
  const obligation=(await db.query(`SELECT total FROM ${q('effective_invoices')} WHERE id=$1`,[note.invoice_id])).rows[0];
  if(BigInt(transferred.amount)>BigInt(obligation.total)-BigInt(String(note.amount)))throw new HttpError(409,'پیش از کاهش تعهد، تخصیص اعتبار منتقل‌شدهٔ مازاد را آزاد کنید.');
  const event=(await db.query(`SELECT id FROM ${q('accounting_events')} WHERE source_type='credit_note' AND source_id=$1 AND event_type='recognition'`,[String(id)])).rows[0];if(!event)throw new HttpError(409,'رویداد منبع اعتبارنامه یافت نشد.');
  const journal=await postgresCreateScopedJournal(db,this.schema,scope,{branch_id:amount(note.branch_id),posting_date:date,memo:'اصلاح مستقل و مصوب خدمت '+String(note.number),event_key:'service_credit:'+id,source_type:'credit_note',source_id:String(id),lines:[{account_code:String(note.revenue_account),debit:amount(note.net_amount)},...(amount(note.tax_amount)>0?[{account_code:'2020',debit:amount(note.tax_amount)}]:[]),{account_code:'1100',credit:amount(note.amount),customer_id:amount(note.customer_id)}]});
  await postgresPostScopedJournal(db,this.schema,scope,journal.id,journal.request_hash,amount(event.id));
  await db.query(`UPDATE ${q('credit_notes')} SET status='posted',journal_id=$1 WHERE id=$2`,[journal.id,id]);await applyPostgresCreditSchedule(db,this.schema,id,'credit',scope);
  await refreshPostgresInvoiceState(db,this.schema,amount(note.invoice_id));await db.query(`UPDATE ${q('business_returns')} SET state='completed' WHERE id=$1`,[note.return_id]);
  return {id,journal_id:journal.id,event_id:amount(event.id),status:'posted'};
 }
}
