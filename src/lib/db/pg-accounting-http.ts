import {PostgresFinancialSetup,financialSetupActions} from './pg-financial-setup';
import type {NextRequest} from 'next/server';
import type {JournalInput} from '../journal-input';
import {HttpError} from '../http-error';
import {validateId} from '../validate-id';
import {readRequestJson} from '../request-json';
import {recognitionTemplates} from '../recognition-templates';
import {hasPerm} from '../perms-shared';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {safePostgresInteger} from './postgres';
import {postgresInitializeChart,postgresCreateAccount,postgresCreatePeriod,postgresSetPeriodState,postgresProposeRecognitionPolicy,postgresChangeRecognitionPolicy} from './postgres-accounting';
import {postgresCreateManualJournal,postgresPostManualJournal,postgresReverseManualJournal,postgresEditManualJournal,postgresVoidManualJournal} from './postgres-journals';
import {postgresTrialBalance,postgresGeneralLedger,postgresFinancialStatements} from './postgres-ledger-reports';
import {reviewPostgresFinancialEvent} from './postgres-financial-events';
import {reconcilePostgresSubledgers} from './pg-accounting-reports';
import {createHash} from 'node:crypto';
import {PostgresPhysicalReturns} from './pg-physical-returns';
import {postgresFinancialCases} from './pg-financial-cases';

