import type {NextRequest} from 'next/server';
import {HttpError} from '../http-error';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {pgId} from './pg-customer-finance';
import {postgresRepairAccess} from './pg-repair-workflow';
import {REPAIR_UPLOAD_MAX,preparePostgresAttachment,registerPostgresAttachment} from './pg-repair-attachments';
import {operationKey} from '../operation-identity';

export async function postgresRepairAttachmentHttp(req:NextRequest,id:string){try{
 const ctx=await postgresFinancialRequest(req,'repairs.edit'),ticket=pgId(id);
 operationKey(req.headers.get('idempotency-key'));
 await postgresRepairAccess(ctx.database,ctx.schema,ctx.token,ctx.branchId,ticket,{permission:'repairs.edit'});
 const limit=REPAIR_UPLOAD_MAX+65536,type=req.headers.get('content-type')??'';
 if(!type.startsWith('multipart/form-data;'))throw new HttpError(400,'فرم بارگذاری فایل معتبر نیست.');
 if(Number(req.headers.get('content-length')??0)>limit)throw new HttpError(413,'حجم بارگذاری بیش از حد مجاز است.');
 if(!req.body)throw new HttpError(400,'فایلی ارسال نشده است.');
 const reader=req.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>limit){await reader.cancel();throw new HttpError(413,'حجم بارگذاری بیش از حد مجاز است.');}chunks.push(part.value);}}finally{reader.releaseLock();}
 let form:FormData;try{form=await new Response(Buffer.concat(chunks),{headers:{'Content-Type':type}}).formData();}catch{throw new HttpError(400,'فرم بارگذاری فایل معتبر نیست.');}
 const file=form.get('file');if(!(file instanceof File)||form.getAll('file').length!==1)throw new HttpError(400,'یک فایل معتبر ارسال کنید.');
 const object=await preparePostgresAttachment(Buffer.from(await file.arrayBuffer()),file.type);
 const result=await registerPostgresAttachment(ctx.database,ctx.schema,ctx.token,ctx.branchId,ticket,{filename:file.name,phase:form.get('phase')??'document',mime:file.type},object,req.headers.get('idempotency-key'));
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
