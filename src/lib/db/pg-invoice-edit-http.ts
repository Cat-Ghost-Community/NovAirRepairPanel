import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {pgId,updatePostgresDraftInvoice,updatePostgresInvoiceDueDate} from './pg-customer-finance';
export async function postgresInvoiceEditHttp(req:NextRequest,id?:string){
 try{
  const ctx=await postgresFinancialRequest(req,id?undefined:'invoices.edit'),body=await readRequestJson(req),key=req.headers.get('idempotency-key');
  return Response.json(id?await updatePostgresDraftInvoice(ctx.database,ctx.schema,ctx.token,ctx.branchId,pgId(id),body,key):await updatePostgresInvoiceDueDate(ctx.database,ctx.schema,ctx.token,ctx.branchId,body,key),{headers:{'Cache-Control':'no-store'}});
 }catch(error){return postgresFailure(error);}
}