const numeric=new Set(['id','branch_id','period_id','created_by','posted_by','posted_sequence','reversal_of','entity_id','actor_id','proposed_by','approved_by','journal_id','event_id','position','debit','credit','customer_id','supplier_id','employee_id','part_id','bank_account_id','amount','voided','enabled_after_event_id']);
function publicRows(rows:Record<string,unknown>[]){return rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value==null?null:numeric.has(key)&&typeof value!=='boolean'?safePostgresInteger(value as string|number|bigint):value])));}
function object(value:unknown){if(!value||typeof value!=='object'||Array.isArray(value))throw new HttpError(400,'ساختار سند معتبر نیست.');return value as Record<string,unknown>;}
const reply=(value:unknown)=>Response.json(value,{headers:{'Cache-Control':'no-store'}});
export async function postgresAccountingHttp(req:NextRequest){
 try{
  const write=req.method==='POST',context=await postgresFinancialRequest(req,write?'finance.manage':'finance.view'),{database:db,schema,token,branchId,scope}=context,q=req.nextUrl.searchParams,t=(name:string)=>postgresRelation(schema,name);
  if(write){
   const b=await readRequestJson(req),action=String(b.action??''),key=req.headers.get('idempotency-key');
   if(financialSetupActions.includes(action))return reply(await new PostgresFinancialSetup(db,schema).command(token,branchId,b,key));
   const supported=['initialize_chart','create_account','create_period','period_state','draft','post','reverse','edit_draft','void_draft','review_event','propose_policy','approve_policy','disable_policy'];
   if(!supported.includes(action))throw new HttpError(400,'عملیات حسابداری معتبر نیست.');
   if(action==='review_event'&&b.bank_transaction_id!=null&&!['owner','admin'].includes(scope.session.user.role))throw new HttpError(403,'پیوند گردش مرکزی بانک فقط برای مدیر ارشد مالی مجاز است.');
   const targetTable=['post','reverse','edit_draft','void_draft'].includes(action)?'accounting_journals':action==='review_event'?'accounting_events':['approve_policy','disable_policy'].includes(action)?'accounting_recognition_policies':null;
   let branch=branchId??scope.session.user.branch_id;
   if(targetTable){const row=(await db.query(`SELECT branch_id FROM ${t(targetTable)} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2)`,[validateId(b.id),branchId])).rows[0];if(!row)throw new HttpError(404,'رکورد مالی یافت نشد.');branch=safePostgresInteger(row.branch_id);}
   if(['draft','propose_policy'].includes(action)&&b.branch_id!=null){const requested=validateId(b.branch_id);if(branchId!=null&&requested!==branchId)throw new HttpError(403,'شعبهٔ سند مجاز نیست.');branch=requested;}
   if(branch==null)throw new HttpError(409,'شعبهٔ سند را انتخاب کنید.');
   return reply(await postgresDurableOperation(db,schema,token,{permission:'finance.manage',branchId:branch,operation:'accounting',scope:'business',key,payload:b,legacyJsonResponse:true},async()=>{
    switch(action){
     case 'initialize_chart':return postgresInitializeChart(db,schema,token);
     case 'create_account':return postgresCreateAccount(db,schema,token,object(b.account) as Parameters<typeof postgresCreateAccount>[3]);
     case 'create_period':return postgresCreatePeriod(db,schema,token,object(b.period) as Parameters<typeof postgresCreatePeriod>[3]);
     case 'period_state':return postgresSetPeriodState(db,schema,token,validateId(b.id),b.status as 'open'|'closed',String(b.reason??''));
     case 'draft':return postgresCreateManualJournal(db,schema,token,{branch_id:branch!,posting_date:b.posting_date,memo:b.memo,lines:b.lines,event_key:'manual:'+scope.session.user.id+':'+key,source_type:'manual',source_id:String(scope.session.user.id)} as JournalInput);
     case 'post':if(typeof b.expected_hash!=='string'||!/^[a-f0-9]{64}$/.test(b.expected_hash))throw new HttpError(400,'نسخهٔ مورد تأیید پیش‌نویس لازم است.');return postgresPostManualJournal(db,schema,token,validateId(b.id),{branch_id:branch,expectedHash:b.expected_hash});
     case 'edit_draft':return postgresEditManualJournal(db,schema,token,validateId(b.id),b as Parameters<typeof postgresEditManualJournal>[4]);
     case 'void_draft':return postgresVoidManualJournal(db,schema,token,validateId(b.id),String(b.reason??''));
     case 'reverse':return postgresReverseManualJournal(db,schema,token,validateId(b.id),String(b.posting_date??''),String(b.reason??''));
     case 'review_event':{
      const event=(await db.query(`SELECT e.source_type,e.source_id,e.payload_json,EXISTS(SELECT 1 FROM ${t('credit_notes')} n JOIN ${t('service_credit_documents')} d ON d.return_id=n.return_id WHERE e.source_type='credit_note' AND n.id::text=e.source_id) service_credit FROM ${t('accounting_events')} e WHERE e.id=$1`,[validateId(b.id)])).rows[0];
      const returnRefund=event?.source_type==='refund'&&(await db.query(`SELECT 1 FROM ${t('return_settlements')} s JOIN ${t('business_returns')} r ON r.id=s.return_id WHERE s.refund_id::text=$1 AND NOT EXISTS(SELECT 1 FROM ${t('service_credit_documents')} d WHERE d.return_id=r.id)`,[event.source_id])).rows.length>0;
      if(event&&event.service_credit!==true&&(['credit_note','return_cost'].includes(String(event.source_type))||returnRefund||event.source_type==='stock'&&JSON.parse(String(event.payload_json)).document?.ref_type==='business_return'))return new PostgresPhysicalReturns(db,schema).command(token,branch,{action:'post_event',id:validateId(b.id),date:b.posting_date,reason:b.reason,lines:b.lines,...(b.bank_transaction_id!=null?{bank_transaction_id:b.bank_transaction_id,bank_reference:b.bank_reference}:{})},'accounting_return_'+createHash('sha256').update(String(key)).digest('hex'));
      return reviewPostgresFinancialEvent(db,schema,token,validateId(b.id),b as Parameters<typeof reviewPostgresFinancialEvent>[4]);
     }
     case 'propose_policy':return postgresProposeRecognitionPolicy(db,schema,token,{...b,branch_id:branch} as Parameters<typeof postgresProposeRecognitionPolicy>[3]);
     case 'approve_policy':return postgresChangeRecognitionPolicy(db,schema,token,validateId(b.id),'approve');
     case 'disable_policy':return postgresChangeRecognitionPolicy(db,schema,token,validateId(b.id),'disable');
    }
    throw new HttpError(400,'عملیات حسابداری معتبر نیست.');
   }));
  }
  if(!['GET','HEAD'].includes(req.method))throw new HttpError(405,'روش درخواست مجاز نیست.');
  const to=q.get('to')??new Date().toISOString().slice(0,10),from=q.get('from')??to.slice(0,4)+'-01-01',view=q.get('view');
  return await db.transaction(async()=>{
   if(view==='cases')return reply(await postgresFinancialCases(db,schema,token,branchId));
   if(view==='reconciliation')return reply(await reconcilePostgresSubledgers(db,schema,token,branchId,Number(q.get('customer_after')??0),Number(q.get('supplier_after')??0),Number(q.get('employee_after')??0)));
   if(view==='setup'){
    if(!['owner','admin'].includes(scope.session.user.role))throw new HttpError(403,'تنظیم حسابداری فقط برای مدیر مجاز است.');
    const branch=q.has('branch_id')?validateId(q.get('branch_id')):branchId??scope.session.user.branch_id;if(branch==null)throw new HttpError(409,'شعبه را انتخاب کنید.');if(branchId!=null&&branch!==branchId)throw new HttpError(403,'شعبهٔ انتخاب‌شده مجاز نیست.');if(!(await db.query(`SELECT 1 FROM ${t('branches')} WHERE id=$1 AND is_active=1`,[branch])).rowCount)throw new HttpError(404,'شعبه یافت نشد.');
    return reply({branch_id:branch,actor_id:scope.session.user.id,templates:recognitionTemplates,control_codes:['1000','1020','1100','1110','2000','2010','2030'],policies:publicRows((await db.query(`SELECT * FROM ${t('accounting_recognition_policies')} WHERE branch_id=$1 ORDER BY id DESC LIMIT 100`,[branch])).rows),openings:publicRows((await db.query(`SELECT d.*,(SELECT j.state FROM ${t('pg_financial_rehearsals')} r JOIN ${t('pg_recovery_jobs')} j ON j.id=r.job_id WHERE r.subject_kind='opening' AND r.subject_id=d.id AND r.document_hash=d.document_hash ORDER BY j.id DESC LIMIT 1) rehearsal_state FROM ${t('accounting_opening_documents')} d WHERE d.branch_id=$1 ORDER BY d.id DESC LIMIT 50`,[branch])).rows),opening_state:'native_encrypted_restore_required',rehearsals:publicRows((await db.query(`SELECT r.subject_kind,r.subject_id,j.id job_id,j.state FROM ${t('pg_financial_rehearsals')} r JOIN ${t('pg_recovery_jobs')} j ON j.id=r.job_id JOIN ${t('accounting_opening_documents')} d ON r.subject_kind='opening' AND d.id=r.subject_id WHERE d.branch_id=$1 ORDER BY j.id DESC LIMIT 100`,[branch])).rows)});
   }
   if(view==='ledger')return reply(await postgresGeneralLedger(db,schema,token,{account_code:q.get('account')??'',from,to,branch_id:branchId,after:Number(q.get('after')??0),limit:100}));
   if(view==='journal'){
    const id=validateId(q.get('journal_id')),header=(await db.query(`SELECT * FROM ${t('accounting_journals')} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2)`,[id,branchId])).rows[0];if(!header)throw new HttpError(404,'سند یافت نشد.');
    const lines=(await db.query(`SELECT * FROM ${t('accounting_lines')} WHERE journal_id=$1 ORDER BY position LIMIT 500`,[id])).rows,cancellation=(await db.query(`SELECT * FROM ${t('accounting_journal_voids')} WHERE journal_id=$1`,[id])).rows[0],source=header.source_type==='financial_event'?(await db.query(`SELECT payload_json FROM ${t('accounting_events')} WHERE id=$1 AND branch_id=$2`,[header.source_id,header.branch_id])).rows[0]:null;
    return reply({header:{...publicRows([header])[0],voided:!!cancellation},cancellation:cancellation?publicRows([cancellation])[0]:null,lines:publicRows(lines),source:source?JSON.parse(String(source.payload_json)):null});
   }
   const before=Number(q.get('before')??0),after=Number(q.get('events_after')??0),source=q.get('event_source')??'',sourceId=q.has('event_source_id')?String(validateId(q.get('event_source_id'))):null;
   if(!Number.isSafeInteger(before)||before<0||!Number.isSafeInteger(after)||after<0||source.length>30||source.includes('\0'))throw new HttpError(400,'فیلتر یا صفحه‌بندی معتبر نیست.');
   const journals=(await db.query(`SELECT j.*,EXISTS(SELECT 1 FROM ${t('accounting_journal_voids')} v WHERE v.journal_id=j.id) voided,(SELECT SUM(debit) FROM ${t('accounting_lines')} WHERE journal_id=j.id) amount FROM ${t('accounting_journals')} j WHERE ($1::bigint=0 OR j.id<$1) AND ($2::bigint IS NULL OR j.branch_id=$2) ORDER BY j.id DESC LIMIT 51`,[before,branchId])).rows;
   const history=q.get('event_history')==='1';
   if(history&&(!source||!sourceId))throw new HttpError(400,'نمایش سابقه به نوع و شناسهٔ سند مبدأ نیاز دارد.');
   const control=`CASE WHEN jsonb_typeof(e.payload_json::jsonb->'control_amount')='number'
    THEN (e.payload_json::jsonb->>'control_amount')::numeric>0 ELSE false END`;
   const events=(await db.query(`SELECT e.*,COALESCE(r.journal_id,o.journal_id) journal_id,
    ol.opening_id IS NOT NULL included_in_opening,(r.event_id IS NULL AND ol.event_id IS NULL AND (${control})) reviewable,
    EXISTS(SELECT 1 FROM ${t('return_settlements')} s JOIN ${t('business_returns')} h ON h.id=s.return_id
     WHERE e.source_type='refund' AND s.refund_id::text=e.source_id
     AND NOT EXISTS(SELECT 1 FROM ${t('service_credit_documents')} d WHERE d.return_id=h.id)) physical_return_refund
    FROM ${t('accounting_events')} e
    LEFT JOIN ${t('effective_accounting_event_reviews')} r ON r.event_id=e.id
    LEFT JOIN ${t('accounting_opening_event_links')} ol ON ol.event_id=e.id
    LEFT JOIN ${t('accounting_opening_documents')} o ON o.id=ol.opening_id AND o.branch_id=e.branch_id
    WHERE e.id>$1 AND ($2::bigint IS NULL OR e.branch_id=$2) AND ($3::text='' OR e.source_type=$3)
    AND ($4::text IS NULL OR e.source_id=$4)
    AND ($5::boolean OR (r.event_id IS NULL AND ol.event_id IS NULL AND (${control})))
    ORDER BY e.id LIMIT 51`,[after,branchId,source,sourceId,history])).rows;
   return reply({native_financial_setup:true,trial:await postgresTrialBalance(db,schema,token,{branch_id:branchId,from,to}),statements:await postgresFinancialStatements(db,schema,token,{branch_id:branchId,from,to}),journals:publicRows(journals.slice(0,50)),next:journals.length>50?safePostgresInteger(journals[49].id):null,events:publicRows(events.slice(0,50)),nextEvent:events.length>50?safePostgresInteger(events[49].id):null,corrections:publicRows((await db.query(`SELECT d.id,d.invoice_id,d.branch_id,d.expected_paid,d.status,d.proposed_by,d.approved_by,d.backup_sha256,d.created_at,d.applied_at,d.reason,(SELECT j.state FROM ${t('pg_financial_rehearsals')} r JOIN ${t('pg_recovery_jobs')} j ON j.id=r.job_id WHERE r.subject_kind='correction' AND r.subject_id=d.id AND r.document_hash=d.evidence_hash ORDER BY j.id DESC LIMIT 1) rehearsal_state FROM ${t('financial_corrections')} d WHERE ($1::bigint IS NULL OR d.branch_id=$1) ORDER BY d.id DESC LIMIT 50`,[branchId])).rows),lines:[],periods:publicRows((await db.query(`SELECT * FROM ${t('accounting_periods')} ORDER BY start_date DESC LIMIT 100`)).rows),mode:'review_required',canManage:hasPerm(context.permissions,'finance.manage'),canAdmin:hasPerm(context.permissions,'finance.manage')&&['owner','admin'].includes(scope.session.user.role),recordBranch:branchId??scope.session.user.branch_id,actorId:scope.session.user.id});
  },{isolation:'repeatable read',readOnly:true});
 }catch(error){return postgresFailure(error);}
}
