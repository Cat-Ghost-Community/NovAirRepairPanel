import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {pgId} from './pg-customer-finance';
import {PostgresManagedRepair} from './pg-managed-repair';
export async function postgresManagedRepairHttp(req:NextRequest,id:string){try{
 const ctx=await postgresFinancialRequest(req,'repairs.view'),repo=new PostgresManagedRepair(ctx.database,ctx.schema),result=req.method==='GET'?await repo.read(ctx.token,ctx.branchId,pgId(id)):await repo.action(ctx.token,ctx.branchId,pgId(id),await readRequestJson(req),req.headers.get('idempotency-key'));
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
