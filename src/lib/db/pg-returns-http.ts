import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresPhysicalReturns} from './pg-physical-returns';
import {PostgresReturnReads} from './pg-return-reads';

export async function postgresReturnsHttp(req:NextRequest){try{
 const {database,schema,token,branchId}=await postgresFinancialRequest(req,req.method==='POST'?undefined:'invoices.view');
 const result=req.method==='POST'?await new PostgresPhysicalReturns(database,schema).command(token,branchId,await readRequestJson(req),req.headers.get('idempotency-key')):await new PostgresReturnReads(database,schema).read(token,branchId,req.nextUrl.searchParams);
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
