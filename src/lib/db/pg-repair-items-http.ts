import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {pgId} from './pg-customer-finance';
import {mutatePostgresRepairItems} from './pg-repair-items';
export async function postgresRepairItemsHttp(req:NextRequest,id:string,itemId?:string){try{
 const ctx=await postgresFinancialRequest(req,'repairs.parts.add'),result=await mutatePostgresRepairItems(ctx.database,ctx.schema,ctx.token,ctx.branchId,pgId(id),await readRequestJson(req),req.headers.get('idempotency-key'),itemId==null?undefined:pgId(itemId));
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
