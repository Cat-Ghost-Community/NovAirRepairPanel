import {createHash} from 'node:crypto';
import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {normalizeJournal,type JournalInput,type Line} from '../journal-input';
import {postgresRelation,postgresEffectivePermissions,type Scope} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgDay,pgId,pgMoney,pgRecord,pgText,postgresFinancialAudit,refreshPostgresInvoiceState} from './pg-customer-finance';
import {postgresInvoiceEvidence} from './pg-financial-cases';
import {postgresCreateScopedJournal,postgresPostOpeningJournal} from './postgres-journals';
import {PostgresRecoveryJobs} from './pg-recovery-jobs';
import {readPostgresDeploymentState} from './pg-deployment-state';
import {lockPostgresFinancialExclusive} from './pg-financial-admission';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export type FinancialSetupKind='opening'|'correction';
export type FinancialTrial={subject_kind:FinancialSetupKind;subject_id:number;requested_by:number;document_hash:string;source_hash:string};
export const financialSetupActions=['propose_opening','approve_opening','reject_opening','rehearse_opening','apply_opening','propose_correction','approve_correction','reject_correction','rehearse_correction','apply_correction'];
const codes=['1000','1020','1100','1110','2000','2010','2030'],hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Control={account_code:string;balance:number;reference:string};
type SetupDocument={id:number;branch_id:number;status:string;proposed_by:number;approved_by:number|null;document_hash:string;source_hash:string;[key:string]:unknown};
function senior(scope:Scope){if(!['owner','admin'].includes(scope.session.user.role))throw new HttpError(403,'بررسی و اجرای افتتاحیه و اصلاح فقط برای مدیر ارشد مجاز است.');}
const tableFor=(kind:FinancialSetupKind)=>kind==='opening'?'accounting_opening_documents':'financial_corrections';
function document(row:Record<string,unknown>,kind:FinancialSetupKind):SetupDocument{return {...row,id:safePostgresInteger(String(row.id)),branch_id:safePostgresInteger(String(row.branch_id)),status:String(row.status),proposed_by:safePostgresInteger(String(row.proposed_by)),approved_by:row.approved_by==null?null:safePostgresInteger(String(row.approved_by)),document_hash:String(kind==='opening'?row.document_hash:row.evidence_hash),source_hash:String(kind==='opening'?row.source_hash:row.evidence_hash)};}
async function context(db:PostgresDatabase,actor:number,key:string,trial?:string){await db.query("SELECT set_config('repaid.setup_actor',$1,true),set_config('repaid.setup_operation_key',$2,true),set_config('repaid.setup_trial',$3,true)",[String(actor),key,trial??'']);}
async function currentApprover(db:PostgresDatabase,schema:string,row:SetupDocument){
 if(!row.approved_by||row.approved_by===row.proposed_by)throw new HttpError(409,'تأیید مستقل لازم است.');
 const actor=(await db.query(`SELECT role,is_active FROM ${postgresRelation(schema,'users')} WHERE id=$1`,[row.approved_by])).rows[0];
 if(!actor||Number(actor.is_active)!==1||!['owner','admin'].includes(String(actor.role))||!hasPerm(await postgresEffectivePermissions(db,schema,row.approved_by,String(actor.role)),'finance.manage'))throw new HttpError(409,'مجوز تأییدکننده تغییر کرده است؛ بررسی مستقل تازه لازم است.');
}
/** Stream exact PostgreSQL text without growing OFFSET scans or saving personal source rows. */
export async function postgresOpeningSource(db:PostgresDatabase,schema:string,branch:number){
 if(!db.isTransaction())throw Error('Financial source fingerprint requires its admitted transaction');
 const q=(name:string)=>postgresRelation(schema,name),digest=createHash('sha256');let records=0;
 const queries:Array<[string,string,unknown[]]>=['invoices','payments','refunds','sales','expenses','inventory_movements','checks','commission_payments','credit_notes','customer_credit_operations','commission_corrections','business_returns'].map(name=>[name,`SELECT * FROM ${q(name)} WHERE branch_id=$1 ORDER BY id`,[branch]]);
 queries.push(['invoice_items',`SELECT x.* FROM ${q('invoice_items')} x JOIN ${q('invoices')} i ON i.id=x.invoice_id WHERE i.branch_id=$1 ORDER BY x.id`,[branch]],['sale_items',`SELECT x.* FROM ${q('sale_items')} x JOIN ${q('sales')} s ON s.id=x.sale_id WHERE s.branch_id=$1 ORDER BY x.id`,[branch]],['stock',`SELECT s.*,p.avg_cost FROM ${q('inventory_stock')} s JOIN ${q('inventory_locations')} l ON l.id=s.location_id JOIN ${q('parts')} p ON p.id=s.part_id WHERE l.branch_id=$1 ORDER BY s.part_id,s.location_id`,[branch]],['commission',`SELECT r.* FROM ${q('payroll_runs')} r LEFT JOIN ${q('repair_tickets')} t ON t.id=r.source_ticket_id LEFT JOIN ${q('commission_approvals')} a ON a.run_id=r.id WHERE COALESCE(r.branch_id,a.branch_id,t.branch_id)=$1 ORDER BY r.id`,[branch]],['events',`SELECT id,payload_hash FROM ${q('accounting_events')} WHERE branch_id=$1 ORDER BY id`,[branch]]);
 for(const name of ['bank_accounts','bank_transactions'])queries.push([name,`SELECT * FROM ${q(name)} ORDER BY id`,[]]);
 for(const [index,[name,sql,args]]of queries.entries()){
  digest.update(name+'\n');const cursor='repaid_opening_source_'+index;
  await db.query(`DECLARE ${cursor} NO SCROLL CURSOR FOR SELECT row_to_json(source)::text value FROM (${sql}) source`,args);
  for(;;){const rows=(await db.query<{value:string}>(`FETCH FORWARD 500 FROM ${cursor}`)).rows;for(const row of rows){digest.update(row.value+'\n');if(!name.startsWith('bank_'))records++;}if(rows.length<500)break;}
  await db.query(`CLOSE ${cursor}`);
 }
 return {hash:digest.digest('hex'),records};
}
async function openingState(db:PostgresDatabase,schema:string,row:SetupDocument){
 const q=(name:string)=>postgresRelation(schema,name),data={branch_id:row.branch_id,mode:row.mode,cutover_date:row.cutover_date,memo:row.memo,lines:JSON.parse(String(row.lines_json)),controls:JSON.parse(String(row.controls_json)),evidence:JSON.parse(String(row.evidence_json)),source_hash:row.source_hash};
 if(hash(data)!==row.document_hash)throw new HttpError(409,'اثر انگشت سند افتتاحیه معتبر نیست.');
 if((await db.query(`SELECT 1 FROM ${q('accounting_journals')} WHERE branch_id=$1 LIMIT 1`,[row.branch_id])).rowCount)throw new HttpError(409,'افتتاحیه فقط پیش از نخستین سند شعبه مجاز است.');
 if((await postgresOpeningSource(db,schema,row.branch_id)).hash!==row.source_hash)throw new HttpError(409,'منابع پس از پیشنهاد تغییر کرده‌اند؛ پیشنهاد و تأیید تازه لازم است.');
 if(!(await db.query(`SELECT 1 FROM ${q('accounting_periods')} WHERE status='open' AND $1 BETWEEN start_date AND end_date`,[row.cutover_date])).rowCount)throw new HttpError(409,'افتتاحیه باید در دورهٔ باز باشد.');
 for(const name of ['invoices','payments','refunds','sales','expenses','inventory_movements','checks'])if((await db.query(`SELECT 1 FROM ${q(name)} WHERE branch_id=$1 AND substr(created_at,1,10)>$2 LIMIT 1`,[row.branch_id,row.cutover_date])).rowCount)throw new HttpError(409,'منبع مالی بعد از تاریخ برش وجود دارد.');
 await compareControls(db,schema,row,data.lines,data.controls);
}
async function compareControls(db:PostgresDatabase,schema:string,row:SetupDocument,lines:Line[],controls:Control[]){
 const q=(name:string)=>postgresRelation(schema,name);
 if(controls.length!==codes.length||new Set(controls.map(c=>c.account_code)).size!==codes.length)throw new HttpError(400,'تمام کنترل‌ها، شامل صفرها، باید صریح و بدون تکرار ثبت شوند.');
 for(const code of codes){const c=controls.find(c=>c.account_code===code);if(!c||!Number.isSafeInteger(c.balance)||typeof c.reference!=='string'||c.reference.trim().length<5||c.reference.length>1000||c.reference.includes('\0'))throw new HttpError(400,'ماندهٔ صحیح و مرجع بررسی برای هر کنترل لازم است.');const total=lines.filter(l=>l.account_code===code).reduce((n,l)=>n+BigInt(l.debit)-BigInt(l.credit),BigInt(0));if(total!==BigInt(c.balance))throw new HttpError(409,'ماندهٔ سند با مدرک کنترل '+code+' برابر نیست.');}
 const accounts=(await db.query(`SELECT code,active,classification FROM ${q('accounting_accounts')} WHERE code=ANY($1::text[])`,[[...new Set(lines.map(l=>l.account_code))]])).rows;
 if(accounts.length!==new Set(lines.map(l=>l.account_code)).size||accounts.some(a=>Number(a.active)!==1||['revenue','expense','cogs'].includes(String(a.classification))))throw new HttpError(400,'افتتاحیه فقط سرفصل فعال ترازنامه را می‌پذیرد.');
 for(const [kind,dimension,control,sign]of [['customer','customer_id',['1100','2010'],1],['supplier','supplier_id',['2000'],-1]] as const){
  const values=new Map<string,bigint>();for(const line of lines.filter(l=>control.some(code=>code===l.account_code))){const id=line[dimension];if(!id)throw new HttpError(400,'تفصیلی طرف حساب الزامی است.');values.set(String(id),(values.get(String(id))??BigInt(0))+BigInt(line.debit)-BigInt(line.credit));}
  let after='0';for(;;){const rows=(await db.query(`SELECT party_id,SUM(amount)::text amount FROM ${q('party_balance_events')} WHERE kind=$1 AND branch_id=$2 AND party_id>$3 GROUP BY party_id ORDER BY party_id LIMIT 500`,[kind,row.branch_id,after])).rows;for(const r of rows){if((values.get(String(r.party_id))??BigInt(0))!==BigInt(r.amount)*BigInt(sign))throw new HttpError(409,'افتتاحیه با ماندهٔ مستقل طرف حساب برابر نیست.');values.delete(String(r.party_id));after=String(r.party_id);}if(rows.length<500)break;}if([...values.values()].some(v=>v!==BigInt(0)))throw new HttpError(409,'تفصیلی افتتاحیه فاقد منبع عملیاتی است.');
 }
 const parts=new Map<string,bigint>();let totalStock=BigInt(0),after='0';
 for(;;){const rows=(await db.query(`SELECT s.part_id,COALESCE(SUM(COALESCE(s.carrying_value,round(p.avg_cost::numeric*abs(s.qty))*sign(s.qty))),0)::text value,BOOL_OR(s.qty<0 OR s.carrying_value IS NULL AND p.avg_cost IS NULL AND s.qty<>0) invalid FROM ${q('inventory_stock')} s JOIN ${q('inventory_locations')} l ON l.id=s.location_id JOIN ${q('parts')} p ON p.id=s.part_id WHERE l.branch_id=$1 AND s.part_id>$2 GROUP BY s.part_id ORDER BY s.part_id LIMIT 500`,[row.branch_id,after])).rows;for(const r of rows){if(r.invalid)throw new HttpError(409,'موجودی منفی یا بهای نامعلوم پیش از افتتاحیه نیازمند اصلاح مصوب است.');parts.set(String(r.part_id),BigInt(r.value));totalStock+=BigInt(r.value);after=String(r.part_id);}if(rows.length<500)break;}
 if(BigInt(controls.find(c=>c.account_code==='1110')!.balance)!==totalStock)throw new HttpError(409,'کنترل موجودی با بهای عملیاتی برابر نیست.');
 for(const line of lines){if(line.account_code==='1110'){if(!line.part_id)throw new HttpError(400,'تفصیلی کالا لازم است.');const id=String(line.part_id);parts.set(id,(parts.get(id)??BigInt(0))-BigInt(line.debit)+BigInt(line.credit));}if(line.account_code==='2030'&&!line.employee_id||line.account_code==='1020'&&!line.bank_account_id)throw new HttpError(400,'تفصیلی کارمند یا بانک لازم است.');}
 if([...parts.values()].some(v=>v!==BigInt(0)))throw new HttpError(409,'بهای افتتاحیهٔ هر کالا با منبع موجودی برابر نیست.');
}
async function correctionState(db:PostgresDatabase,schema:string,row:SetupDocument){const evidence=await postgresInvoiceEvidence(db,schema,pgId(row.invoice_id));if(!evidence||hash(evidence)!==row.document_hash||BigInt(String(evidence.settled))!==BigInt(String(row.expected_paid)))throw new HttpError(409,'مدارک تسویه پس از پیشنهاد تغییر کرده‌اند؛ پیشنهاد تازه لازم است.');return evidence;}
async function load(db:PostgresDatabase,schema:string,kind:FinancialSetupKind,id:number,branch:number|null){const row=(await db.query(`SELECT * FROM ${postgresRelation(schema,tableFor(kind))} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2) FOR UPDATE`,[id,branch])).rows[0];if(!row)throw new HttpError(404,'سند مالی یافت نشد.');return document(row,kind);}
async function write(db:PostgresDatabase,schema:string,scope:Scope,kind:FinancialSetupKind,row:SetupDocument){
 const q=(name:string)=>postgresRelation(schema,name);
 if(kind==='correction'){
  await db.query("SELECT set_config('repaid.setup_correction',$1,true)",[String(row.id)]);
  const before=(await db.query(`SELECT paid,status,total FROM ${q('invoices')} WHERE id=$1`,[row.invoice_id])).rows[0];await refreshPostgresInvoiceState(db,schema,pgId(row.invoice_id));const after=(await db.query(`SELECT paid,status,total FROM ${q('invoices')} WHERE id=$1`,[row.invoice_id])).rows[0];
  if(after.total!==before.total||BigInt(after.paid)!==BigInt(String(row.expected_paid)))throw new HttpError(409,'نتیجهٔ اصلاح با مدارک تأییدشده برابر نیست.');
  await db.query(`UPDATE ${q('financial_corrections')} SET status='applied',applied_at=$1 WHERE id=$2`,[new Date().toISOString(),row.id]);await postgresFinancialAudit(db,schema,scope,'apply','financial_correction',row.id,{before,after,approved_by:row.approved_by});return {id:row.id,status:'applied',duplicate:false};
 }
 const lines=JSON.parse(String(row.lines_json)) as Line[];let journalId:number|null=null;
 if(lines.length){const journal=await postgresCreateScopedJournal(db,schema,scope,{branch_id:row.branch_id,posting_date:String(row.cutover_date),memo:String(row.memo),lines,source_type:'opening',source_id:String(row.id),event_key:'opening:'+row.branch_id});await postgresPostOpeningJournal(db,schema,scope,journal.id);journalId=journal.id;}
 await db.query(`UPDATE ${q('accounting_opening_documents')} SET status='posted',journal_id=$1 WHERE id=$2`,[journalId,row.id]);await db.query(`INSERT INTO ${q('accounting_opening_event_links')}(event_id,opening_id) SELECT id,$1 FROM ${q('accounting_events')} WHERE branch_id=$2`,[row.id,row.branch_id]);await postgresFinancialAudit(db,schema,scope,'post','accounting_opening',row.id,{journal_id:journalId,document_hash:row.document_hash,source_hash:row.source_hash});return {id:row.id,status:'posted',journal_id:journalId,duplicate:false};
}
export class PostgresFinancialSetup{
 constructor(private db:PostgresDatabase,private schema:string){}
 async command(token:string,branch:number|null,input:unknown,key:unknown){
  const b=pgRecord(input),action=String(b.action),kind:FinancialSetupKind=action.endsWith('_opening')?'opening':'correction';if(!financialSetupActions.includes(action))throw new HttpError(400,'عملیات مالی معتبر نیست.');
  const identity=await requirePostgresIdentity(this.db,this.schema,token,'finance.manage',branch);if(action!=='propose_correction')senior(identity);const q=(name:string)=>postgresRelation(this.schema,name);
  let target=branch??identity.session.user.branch_id;
  if(action.startsWith('propose_')){if(kind==='opening')target=pgId(b.branch_id);else{const invoice=(await this.db.query(`SELECT branch_id FROM ${q('invoices')} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2)`,[pgId(b.invoice_id),identity.branchId])).rows[0];if(!invoice)throw new HttpError(404,'فاکتور یافت نشد.');target=safePostgresInteger(invoice.branch_id);}}
  else {const existing=(await this.db.query(`SELECT branch_id FROM ${q(tableFor(kind))} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2)`,[pgId(b.id),identity.branchId])).rows[0];if(!existing)throw new HttpError(404,'سند مالی یافت نشد.');target=safePostgresInteger(existing.branch_id);}
  if(target==null||branch!=null&&branch!==target)throw new HttpError(403,'شعبهٔ سند مجاز نیست.');
  return postgresDurableOperation(this.db,this.schema,token,{permission:'finance.manage',branchId:target,operation:'accounting',scope:'business',financialCutover:true,key,payload:b,authorizeReplay:async scope=>{if(action!=='propose_correction')senior(scope);}},async scope=>{
   if(action!=='propose_correction')senior(scope);await context(this.db,scope.session.user.id,String(key));
   if(action==='propose_opening')return this.proposeOpening(scope,b);
   if(action==='propose_correction')return this.proposeCorrection(scope,b);
   const row=await load(this.db,this.schema,kind,pgId(b.id),scope.branchId),final=kind==='opening'?'posted':'applied';
   if(action.startsWith('apply_')&&row.status===final)return {id:row.id,status:final,duplicate:true};
   if(action.startsWith('reject_')&&['approved','rehearsed'].includes(row.status)){
    if(row.proposed_by===scope.session.user.id)throw new HttpError(403,'رد تأیید نیز به تصمیم مستقل نیاز دارد.');const reason=pgText(b.reason,1000,true)!;if(reason.length<10)throw new HttpError(400,'دلیل مستند رد تأیید لازم است.');
    await this.db.query(`UPDATE ${q(tableFor(kind))} SET status='rejected' WHERE id=$1`,[row.id]);await postgresFinancialAudit(this.db,this.schema,scope,'reject_approved',kind==='opening'?'accounting_opening':'financial_correction',row.id,{reason,original_approved_by:row.approved_by});return {id:row.id,status:'rejected'};
   }
   if(action.startsWith('approve_')||action.startsWith('reject_')){if(row.status!=='proposed'||row.proposed_by===scope.session.user.id)throw new HttpError(409,'سند پیشنهادی و تأییدکنندهٔ مستقل لازم است.');const status=action.startsWith('approve_')?'approved':'rejected';if(status==='approved')await this.unchanged(kind,row);await this.db.query(`UPDATE ${q(tableFor(kind))} SET status=$1,approved_by=$2 WHERE id=$3`,[status,scope.session.user.id,row.id]);await postgresFinancialAudit(this.db,this.schema,scope,status,kind==='opening'?'accounting_opening':'financial_correction',row.id,{proposed_by:row.proposed_by});return {id:row.id,status};}
   if(row.status!=='approved')throw new HttpError(409,'تأیید مستقل و بازآزمایی تازهٔ PostgreSQL لازم است.');await currentApprover(this.db,this.schema,row);await this.unchanged(kind,row);
   if(action.startsWith('rehearse_')){const job=await new PostgresRecoveryJobs(this.db,this.schema).request(token,{action:'rehearse'},'financial_'+hash([kind,row.id,key]));await this.db.query(`INSERT INTO ${q('pg_financial_rehearsals')}(job_id,subject_kind,subject_id,requested_by,document_hash,source_hash) VALUES($1,$2,$3,$4,$5,$6)`,[job.job_id,kind,row.id,scope.session.user.id,row.document_hash,row.source_hash]);return {id:row.id,...job};}
   if(b.confirm!==true)throw new HttpError(400,'تأیید صریح اجرای اصلاح لازم است.');
   const proof=(await this.db.query(`SELECT j.id,j.result_json FROM ${q('pg_financial_rehearsals')} r JOIN ${q('pg_recovery_jobs')} j ON j.id=r.job_id WHERE r.subject_kind=$1 AND r.subject_id=$2 AND r.document_hash=$3 AND r.source_hash=$4 AND j.state='completed' ORDER BY j.id DESC LIMIT 1`,[kind,row.id,row.document_hash,row.source_hash])).rows[0];if(!proof)throw new HttpError(409,'بازیابی و اجرای آزمایشی موفق هنوز ثبت نشده است.');
   const result=pgRecord(JSON.parse(String(proof.result_json)));if(result.financial_trial!==true||result.document_hash!==row.document_hash||result.source_hash!==row.source_hash||result.subject_kind!==kind||result.subject_id!==row.id||typeof result.dump_sha256!=='string'||!/^[a-f0-9]{64}$/.test(result.dump_sha256)||typeof result.snapshot!=='string'||!/^[a-f0-9]{64}$/.test(result.snapshot))throw new HttpError(409,'مدرک بازیابی با سند مصوب تطبیق ندارد.');
   await this.db.query(`UPDATE ${q(tableFor(kind))} SET status='rehearsed',backup_path=$1,${kind==='opening'?'backup_hash':'backup_sha256'}=$2,rehearsal_json=$3 WHERE id=$4`,['restic:'+result.snapshot,result.dump_sha256,JSON.stringify({...result,job_id:safePostgresInteger(proof.id)}),row.id]);
   return write(this.db,this.schema,scope,kind,{...row,status:'rehearsed'});
  });
 }
 private unchanged(kind:FinancialSetupKind,row:SetupDocument){return kind==='opening'?openingState(this.db,this.schema,row):correctionState(this.db,this.schema,row);}
 private async proposeOpening(scope:Scope,b:Record<string,unknown>){
  if(!['legacy','new_business'].includes(String(b.mode))||!Array.isArray(b.lines)||!Array.isArray(b.controls)||!Array.isArray(b.evidence)||b.evidence.length<1||b.evidence.length>30||b.evidence.some(e=>typeof e!=='string'||e.trim().length<5||e.length>1000||e.includes('\0')))throw new HttpError(400,'نوع، سطرها و مدارک افتتاحیه معتبر نیست.');
  const date=pgDay(b.cutover_date),memo=pgText(b.memo,500,true)!;if(memo.length<10||date!==new Date().toISOString().slice(0,10))throw new HttpError(409,'شرح مستند و برشِ امروز لازم است.');
  const source=await postgresOpeningSource(this.db,this.schema,scope.branchId!);if(b.mode==='new_business'&&source.records!==0)throw new HttpError(409,'شعبه دارای منبع مالی است؛ حالت کسب‌وکار جدید مجاز نیست.');
  const lines=b.mode==='new_business'&&b.lines.length===0?[]:normalizeJournal({branch_id:scope.branchId!,posting_date:date,memo,lines:b.lines,event_key:'opening-validation',source_type:'opening',source_id:'validation'} as JournalInput).lines;
  const controls=b.controls.map(value=>{const c=pgRecord(value);return {account_code:String(c.account_code),balance:pgMoney(c.balance),reference:pgText(c.reference,1000,true)!};}),data={branch_id:scope.branchId!,mode:b.mode,cutover_date:date,memo,lines,controls,evidence:b.evidence,source_hash:source.hash},digest=hash(data);
  const row:SetupDocument={...data,id:0,status:'proposed',proposed_by:scope.session.user.id,approved_by:null,document_hash:digest,source_hash:source.hash,lines_json:JSON.stringify(lines),controls_json:JSON.stringify(controls),evidence_json:JSON.stringify(b.evidence)};await openingState(this.db,this.schema,row);
  const q=(name:string)=>postgresRelation(this.schema,name),prior=(await this.db.query(`SELECT id,document_hash,status FROM ${q('accounting_opening_documents')} WHERE branch_id=$1 AND status<>'rejected' ORDER BY id LIMIT 1`,[scope.branchId])).rows[0];if(prior){if(prior.document_hash!==digest)throw new HttpError(409,'افتتاحیهٔ متفاوتی وجود دارد.');return {id:safePostgresInteger(prior.id),status:String(prior.status)};}
  const created=(await this.db.query(`INSERT INTO ${q('accounting_opening_documents')}(branch_id,mode,cutover_date,memo,lines_json,controls_json,evidence_json,source_hash,document_hash,proposed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,[row.branch_id,row.mode,date,memo,row.lines_json,row.controls_json,row.evidence_json,row.source_hash,digest,scope.session.user.id])).rows[0],id=safePostgresInteger(created.id);await postgresFinancialAudit(this.db,this.schema,scope,'propose','accounting_opening',id,{document_hash:digest,source_hash:source.hash});return {id,status:'proposed'};
 }
 private async proposeCorrection(scope:Scope,b:Record<string,unknown>){const reason=pgText(b.reason,500,true)!;if(reason.length<10)throw new HttpError(400,'دلیل مستند اصلاح لازم است.');const invoice=pgId(b.invoice_id),evidence=await postgresInvoiceEvidence(this.db,this.schema,invoice);if(!evidence||safePostgresInteger(evidence.invoice.branch_id)!==scope.branchId)throw new HttpError(404,'فاکتور شعبه یافت نشد.');if(BigInt(evidence.invoice.paid)===BigInt(String(evidence.settled)))throw new HttpError(409,'مانده با مدارک تسویه برابر است؛ اصلاح لازم نیست.');const q=(name:string)=>postgresRelation(this.schema,name),digest=hash(evidence),prior=(await this.db.query(`SELECT id,status FROM ${q('financial_corrections')} WHERE kind='invoice_paid_cache' AND invoice_id=$1 AND evidence_hash=$2`,[invoice,digest])).rows[0];if(prior)return {id:safePostgresInteger(prior.id),status:String(prior.status)};const created=(await this.db.query(`INSERT INTO ${q('financial_corrections')}(kind,invoice_id,branch_id,evidence_json,evidence_hash,expected_paid,reason,proposed_by) VALUES('invoice_paid_cache',$1,$2,$3,$4,$5,$6,$7) RETURNING id`,[invoice,scope.branchId,JSON.stringify(evidence),digest,pgMoney(evidence.settled),reason,scope.session.user.id])).rows[0],id=safePostgresInteger(created.id);await postgresFinancialAudit(this.db,this.schema,scope,'propose','financial_correction',id,{invoice_id:invoice,evidence_hash:digest});return {id,status:'proposed'};}
}
/** Only the independently restored, quarantined database can execute a trial
 * without a session. Its real queued requester and approval are revalidated. */
export async function trialPostgresFinancialSetup(db:PostgresDatabase,schema:string,trial:FinancialTrial,dumpHash:string){
 return db.transaction(async()=>{
  await lockPostgresFinancialExclusive(db,schema);const state=await readPostgresDeploymentState(db,schema),actual=String((await db.query('SELECT current_database() name')).rows[0].name);if(state?.mode!=='quarantined'||state.database_name!==actual||state.source_sha256!==dumpHash||!/^repaid_opening_[a-f0-9]{24}$/.test(actual))throw Error('Verified current quarantined restore required');
  const q=(name:string)=>postgresRelation(schema,name),raw=(await db.query(`SELECT id,name,email,role,branch_id,avatar_color FROM ${q('users')} WHERE id=$1 AND is_active=1`,[trial.requested_by])).rows[0];if(!raw||!['owner','admin'].includes(String(raw.role))||!hasPerm(await postgresEffectivePermissions(db,schema,trial.requested_by,String(raw.role)),'finance.manage'))throw Error('Current financial trial authority required');
  const row=await load(db,schema,trial.subject_kind,trial.subject_id,null);if(row.status!=='approved'||row.document_hash!==trial.document_hash||row.source_hash!==trial.source_hash)throw Error('Restored financial subject differs from approved request');await currentApprover(db,schema,row);
  const scope:Scope={branchId:row.branch_id,session:{user:{id:trial.requested_by,name:String(raw.name),email:String(raw.email),role:String(raw.role),branch_id:raw.branch_id==null?null:safePostgresInteger(raw.branch_id),avatar_color:String(raw.avatar_color??'#0ea5e9')}}};await context(db,trial.requested_by,'restored-financial-trial',dumpHash);
  if(trial.subject_kind==='opening')await openingState(db,schema,row);else await correctionState(db,schema,row);
  await db.query(`UPDATE ${q(tableFor(trial.subject_kind))} SET status='rehearsed',backup_path='restored-trial',${trial.subject_kind==='opening'?'backup_hash':'backup_sha256'}=$1,rehearsal_json=$2 WHERE id=$3`,[dumpHash,JSON.stringify({restored:true,financial_trial:true,document_hash:row.document_hash,source_hash:row.source_hash}),row.id]);
  const result=await write(db,schema,scope,trial.subject_kind,{...row,status:'rehearsed'});return {...trial,financial_trial:true,...result};
 });
}
