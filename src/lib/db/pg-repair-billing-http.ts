import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {pgId} from './pg-customer-finance';
import {invoicePostgresRepair,settlePostgresRepair} from './pg-repair-billing';
export async function postgresRepairBillingHttp(req:NextRequest,id:string,settle=false){try{
 const ctx=await postgresFinancialRequest(req,settle?'repairs.edit':'invoices.create'),key=req.headers.get('idempotency-key'),result=settle?await settlePostgresRepair(ctx.database,ctx.schema,ctx.token,ctx.branchId,pgId(id),await readRequestJson(req),key):await invoicePostgresRepair(ctx.database,ctx.schema,ctx.token,ctx.branchId,pgId(id),key);
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
