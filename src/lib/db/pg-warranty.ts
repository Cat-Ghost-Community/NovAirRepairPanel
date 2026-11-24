import {HttpError} from '../http-error';
import {warrantyDate,warrantyPeriod,warrantyText} from '../warranty-validation';
import {postgresRelation} from './postgres-auth';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgId,pgMoney,pgRecord,scopeFor} from './pg-customer-finance';
import {postgresDurableOperation} from './postgres-operations';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

type Row=Record<string,unknown>;
const numeric=new Set(['id','ticket_id','invoice_id','sale_id','part_id','customer_id','branch_id','days','version','deleted_by','warranty_id','user_id','cost','claim_count']);
export function warrantyRow(row:Row){return Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value!=null&&numeric.has(key)?safePostgresInteger(value as string):value]));}
export function postgresWarrantyBranch(schema:string,alias='w'){
 const q=(name:string)=>postgresRelation(schema,name);
 return `COALESCE(${alias}.branch_id,(SELECT branch_id FROM ${q('repair_tickets')} WHERE id=${alias}.ticket_id),(SELECT branch_id FROM ${q('invoices')} WHERE id=${alias}.invoice_id),(SELECT branch_id FROM ${q('sales')} WHERE id=${alias}.sale_id),(SELECT branch_id FROM ${q('customers')} WHERE id=${alias}.customer_id),(SELECT MIN(branch_id) FROM ${q('customer_branch_access')} WHERE customer_id=${alias}.customer_id HAVING COUNT(*)=1))`;
}

