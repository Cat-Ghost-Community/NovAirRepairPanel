import type {DatabaseSync} from 'node:sqlite';
import type {Session} from './auth';
import {HttpError,requirePerm,validate,auditRecord} from './api';
import {assertBranchResource} from './branch-access';
import {recordBranchId} from './branch';
import {durableOperation} from './idempotency';
import {atomic} from './db/transaction';

type Input=Record<string,unknown>;
function authority(db:DatabaseSync,session:Session,permission:string){const actor=db.prepare('SELECT is_active,role,branch_id FROM users WHERE id=?').get(session.user.id);if(!actor||actor.is_active!==1||actor.role!==session.user.role||actor.branch_id!==session.user.branch_id)throw new HttpError(403,'مجوز حساب کاربری تغییر کرده است؛ دوباره وارد شوید.');requirePerm(session,permission);}
function text(value:unknown,label:string,max=4000,required=false){
 if(value!=null&&typeof value!=='string')throw new HttpError(400,label+' باید متن باشد.');
 const result=String(value??'').trim();if(result.length>max||(required&&result.length<3))throw new HttpError(400,label+' معتبر نیست.');return result||null;
}
function date(value:unknown){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value).toISOString().slice(0,10)!==value)throw new HttpError(400,'تاریخ معتبر انتخاب کنید.');return value;
}
function period(input:Input,previous?:Input){
 const start=date(input.start_date??previous?.start_date??new Date().toISOString().slice(0,10));
 let end:string;
 if(input.end_date!=null)end=date(input.end_date);
 else if(input.days!=null||!previous){const days=Number(input.days??90);if(!Number.isSafeInteger(days)||days<1||days>3650)throw new HttpError(400,'مدت گارانتی باید ۱ تا ۳۶۵۰ روز باشد.');end=new Date(Date.parse(start)+days*86400000).toISOString().slice(0,10);}
 else end=date(previous.end_date);
 const days=Math.round((Date.parse(end)-Date.parse(start))/86400000);if(days<1||days>3650)throw new HttpError(400,'پایان گارانتی باید بعد از شروع و حداکثر ۳۶۵۰ روز باشد.');return {start,end,days};
}
function scoped(db:DatabaseSync,session:Session,cookie:string|undefined,table:'warranties'|'warranty_claims',id:number){
 const scope=assertBranchResource(db,session,cookie,table==='warranties'?'warranty':'claim',id);
 const row=db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);if(!row)throw new HttpError(404,'رکورد یافت نشد.');return {row,branch:scope.branch_id??recordBranchId(session,cookie)};
}
export function createWarranty(db:DatabaseSync,session:Session,cookie:string|undefined,input:Input,key:unknown){
 return atomic(db,()=>{authority(db,session,'warranty.create');
  const customer=validate.id(input.customer_id);assertBranchResource(db,session,cookie,'customer',customer);
  const kind=String(input.kind??'repair');if(!['repair','part','sale'].includes(kind))throw new HttpError(400,'نوع گارانتی معتبر نیست.');
  const sourceIds={ticket_id:input.ticket_id,invoice_id:input.invoice_id,sale_id:input.sale_id};let branch:number|null=null;
  for(const [field,resource,table] of [['ticket_id','ticket','repair_tickets'],['invoice_id','invoice','invoices'],['sale_id','sale','sales']] as const){
   if(sourceIds[field]==null||sourceIds[field]==='')continue;
   const id=validate.id(sourceIds[field]);assertBranchResource(db,session,cookie,resource,id);const source=db.prepare(`SELECT customer_id,branch_id FROM ${table} WHERE id=?`).get(id);
   if(!source||source.customer_id!==customer||(branch!=null&&source.branch_id!==branch))throw new HttpError(400,'اسناد گارانتی باید متعلق به همین مشتری و یک شعبه باشند.');branch=Number(source.branch_id);
  }
  branch??=recordBranchId(session,cookie);
  if(input.part_id!=null&&!db.prepare('SELECT id FROM parts WHERE id=? AND is_active=1').get(validate.id(input.part_id)))throw new HttpError(400,'قطعه معتبر نیست.');
  const defaultDays=input.days==null&&input.end_date==null&&input.ticket_id?Number(db.prepare('SELECT COALESCE(MAX(warranty_days),0) days FROM ticket_items WHERE ticket_id=?').get(validate.id(input.ticket_id))?.days)||90:90;
  const dates=period({...input,...(input.days==null&&input.end_date==null?{days:defaultDays}:{})}),terms=text(input.terms,'شرایط',4000),covered=text(input.covered,'پوشش'),excluded=text(input.excluded,'استثناها');
  return durableOperation(db,{actorId:session.user.id,branchId:branch,operation:'warranty.create',key,payload:input},()=>{
   const id=Number(db.prepare('INSERT INTO warranties(kind,ticket_id,invoice_id,sale_id,part_id,customer_id,start_date,end_date,days,terms,covered,excluded,branch_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(kind,...Object.values(sourceIds).map(value=>value==null||value===''?null:validate.id(value)),input.part_id==null?null:validate.id(input.part_id),customer,dates.start,dates.end,dates.days,terms,covered,excluded,branch).lastInsertRowid);
   auditRecord(db,session,'create','warranty',id,null,{...input,start_date:dates.start,end_date:dates.end,branch_id:branch});return {id,end_date:dates.end};
  });
 });
}
export function changeWarranty(db:DatabaseSync,session:Session,cookie:string|undefined,input:Input,key:unknown,remove=false){
 return atomic(db,()=>{authority(db,session,'warranty.manage');
  const id=validate.id(input.id),{row,branch}=scoped(db,session,cookie,'warranties',id);
  return durableOperation(db,{actorId:session.user.id,branchId:branch,operation:remove?'warranty.delete':'warranty.update',key,payload:input},()=>{
   if(!Number.isSafeInteger(input.version)||input.version!==row.version)throw new HttpError(409,'گارانتی تغییر کرده است؛ صفحه را تازه کنید.');
   for(const field of ['customer_id','ticket_id','invoice_id','sale_id','part_id','kind'])if(Object.hasOwn(input,field)&&input[field]!==row[field])throw new HttpError(400,'مشتری و اسناد مبنای گارانتی قابل جابه‌جایی نیستند.');
   const restore=input.action==='restore';if(row.deleted_at&&!restore)throw new HttpError(409,'گارانتی حذف شده است؛ ابتدا آن را بازیابی کنید.');
   if(remove){
    const reason=text(input.reason,'دلیل حذف',1000,true);
    if(db.prepare("SELECT id FROM warranty_claims WHERE warranty_id=? AND deleted_at IS NULL AND status IN ('open','investigating') LIMIT 1").get(id))throw new HttpError(409,'ابتدا به درخواست‌های باز این گارانتی رسیدگی کنید.');
    db.prepare("UPDATE warranties SET deleted_at=datetime('now'),deleted_by=?,deletion_reason=?,version=version+1 WHERE id=? AND version=?").run(session.user.id,reason,id,Number(row.version));
   }else if(restore){
    if(!row.deleted_at)throw new HttpError(409,'گارانتی حذف نشده است.');db.prepare('UPDATE warranties SET deleted_at=NULL,deleted_by=NULL,deletion_reason=NULL,version=version+1 WHERE id=? AND version=?').run(id,Number(row.version));
   }else{
    const dates=period(input,row),status=String(input.status??row.status);if(!['active','cancelled'].includes(status))throw new HttpError(400,'وضعیت معتبر نیست.');
    db.prepare('UPDATE warranties SET start_date=?,end_date=?,days=?,terms=?,covered=?,excluded=?,status=?,version=version+1 WHERE id=? AND version=?').run(dates.start,dates.end,dates.days,text(Object.hasOwn(input,'terms')?input.terms:row.terms,'شرایط'),text(Object.hasOwn(input,'covered')?input.covered:row.covered,'پوشش'),text(Object.hasOwn(input,'excluded')?input.excluded:row.excluded,'استثناها'),status,id,Number(row.version));
   }
   const after=db.prepare('SELECT * FROM warranties WHERE id=?').get(id);auditRecord(db,session,remove?'archive':restore?'restore':'update','warranty',id,row,after);return {ok:true,version:Number(row.version)+1};
  });
 });
}
export function createWarrantyClaim(db:DatabaseSync,session:Session,cookie:string|undefined,input:Input,key:unknown){
 return atomic(db,()=>{authority(db,session,'warranty.create');
  const warrantyId=validate.id(input.warranty_id),{row,branch}=scoped(db,session,cookie,'warranties',warrantyId),today=new Date().toISOString().slice(0,10);
  const reason=text(input.reason,'دلیل درخواست',4000,true),cost=validate.amount(input.cost??0),ticket=input.ticket_id==null?null:validate.id(input.ticket_id);
  if(ticket){assertBranchResource(db,session,cookie,'ticket',ticket);const linked=db.prepare('SELECT customer_id,branch_id FROM repair_tickets WHERE id=?').get(ticket);if(linked?.customer_id!==row.customer_id||linked?.branch_id!==branch)throw new HttpError(400,'پذیرش درخواست باید متعلق به مشتری و شعبهٔ گارانتی باشد.');}
  return durableOperation(db,{actorId:session.user.id,branchId:branch,operation:'warranty_claim.create',key,payload:input},()=>{
   if(row.deleted_at||row.status!=='active'||typeof row.end_date!=='string'||date(row.end_date)<today||(row.start_date!=null&&date(row.start_date)>today))throw new HttpError(409,'این گارانتی پوشش معتبر و فعال ندارد.');
   const id=Number(db.prepare('INSERT INTO warranty_claims(warranty_id,ticket_id,reason,cost,user_id) VALUES(?,?,?,?,?)').run(warrantyId,ticket,reason,cost,session.user.id).lastInsertRowid);auditRecord(db,session,'create','warranty_claim',id,null,{...input,branch_id:branch});return {id};
  });
 });
}
export function changeWarrantyClaim(db:DatabaseSync,session:Session,cookie:string|undefined,input:Input,key:unknown,remove=false){
 return atomic(db,()=>{authority(db,session,'warranty.manage');
  const id=validate.id(input.claim_id),{row,branch}=scoped(db,session,cookie,'warranty_claims',id);
  return durableOperation(db,{actorId:session.user.id,branchId:branch,operation:remove?'warranty_claim.delete':'warranty_claim.update',key,payload:input},()=>{
   if(!Number.isSafeInteger(input.version)||input.version!==row.version)throw new HttpError(409,'درخواست تغییر کرده است؛ صفحه را تازه کنید.');
   const restore=input.action==='restore';if(row.deleted_at&&!restore)throw new HttpError(409,'درخواست حذف شده است.');
   const parent=db.prepare('SELECT deleted_at FROM warranties WHERE id=?').get(Number(row.warranty_id));if(parent?.deleted_at)throw new HttpError(409,'ابتدا گارانتی را بازیابی کنید.');
   if(remove){const reason=text(input.reason,'دلیل حذف',1000,true);db.prepare("UPDATE warranty_claims SET deleted_at=datetime('now'),deleted_by=?,deletion_reason=?,version=version+1 WHERE id=?").run(session.user.id,reason,id);}
   else if(restore){if(!row.deleted_at)throw new HttpError(409,'درخواست حذف نشده است.');db.prepare('UPDATE warranty_claims SET deleted_at=NULL,deleted_by=NULL,deletion_reason=NULL,version=version+1 WHERE id=?').run(id);}
   else{const status=String(input.status??row.status),resolution=text(Object.hasOwn(input,'resolution')?input.resolution:row.resolution,'نتیجه رسیدگی');if(!['open','investigating','resolved','rejected'].includes(status))throw new HttpError(400,'وضعیت معتبر نیست.');if(['resolved','rejected'].includes(status)&&!resolution)throw new HttpError(400,'برای بستن درخواست، نتیجهٔ رسیدگی را بنویسید.');db.prepare('UPDATE warranty_claims SET reason=?,status=?,resolution=?,cost=?,version=version+1 WHERE id=?').run(text(input.reason??row.reason,'دلیل درخواست',4000,true),status,resolution,validate.amount(input.cost??row.cost),id);}
   auditRecord(db,session,remove?'archive':restore?'restore':'update','warranty_claim',id,row,db.prepare('SELECT * FROM warranty_claims WHERE id=?').get(id));return {ok:true,version:Number(row.version)+1};
  });
 });
}
