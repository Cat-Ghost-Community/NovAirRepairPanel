import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {pgId} from './pg-customer-finance';
import {PostgresReportBuilder} from './pg-report-builder';
export async function postgresReportBuilderHttp(req:NextRequest){try{const ctx=await postgresFinancialRequest(req,'reports.view'),repo=new PostgresReportBuilder(ctx.database,ctx.schema),result=req.method==='GET'||req.method==='HEAD'?await repo.catalog(ctx.token,ctx.branchId):req.method==='POST'?await repo.run(ctx.token,ctx.branchId,await readRequestJson(req)):req.method==='PUT'?await repo.save(ctx.token,ctx.branchId,await readRequestJson(req),req.headers.get('idempotency-key')):await repo.remove(ctx.token,ctx.branchId,pgId(req.nextUrl.searchParams.get('id')),req.headers.get('idempotency-key'));return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});}catch(error){return postgresFailure(error);}}
