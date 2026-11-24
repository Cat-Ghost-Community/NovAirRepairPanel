import type {NextRequest} from 'next/server';
import {HttpError} from '../http-error';
import {attachmentBody} from '../attachment-storage';
import {matchesContentType} from '../upload-content';
import {decryptCredential} from '../secrets';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {pgId} from './pg-customer-finance';
import {postgresRepairReadAccess} from './pg-repair-read';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export async function postgresRepairPrivateRecord(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number,kind:'attachment'|'credential'){
 pgId(id);const q=(table:string)=>postgresRelation(schema,table);
 return db.transaction(async()=>{
  const reveal=kind==='credential';if(reveal)await requirePostgresIdentity(db,schema,token,'repairs.edit',branch,true);
  const actor=await postgresRepairReadAccess(db,schema,token,branch),params=[actor.branchId,actor.assigned,actor.session.user.id,id];
  const condition=`($1::bigint IS NULL OR t.branch_id=$1) AND (NOT $2::boolean OR t.technician_id=$3 OR t.technician2_id=$3)`;
  if(!reveal){
   const row=(await db.query(`SELECT a.filename,a.mime,a.data,a.size,a.object_key,a.object_sha256 FROM ${q('repair_attachments')} a JOIN ${q('repair_tickets')} t ON t.id=a.ticket_id WHERE ${condition} AND a.id=$4`,params)).rows[0];
   if(!row)throw new HttpError(404,'فایل یافت نشد.');if(!(row.data instanceof Uint8Array))throw new HttpError(409,'محتوای پیوست نیازمند بررسی است.');
   const size=safePostgresInteger(row.size);if(size<0||!row.object_key&&row.data.byteLength!==size)throw new HttpError(409,'اندازهٔ پیوست با سابقه تطبیق ندارد.');
   return {filename:String(row.filename),mime:String(row.mime??'application/octet-stream'),data:row.data,size,object_key:row.object_key==null?null:String(row.object_key),object_sha256:row.object_sha256==null?null:String(row.object_sha256)};
  }
  const row=(await db.query(`SELECT t.number,t.branch_id,t.security_value_enc FROM ${q('repair_tickets')} t WHERE ${condition} AND t.id=$4 FOR SHARE OF t`,params)).rows[0];if(!row?.security_value_enc)throw new HttpError(404,'اطلاعات امنیتی ذخیره نشده است.');
  if(!/^[a-f0-9]{64}$/i.test(process.env.REPAID_ENCRYPTION_KEY??''))throw new HttpError(503,'کلید رمزگذاری اصلی تنظیم نشده است.');
  const value=decryptCredential(String(row.security_value_enc));
  // Never persist plaintext credentials in audit or idempotency receipts.
  await db.query(`INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id,"after",branch_id) VALUES($1,'reveal_sensitive_credential','repair_ticket',$2,$3,$4)`,[actor.session.user.id,id,JSON.stringify({ticket:row.number,revealed_by:actor.session.user.name}),row.branch_id]);return {value};
 },{isolation:'repeatable read',readOnly:kind==='attachment'});
}

export async function postgresRepairPrivateHttp(req:NextRequest,id:string,kind:'attachment'|'credential'){
 try{
  const ctx=await postgresFinancialRequest(req,kind==='credential'?'repairs.edit':'repairs.view'),row=await postgresRepairPrivateRecord(ctx.database,ctx.schema,ctx.token,ctx.branchId,pgId(id),kind);
  if('value' in row)return Response.json(row,{headers:{'Cache-Control':'private, no-store','Pragma':'no-cache'}});
  const stored=await attachmentBody(row,req.signal),inline=(row.mime.startsWith('image/')||row.mime.startsWith('video/'))&&matchesContentType(stored.prefix,row.mime),filename=row.filename.replace(/[\r\n"\\]/g,'_');
  return new Response(stored.body,{headers:{'Content-Type':row.mime,'Content-Length':String(stored.bytes),'Content-Disposition':`${inline?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(filename)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }catch(error){return postgresFailure(error);}
}