export class PostgresWarranties {
 private q:(name:string)=>string;
 constructor(private db:PostgresDatabase,private schema:string){this.q=name=>postgresRelation(schema,name);}
 private async warranty(id:number,branch:number|null,lock=false){
  const row=(await this.db.query(`SELECT w.*,${postgresWarrantyBranch(this.schema)} resolved_branch FROM ${this.q('warranties')} w WHERE w.id=$1 AND ($2::bigint IS NULL OR ${postgresWarrantyBranch(this.schema)}=$2)${lock?' FOR UPDATE OF w':''}`,[id,branch])).rows[0];
  if(!row)throw new HttpError(404,'گارانتی در شعبهٔ مجاز یافت نشد.');return row;
 }
 private async target(token:string|undefined,branch:number|null,id:number,permission:string){
  const scope=await requirePostgresIdentity(this.db,this.schema,token,permission,branch),row=await this.warranty(id,scope.branchId);
  const target=row.resolved_branch==null?scope.branchId:pgId(row.resolved_branch);
  if(target==null)throw new HttpError(409,'شعبهٔ سابقهٔ قدیمی مشخص نیست؛ پیش از ویرایش بررسی کنید.');return target;
 }
 private async actor(id:number){await this.db.query("SELECT set_config('repaid.warranty_actor',$1,true)",[String(id)]);}
 async list(token:string|undefined,branch:number|null,query:{status?:string;archived?:boolean;page?:number;perPage?:number;q?:string}={}){
  const page=query.page??1,perPage=query.perPage??50,search=query.q?.trim()??'',status=query.status??'';
  if(!Number.isSafeInteger(page)||page<1||page>100000||!Number.isSafeInteger(perPage)||perPage<1||perPage>200||search.length>200||search.includes('\0')||!['','active','cancelled','expired'].includes(status))throw new HttpError(400,'فیلتر گارانتی معتبر نیست.');
  return this.db.transaction(async()=>{
   const scope=await requirePostgresIdentity(this.db,this.schema,token,'warranty.view',branch),today=new Date().toISOString().slice(0,10);
   const from=`FROM ${this.q('warranties')} w LEFT JOIN ${this.q('customers')} c ON c.id=w.customer_id LEFT JOIN ${this.q('repair_tickets')} t ON t.id=w.ticket_id`;
   const where=`($1::bigint IS NULL OR ${postgresWarrantyBranch(this.schema)}=$1) AND (w.deleted_at IS NOT NULL)=$2::boolean AND ($3='' OR CASE WHEN $3='expired' THEN w.end_date<$4 ELSE w.status=$3 AND ($3!='active' OR w.end_date>=$4 AND (w.start_date IS NULL OR w.start_date<=$4)) END) AND ($5='' OR COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') ILIKE '%'||$5||'%' OR t.number ILIKE '%'||$5||'%')`;
   const values=[scope.branchId,query.archived??false,status,today,search],total=safePostgresInteger((await this.db.query(`SELECT COUNT(*) n ${from} WHERE ${where}`,values)).rows[0].n);
   const currentPage=Math.min(page,Math.max(1,Math.ceil(total/perPage)));
   const rows=(await this.db.query(`SELECT w.*,c.first_name,c.last_name,c.salutation,t.number ticket_number,(SELECT COUNT(*) FROM ${this.q('warranty_claims')} wc WHERE wc.warranty_id=w.id AND wc.deleted_at IS NULL) claim_count ${from} WHERE ${where} ORDER BY w.created_at DESC,w.id DESC LIMIT $6 OFFSET $7`,[...values,perPage,(currentPage-1)*perPage])).rows;
   return {warranties:rows.map(warrantyRow),total,page:currentPage,perPage,totalPages:Math.max(1,Math.ceil(total/perPage))};
  },this.db.isTransaction()?{}:{isolation:'repeatable read'});
 }
 async create(token:string|undefined,branch:number|null,payload:unknown,key:string|null){
  const input=pgRecord(payload),customer=pgId(input.customer_id),kind=String(input.kind??'repair');
  const source=([['ticket_id','repair_tickets'],['invoice_id','invoices'],['sale_id','sales']]as const).find(([field])=>input[field]!=null&&input[field]!=='');
  const target=await scopeFor(this.db,this.schema,token,'warranty.create',branch,source?{table:source[1],id:pgId(input[source[0]])}:undefined);
  if(!['repair','part','sale'].includes(kind))throw new HttpError(400,'نوع گارانتی معتبر نیست.');
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:'warranty.create',branchId:target,operation:'warranty.create',key,payload},async scope=>{
   if(!(await this.db.query(`SELECT c.id FROM ${this.q('customers')} c WHERE c.id=$1 AND EXISTS(SELECT 1 FROM ${this.q('customer_branch_access')} WHERE customer_id=c.id AND branch_id=$2) FOR SHARE OF c`,[customer,target])).rowCount)throw new HttpError(404,'مشتری در شعبهٔ مجاز یافت نشد.');
   const ids:Record<string,number|null>={};
   for(const [field,table]of [['ticket_id','repair_tickets'],['invoice_id','invoices'],['sale_id','sales']]as const){
    const id=input[field]==null||input[field]===''?null:pgId(input[field]);ids[field]=id;
    if(id!=null&&!(await this.db.query(`SELECT id FROM ${this.q(table)} WHERE id=$1 AND customer_id=$2 AND branch_id=$3 FOR SHARE`,[id,customer,target])).rowCount)throw new HttpError(400,'اسناد گارانتی باید متعلق به همین مشتری و شعبه باشند.');
   }
   const part=input.part_id==null?null:pgId(input.part_id);
   if(part!=null&&!(await this.db.query(`SELECT id FROM ${this.q('parts')} WHERE id=$1 AND is_active=1 FOR SHARE`,[part])).rowCount)throw new HttpError(400,'قطعه معتبر نیست.');
   const defaults=input.days==null&&input.end_date==null&&ids.ticket_id!=null?safePostgresInteger((await this.db.query(`SELECT COALESCE(MAX(warranty_days),0) days FROM ${this.q('ticket_items')} WHERE ticket_id=$1`,[ids.ticket_id])).rows[0].days)||90:90;
   const dates=warrantyPeriod({...input,...(input.days==null&&input.end_date==null?{days:defaults}:{})});
   await this.actor(scope.session.user.id);
   const row=(await this.db.query(`INSERT INTO ${this.q('warranties')}(kind,ticket_id,invoice_id,sale_id,part_id,customer_id,start_date,end_date,days,terms,covered,excluded,branch_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,[kind,ids.ticket_id,ids.invoice_id,ids.sale_id,part,customer,dates.start,dates.end,dates.days,warrantyText(input.terms,'شرایط'),warrantyText(input.covered,'پوشش'),warrantyText(input.excluded,'استثناها'),target])).rows[0];
   return {id:safePostgresInteger(row.id),end_date:dates.end};
  });
 }
 async change(token:string|undefined,branch:number|null,payload:unknown,key:string|null,remove=false){
  const input=pgRecord(payload),id=pgId(input.id),target=await this.target(token,branch,id,'warranty.manage');
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:'warranty.manage',branchId:target,operation:remove?'warranty.delete':'warranty.update',key,payload},async scope=>{
   const row=await this.warranty(id,target,true),version=safePostgresInteger(row.version);
   if(!Number.isSafeInteger(input.version)||input.version!==version)throw new HttpError(409,'گارانتی تغییر کرده است؛ صفحه را تازه کنید.');
   for(const field of ['customer_id','ticket_id','invoice_id','sale_id','part_id','kind'])if(Object.hasOwn(input,field)&&input[field]!==warrantyRow(row)[field])throw new HttpError(400,'مشتری و اسناد مبنای گارانتی قابل جابه‌جایی نیستند.');
   const restore=input.action==='restore';if(row.deleted_at&&!restore)throw new HttpError(409,'ابتدا گارانتی را بازیابی کنید.');
   await this.actor(scope.session.user.id);
   if(remove){
    const reason=warrantyText(input.reason,'دلیل حذف',1000,true);
    if((await this.db.query(`SELECT id FROM ${this.q('warranty_claims')} WHERE warranty_id=$1 AND deleted_at IS NULL AND status IN ('open','investigating') LIMIT 1`,[id])).rowCount)throw new HttpError(409,'ابتدا به درخواست‌های باز این گارانتی رسیدگی کنید.');
    await this.db.query(`UPDATE ${this.q('warranties')} SET deleted_at=$1,deleted_by=$2,deletion_reason=$3,version=version+1 WHERE id=$4`,[new Date().toISOString(),scope.session.user.id,reason,id]);
   }else if(restore){
    if(!row.deleted_at)throw new HttpError(409,'گارانتی حذف نشده است.');await this.db.query(`UPDATE ${this.q('warranties')} SET deleted_at=NULL,deleted_by=NULL,deletion_reason=NULL,version=version+1 WHERE id=$1`,[id]);
   }else{
    const dates=warrantyPeriod(input,row),status=String(input.status??row.status);if(!['active','cancelled'].includes(status))throw new HttpError(400,'وضعیت معتبر نیست.');
    await this.db.query(`UPDATE ${this.q('warranties')} SET start_date=$1,end_date=$2,days=$3,terms=$4,covered=$5,excluded=$6,status=$7,version=version+1 WHERE id=$8`,[dates.start,dates.end,dates.days,...['terms','covered','excluded'].map(field=>warrantyText(Object.hasOwn(input,field)?input[field]:row[field],field)),status,id]);
   }
   return {ok:true,version:version+1};
  });
 }
 async createClaim(token:string|undefined,branch:number|null,payload:unknown,key:string|null){
  const input=pgRecord(payload),id=pgId(input.warranty_id),target=await this.target(token,branch,id,'warranty.create'),reason=warrantyText(input.reason,'دلیل درخواست',4000,true),cost=pgMoney(input.cost??0),ticket=input.ticket_id==null?null:pgId(input.ticket_id);
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:'warranty.create',branchId:target,operation:'warranty_claim.create',key,payload},async scope=>{
   const parent=await this.warranty(id,target,true),today=new Date().toISOString().slice(0,10);
   if(parent.deleted_at||parent.status!=='active'||warrantyDate(parent.end_date)<today||parent.start_date!=null&&warrantyDate(parent.start_date)>today)throw new HttpError(409,'این گارانتی پوشش معتبر و فعال ندارد.');
   if(ticket!=null&&!(await this.db.query(`SELECT id FROM ${this.q('repair_tickets')} WHERE id=$1 AND customer_id=$2 AND branch_id=$3 FOR SHARE`,[ticket,parent.customer_id,target])).rowCount)throw new HttpError(400,'پذیرش درخواست باید متعلق به مشتری و شعبهٔ گارانتی باشد.');
   await this.actor(scope.session.user.id);
   const row=(await this.db.query(`INSERT INTO ${this.q('warranty_claims')}(warranty_id,ticket_id,reason,cost,user_id) VALUES($1,$2,$3,$4,$5) RETURNING id`,[id,ticket,reason,cost,scope.session.user.id])).rows[0];return {id:safePostgresInteger(row.id)};
  });
 }
 async changeClaim(token:string|undefined,branch:number|null,payload:unknown,key:string|null,remove=false){
  const input=pgRecord(payload),id=pgId(input.claim_id),scope=await requirePostgresIdentity(this.db,this.schema,token,'warranty.manage',branch);
  const claim=(await this.db.query(`SELECT warranty_id FROM ${this.q('warranty_claims')} WHERE id=$1`,[id])).rows[0];if(!claim)throw new HttpError(404,'درخواست یافت نشد.');
  const warranty=pgId(claim.warranty_id),target=await this.target(token,scope.branchId,warranty,'warranty.manage');
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:'warranty.manage',branchId:target,operation:remove?'warranty_claim.delete':'warranty_claim.update',key,payload},async scope=>{
   // All claim commands lock the parent first, serializing claim creation with archival.
   const parent=await this.warranty(warranty,target,true),row=(await this.db.query(`SELECT * FROM ${this.q('warranty_claims')} WHERE id=$1 AND warranty_id=$2 FOR UPDATE`,[id,warranty])).rows[0];
   if(!row)throw new HttpError(404,'درخواست یافت نشد.');const version=safePostgresInteger(row.version);
   if(!Number.isSafeInteger(input.version)||input.version!==version)throw new HttpError(409,'درخواست تغییر کرده است؛ صفحه را تازه کنید.');
   const restore=input.action==='restore';if(parent.deleted_at)throw new HttpError(409,'ابتدا گارانتی را بازیابی کنید.');if(row.deleted_at&&!restore)throw new HttpError(409,'درخواست حذف شده است.');
   for(const field of ['warranty_id','ticket_id','user_id'])if(Object.hasOwn(input,field)&&input[field]!==warrantyRow(row)[field])throw new HttpError(400,'اسناد اصلی درخواست قابل تغییر نیستند.');
   await this.actor(scope.session.user.id);
   if(remove)await this.db.query(`UPDATE ${this.q('warranty_claims')} SET deleted_at=$1,deleted_by=$2,deletion_reason=$3,version=version+1 WHERE id=$4`,[new Date().toISOString(),scope.session.user.id,warrantyText(input.reason,'دلیل حذف',1000,true),id]);
   else if(restore){if(!row.deleted_at)throw new HttpError(409,'درخواست حذف نشده است.');await this.db.query(`UPDATE ${this.q('warranty_claims')} SET deleted_at=NULL,deleted_by=NULL,deletion_reason=NULL,version=version+1 WHERE id=$1`,[id]);}
   else{
    const status=String(input.status??row.status),resolution=warrantyText(Object.hasOwn(input,'resolution')?input.resolution:row.resolution,'نتیجه رسیدگی');
    if(!['open','investigating','resolved','rejected'].includes(status))throw new HttpError(400,'وضعیت معتبر نیست.');if(['resolved','rejected'].includes(status)&&!resolution)throw new HttpError(400,'برای بستن درخواست، نتیجهٔ رسیدگی را بنویسید.');
    await this.db.query(`UPDATE ${this.q('warranty_claims')} SET reason=$1,status=$2,resolution=$3,cost=$4,version=version+1 WHERE id=$5`,[warrantyText(input.reason??row.reason,'دلیل درخواست',4000,true),status,resolution,pgMoney(input.cost??row.cost),id]);
   }
   return {ok:true,version:version+1};
  });
 }
}
