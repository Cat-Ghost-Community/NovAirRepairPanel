import type {NextRequest} from 'next/server';
import {createHash} from 'node:crypto';
import * as XLSX from 'xlsx';
import {HttpError} from '../http-error';
import {operationKey} from '../operation-identity';
import {INVENTORY_EXCEL_MAX_BYTES,parseInventorySpreadsheet} from '../inventory-excel';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {postgresRelation} from './postgres-auth';
import {PostgresInventoryExcel} from './pg-inventory-excel';

async function fileFromRequest(req:NextRequest){
 if(!req.body)throw new HttpError(400,'فایل اکسل انتخاب نشده است.');const reader=req.body.getReader(),chunks:Uint8Array[]=[];let bytes=0;
 try{for(;;){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.byteLength;if(bytes>INVENTORY_EXCEL_MAX_BYTES+65536){await reader.cancel();throw new HttpError(413,'حجم درخواست اکسل بیش از حد مجاز است.');}chunks.push(chunk.value);}}finally{reader.releaseLock();}
 let form:FormData;try{form=await new Response(Buffer.concat(chunks),{headers:{'content-type':req.headers.get('content-type')??''}}).formData();}catch{throw new HttpError(400,'ساختار بارگذاری فایل اکسل معتبر نیست.');}const file=form.get('file');if(!(file instanceof File)||file.size>INVENTORY_EXCEL_MAX_BYTES)throw new HttpError(400,'فایل اکسل معتبر با حجم حداکثر ده مگابایت انتخاب کنید.');return Buffer.from(await file.arrayBuffer());
}
export async function postgresInventoryExcelHttp(req:NextRequest){
 try{
  const ctx=await postgresFinancialRequest(req,req.method==='POST'?'inventory.edit':'inventory.view'),repo=new PostgresInventoryExcel(ctx.database,ctx.schema);
  if(req.method==='POST'){const key=operationKey(req.headers.get('idempotency-key')),bytes=await fileFromRequest(req),rows=parseInventorySpreadsheet(bytes);return Response.json(await repo.import(ctx.token,ctx.branchId,rows,{sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length},key),{headers:{'Cache-Control':'no-store'}});}
  const data=await repo.export(ctx.token,ctx.branchId),rows=data.rows.map(row=>({'شناسه':row.id,'بارکد':row.barcode,'نام کالا':row.name,'گروه':row.category,'واحد':row.unit,'قیمت خرید':row.purchase_price,'قیمت فروش':row.price,'حداقل موجودی':row.min_stock,'موجودی':row.stock})),workbook=XLSX.utils.book_new();XLSX.utils.book_append_sheet(workbook,XLSX.utils.json_to_sheet(rows),'کالاها');const bytes=XLSX.write(workbook,{type:'buffer',bookType:'xlsx'}) as Buffer;
  await ctx.database.query(`INSERT INTO ${postgresRelation(ctx.schema,'audit_logs')}(user_id,action,entity,"after",branch_id) VALUES($1,'export','parts',$2,$3)`,[data.actorId,JSON.stringify({count:rows.length}),data.branchId]);
  return new Response(new Uint8Array(bytes),{headers:{'Cache-Control':'no-store','Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="parts-${new Date().toISOString().slice(0,10)}.xlsx"`}});
 }catch(error){return postgresFailure(error);}
}
