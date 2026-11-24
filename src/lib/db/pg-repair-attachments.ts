import {HttpError} from '../http-error';
import {matchesContentType} from '../upload-content';
import {storeAttachmentObject,verifyStoredAttachment,type StoredObject} from '../attachment-storage';
import {postgresRelation} from './postgres-auth';
import {postgresRepairAccess} from './pg-repair-workflow';
import {postgresDurableOperation} from './postgres-operations';
import {pgId,pgRecord,pgText} from './pg-customer-finance';
import type {PostgresDatabase} from './postgres';

export const REPAIR_UPLOAD_MIME=['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','application/pdf'] as const;
export const REPAIR_UPLOAD_MAX=10*1024*1024;
export async function preparePostgresAttachment(bytes:Buffer,mime:string){
 if(process.env.REPAID_ATTACHMENT_STORAGE!=='filesystem'||!process.env.REPAID_OBJECT_DIR)throw new HttpError(503,'فضای خصوصی پیوست‌ها برای PostgreSQL تنظیم نشده است.');
 if(!bytes.length||bytes.length>REPAIR_UPLOAD_MAX||!REPAIR_UPLOAD_MIME.includes(mime as typeof REPAIR_UPLOAD_MIME[number])||!matchesContentType(bytes,mime))throw new HttpError(400,'نوع، محتوا یا اندازهٔ پیوست معتبر نیست.');
 const object=await storeAttachmentObject(bytes);if(!object)throw Error('Native attachment publication requires immutable object storage');return object;
}
export async function registerPostgresAttachment(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,id:number,payload:unknown,object:StoredObject,key:string|null){
 const b=pgRecord(payload),filename=pgText(b.filename,200),mime=pgText(b.mime,100),phase=pgText(b.phase??'document',40),q=(table:string)=>postgresRelation(schema,table);
 if(!filename||!mime||!phase||/[\x00-\x1f\x7f]/.test(filename)||!REPAIR_UPLOAD_MIME.includes(mime as typeof REPAIR_UPLOAD_MIME[number])||!['document','intake','before','during','after','delivery'].includes(phase)||!Number.isSafeInteger(object.size)||object.size<1||object.size>REPAIR_UPLOAD_MAX)throw new HttpError(400,'مشخصات پیوست معتبر نیست.');
 const access=await postgresRepairAccess(db,schema,token,branch,pgId(id),{permission:'repairs.edit'}),target=pgId(access.ticket.branch_id);
 await verifyStoredAttachment(object);
 return postgresDurableOperation(db,schema,token??'',{permission:'repairs.edit',branchId:target,operation:'repair.attachment',key,payload:{ticket_id:id,filename,mime,phase,...object},authorizeReplay:async()=>{await postgresRepairAccess(db,schema,token,target,id,{permission:'repairs.edit'});}},async scope=>{
  await postgresRepairAccess(db,schema,token,target,id,{permission:'repairs.edit',mutation:true,lock:true,scope});
  await db.query(`SELECT set_config('repaid.attachment_actor',$1,true)`,[String(scope.session.user.id)]);
  const row=(await db.query(`INSERT INTO ${q('repair_attachments')}(ticket_id,filename,mime,size,phase,data,uploaded_by,object_key,object_sha256,native_transaction_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,pg_current_xact_id()) RETURNING id`,[id,filename,mime,object.size,phase,Buffer.alloc(0),scope.session.user.id,object.object_key,object.object_sha256])).rows[0];
  return {ok:true,id:pgId(row.id),ticket_id:id};
 });
}
