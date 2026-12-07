import {readPostgresPartyStatement} from './pg-party-statement';
import {HttpError} from '../http-error';
import {parsePrintSettings,printProfile,PRINT_SETTING_KEYS} from '../print-settings';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgDay,pgId} from './pg-customer-finance';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export async function postgresCustomerStatement(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number,from='',to='9999-12-31',page=1){
 pgId(id);if(from)pgDay(from);pgDay(to);if(!Number.isSafeInteger(page)||page<1||page>100000||from>to)throw new HttpError(400,'بازه یا صفحهٔ صورتحساب معتبر نیست.');const q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  const actor=await requirePostgresIdentity(db,schema,token,'customers.view',branch),raw=(await db.query(`SELECT c.* FROM ${q('customers')} c WHERE c.id=$1 AND ($2::bigint IS NULL OR EXISTS(SELECT 1 FROM ${q('customer_branch_access')} a WHERE a.customer_id=c.id AND a.branch_id=$2))`,[id,actor.branchId])).rows[0];if(!raw)throw new HttpError(404,'مشتری در شعبهٔ مجاز یافت نشد.');
  const customer={id:pgId(raw.id),company:raw.company==null?null:String(raw.company),first_name:raw.first_name==null?null:String(raw.first_name),last_name:raw.last_name==null?null:String(raw.last_name),mobile:raw.mobile==null?null:String(raw.mobile),code:raw.code==null?null:String(raw.code),address:raw.address==null?null:String(raw.address)};
  const statement=await readPostgresPartyStatement(db,schema,'customer',id,actor.branchId,from,to,page);
  const installments=(await db.query(`SELECT id,seq,amount,paid_amount,due_date FROM ${q('effective_installments')} WHERE customer_id=$1 AND legacy_review=0 AND status!='paid' AND ($2::bigint IS NULL OR branch_id=$2) ORDER BY due_date,id LIMIT 200`,[id,actor.branchId])).rows.map(row=>({id:pgId(row.id),seq:safePostgresInteger(row.seq),amount:safePostgresInteger(row.amount),paid_amount:safePostgresInteger(row.paid_amount),due_date:String(row.due_date)}));
  const stats=(await db.query(`SELECT count(*) n,COALESCE(SUM(amount-paid_amount),0)::text remaining,count(*) FILTER(WHERE due_date<$3) overdue FROM ${q('effective_installments')} WHERE customer_id=$1 AND legacy_review=0 AND status!='paid' AND ($2::bigint IS NULL OR branch_id=$2)`,[id,actor.branchId,new Date().toISOString().slice(0,10)])).rows[0],installmentStats={n:safePostgresInteger(stats.n),remaining:BigInt(stats.remaining),overdue:safePostgresInteger(stats.overdue)};
  const settings=Object.fromEntries((await db.query(`SELECT key,value FROM ${q('settings')} WHERE key=ANY($1::text[])`,[[...PRINT_SETTING_KEYS,'business_name']])).rows.map(row=>[String(row.key),row.value]));return {customer,statement,installments,installmentStats,installmentDue:installmentStats.remaining,documentSettings:printProfile(parsePrintSettings(settings),'statement'),businessName:String(settings.business_name??'تعمیرگاه')};
 },{isolation:'repeatable read',readOnly:true});
}
