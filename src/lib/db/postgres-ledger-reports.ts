import {authorizePostgresScope,postgresRelation} from './postgres-auth';
import {HttpError} from '../http-error';
import {accountingDate} from '../accounting-date';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
type Account={code:string;name:string;classification:string;normal_side:string;active:string};
/** Retained historical evidence schemas predate native bank links. Application
 * schemas require M43's effective review view; a missing view is an error. */
export function postgresReviewedSourcesRelation(schema:string){return postgresRelation(schema,/^repaid_snapshot_[a-f0-9]{24}$/.test(schema)?'accounting_event_reviews':'effective_accounting_event_reviews');}
/** Individual postings retain safe integer rials. Long-lived aggregate balances
 * may exceed that range; serialize exact decimal text instead of losing rials. */
function reportRial(value:bigint|string){const amount=BigInt(value),maximum=BigInt(Number.MAX_SAFE_INTEGER);return amount<=maximum&&amount>=-maximum?Number(amount):amount.toString();}
/** The new posting book provides balances. The account catalog and pending
 * operational events retain their existing public contracts. */
export async function postgresTrialBalance(db:PostgresDatabase,schema:string,token:string,filters:{branch_id?:number|null;from?:string;to:string}){
 const table=(name:string)=>postgresRelation(schema,name),to=accountingDate(filters.to),from=filters.from?accountingDate(filters.from):null;if(from&&from>to)throw new HttpError(400,'بازهٔ گزارش معتبر نیست.');
 const work=async()=>{
  const scope=await authorizePostgresScope(db,schema,token,'finance.view',filters.branch_id),accounts=await db.query<Account>(`SELECT code,name,classification,normal_side,active FROM ${table('accounting_accounts')} ORDER BY code LIMIT 2001`);if(accounts.rows.length>2000)throw new HttpError(409,'تعداد سرفصل‌ها نیازمند گزارش دسته‌ای است.');
  const balances=await db.query(`SELECT l.account_code,
   COALESCE(sum(l.amount) FILTER (WHERE e.entry_date<$1::date),0) AS opening,
   COALESCE(sum(l.amount) FILTER (WHERE ($1 IS NULL OR e.entry_date>=$1) AND l.amount>0),0) AS debit,
   COALESCE(-sum(l.amount) FILTER (WHERE ($1 IS NULL OR e.entry_date>=$1) AND l.amount<0),0) AS credit
   FROM ${table('book_lines')} l JOIN ${table('book_entries')} e USING (journal_id)
   WHERE e.entry_date<=$2::date AND e.currency='IRR' AND ($3::bigint IS NULL OR e.branch_id=$3)
   GROUP BY l.account_code`,[from,to,scope.branchId]);
  const byCode=new Map(balances.rows.map(row=>[String(row.account_code),row]));let debit=BigInt(0),credit=BigInt(0),opening=BigInt(0);
  const rows=accounts.rows.map(account=>{const raw=byCode.get(String(account.code)),value={opening:BigInt(raw?.opening??'0'),debit:BigInt(raw?.debit??'0'),credit:BigInt(raw?.credit??'0')};debit+=value.debit;credit+=value.credit;opening+=value.opening;return {...account,active:safePostgresInteger(account.active),opening:reportRial(value.opening),debit:reportRial(value.debit),credit:reportRial(value.credit),balance:reportRial(value.opening+value.debit-value.credit)};});
  const pending=await db.query(`SELECT count(*) n FROM ${table('accounting_events')} e LEFT JOIN ${postgresReviewedSourcesRelation(schema)} r ON r.event_id=e.id LEFT JOIN ${table('accounting_journals')} j ON j.id=r.journal_id
   WHERE CASE WHEN jsonb_typeof(e.payload_json::jsonb->'control_amount')='number' THEN (e.payload_json::jsonb->>'control_amount')::numeric>0 ELSE false END
   AND NOT EXISTS(SELECT 1 FROM ${table('accounting_opening_event_links')} ol WHERE ol.event_id=e.id) AND (j.id IS NULL OR j.state NOT IN ('posted','reversed')) AND ($1::bigint IS NULL OR e.branch_id=$1)`,[scope.branchId]);
  return {currency:'IRR',branch_id:scope.branchId,from,to,rows,debit:reportRial(debit),credit:reportRial(credit),opening:reportRial(opening),balanced:debit===credit&&opening===BigInt(0),pendingEvents:safePostgresInteger(pending.rows[0].n)};
 };return db.isTransaction()?work():db.transaction(work,{isolation:'repeatable read',readOnly:true});
}
export async function postgresGeneralLedger(db:PostgresDatabase,schema:string,token:string,filters:{account_code:string;from:string;to:string;branch_id?:number|null;after?:number;limit?:number}){
 const from=accountingDate(filters.from),to=accountingDate(filters.to),after=filters.after??0,limit=filters.limit??100;
 if(from>to||!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>200)throw new HttpError(400,'بازه یا صفحه‌بندی معتبر نیست.');
 const work=async()=>{
  const scope=await authorizePostgresScope(db,schema,token,'finance.view',filters.branch_id),q=(name:string)=>postgresRelation(schema,name),account=(await db.query(`SELECT * FROM ${q('accounting_accounts')} WHERE code=$1`,[filters.account_code])).rows[0];if(!account)throw new HttpError(404,'سرفصل یافت نشد.');
  const base=`FROM ${q('book_lines')} l JOIN ${q('book_entries')} e USING (journal_id)
   WHERE l.account_code=$1 AND e.entry_date<=$2::date AND e.currency='IRR' AND ($3::bigint IS NULL OR e.branch_id=$3)`;
  const values=[filters.account_code,to,scope.branchId];
  const fields=`l.source_line_id AS id,l.journal_id,l.position,l.account_code,l.memo,l.customer_id,l.supplier_id,l.employee_id,l.part_id,l.bank_account_id,
   greatest(l.amount,0) AS debit,greatest(-l.amount,0) AS credit,to_char(e.entry_date,'YYYY-MM-DD') AS posting_date,e.sequence AS posted_sequence,
   e.source_type,e.source_id,e.memo AS journal_memo,
   CASE WHEN EXISTS (SELECT 1 FROM ${q('book_entries')} r WHERE r.reversal_of=e.journal_id) THEN 'reversed' ELSE 'posted' END AS state`;
  const totals=(await db.query(`SELECT COALESCE(sum(l.amount) FILTER (WHERE e.entry_date<$4::date),0)::text AS opening,
   COALESCE(sum(l.amount) FILTER (WHERE e.entry_date<$4::date OR e.sequence<=$5),0)::text AS running ${base}`,[...values,from,after])).rows[0];
  let running=BigInt(totals.running);
  const rows=(await db.query(`SELECT ${fields} ${base} AND e.entry_date>=$4::date AND e.sequence>$5 ORDER BY e.sequence,l.position LIMIT $6`,[...values,from,after,limit+1])).rows;
  let page=rows.slice(0,limit);
  if(rows.length>limit&&page.at(-1)?.posted_sequence===rows[limit].posted_sequence){
   const boundary=rows[limit].posted_sequence;
   page=page.filter(row=>row.posted_sequence!==boundary);
   if(!page.length)page=(await db.query(`SELECT ${fields} ${base} AND e.sequence=$4 ORDER BY l.position LIMIT 501`,[...values,boundary])).rows;
   if(page.length>500)throw new HttpError(409,'سند قدیمی بزرگ نیازمند بررسی مستقل است.');
  }
  const result=page.map(row=>{const debit=safePostgresInteger(row.debit),credit=safePostgresInteger(row.credit);running+=BigInt(debit)-BigInt(credit);return {...row,id:safePostgresInteger(row.id),journal_id:safePostgresInteger(row.journal_id),position:safePostgresInteger(row.position),posted_sequence:safePostgresInteger(row.posted_sequence),debit,credit,balance:reportRial(running)};});
  const final=page.at(-1),last=final?safePostgresInteger(final.posted_sequence):null;
  const next=last!=null&&(await db.query(`SELECT 1 ${base} AND e.entry_date>=$4::date AND e.sequence>$5 LIMIT 1`,[...values,from,last])).rowCount?last:null;
  return {currency:'IRR',account,branch_id:scope.branchId,from,to,opening:reportRial(totals.opening),rows:result,next};
 };return db.isTransaction()?work():db.transaction(work,{isolation:'repeatable read',readOnly:true});
}
export async function postgresFinancialStatements(db:PostgresDatabase,schema:string,token:string,filters:{branch_id?:number|null;from:string;to:string}){
 const work=async()=>{
  const activity=await postgresTrialBalance(db,schema,token,filters),asOf=await postgresTrialBalance(db,schema,token,{branch_id:filters.branch_id,to:filters.to});
  const total=(kind:string)=>asOf.rows.filter(r=>r.classification===kind).reduce((n,r)=>n+BigInt(r.balance),BigInt(0)),movement=(kind:string)=>activity.rows.filter(r=>r.classification===kind).reduce((n,r)=>n+BigInt(r.debit)-BigInt(r.credit),BigInt(0));
  const revenue=-movement('revenue'),cogs=movement('cogs'),expenses=movement('expense'),assets=total('asset'),liabilities=-total('liability'),equity=-total('equity'),earnings=-total('revenue')-total('cogs')-total('expense');
  const scope=activity.branch_id,opening=(await db.query(`SELECT id FROM ${postgresRelation(schema,'accounting_opening_documents')} WHERE status='posted' AND ($1::bigint IS NULL OR branch_id=$1) LIMIT 1`,[scope])).rowCount;
  return {currency:'IRR',basis:'posted_journals_only',branch_id:scope,from:filters.from,to:filters.to,revenue:reportRial(revenue),cogs:reportRial(cogs),expenses:reportRial(expenses),profit:reportRial(revenue-cogs-expenses),assets:reportRial(assets),liabilities:reportRial(liabilities),equity:reportRial(equity),retainedCurrentEarnings:reportRial(earnings),balanceSheetBalanced:assets===liabilities+equity+earnings,pendingEvents:activity.pendingEvents,acceptance:opening?'posted_opening_and_journals_only_external_reconciliation_required':'review_required_no_verified_opening_balances'};
 };return db.isTransaction()?work():db.transaction(work,{isolation:'repeatable read',readOnly:true});
}
