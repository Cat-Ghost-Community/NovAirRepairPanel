import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {pgDay,pgId} from './pg-customer-finance';
import {PostgresPayroll} from './pg-payroll';
import {PostgresCommissionCorrections} from './pg-commission-corrections';
export async function postgresPayrollHttp(req:NextRequest,correction=false){try{
 const write=req.method==='POST',ctx=await postgresFinancialRequest(req,write?undefined:'finance.view'),repo=new PostgresPayroll(ctx.database,ctx.schema),corrections=new PostgresCommissionCorrections(ctx.database,ctx.schema),sp=req.nextUrl.searchParams,key=req.headers.get('idempotency-key');let result:unknown;
 if(write)result=correction?await corrections.mutate(ctx.token,ctx.branchId,await readRequestJson(req),key):await repo.mutate(ctx.token,ctx.branchId,await readRequestJson(req),key);
 else if(correction){const view=await corrections.list(ctx.token,ctx.branchId,pgId(sp.get('run_id')),Number(sp.get('page')??1));result={run:view.run,position:view.position,operations:view.operations,hasMore:view.hasMore,page:view.page,actor_id:view.actor_id};}
 else if(sp.has('user_id'))result=await repo.report(ctx.token,ctx.branchId,pgId(sp.get('user_id')),pgDay(sp.get('from')??new Date(Date.now()-30*86400000).toISOString().slice(0,10)),pgDay(sp.get('to')??new Date().toISOString().slice(0,10)));
 else{const view=await repo.list(ctx.token,ctx.branchId,{after:sp.get('after')??undefined});result={staff:view.staff.slice(0,200),next:view.staff.length>200?view.staff[199].id:null};}
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
