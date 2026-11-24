import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {requestPostgresRepairTransfer,replyPostgresRepairTransfer,readPostgresRepairTransfers} from './pg-repair-transfers';

export async function postgresRepairTransfersHttp(req:NextRequest){try{
 const write=req.method==='POST'||req.method==='PATCH',{database,schema,token,branchId}=await postgresFinancialRequest(req,write?'repairs.edit':'repairs.view');
 const result=req.method==='POST'?await requestPostgresRepairTransfer(database,schema,token,branchId,await readRequestJson(req),req.headers.get('idempotency-key')):req.method==='PATCH'?await replyPostgresRepairTransfer(database,schema,token,branchId,await readRequestJson(req),req.headers.get('idempotency-key')):await readPostgresRepairTransfers(database,schema,token,branchId,Number(req.nextUrl.searchParams.get('before')??0));
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
