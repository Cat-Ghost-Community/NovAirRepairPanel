import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresServiceCredits} from './pg-service-credits';

export async function postgresServiceCreditsHttp(req:NextRequest){try{
 const {database,schema,token,branchId}=await postgresFinancialRequest(req,req.method==='POST'?'finance.manage':'finance.view'),repo=new PostgresServiceCredits(database,schema);
 const result=req.method==='POST'?await repo.command(token,branchId,await readRequestJson(req),req.headers.get('idempotency-key')):await repo.read(token,branchId,Object.fromEntries(req.nextUrl.searchParams));
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
