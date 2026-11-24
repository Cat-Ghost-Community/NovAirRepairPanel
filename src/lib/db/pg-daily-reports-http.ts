import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresDailyReports} from './pg-daily-reports';
export async function postgresDailyReportsHttp(req:NextRequest){try{const ctx=await postgresFinancialRequest(req,undefined),repo=new PostgresDailyReports(ctx.database,ctx.schema);return Response.json(req.method==='POST'?await repo.save(ctx.token,ctx.branchId,await readRequestJson(req),req.headers.get('idempotency-key')):await repo.get(ctx.token,ctx.branchId,req.nextUrl.searchParams),{headers:{'Cache-Control':'private, no-store'}});}catch(error){return postgresFailure(error);}}
