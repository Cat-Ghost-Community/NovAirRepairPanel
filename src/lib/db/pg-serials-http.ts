import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresSerials} from './pg-serials';
export async function postgresSerialsHttp(req:NextRequest){try{const read=['GET','HEAD'].includes(req.method),ctx=await postgresFinancialRequest(req,read?'inventory.view':'inventory.edit'),repo=new PostgresSerials(ctx.database,ctx.schema);return Response.json(read?await repo.list(ctx.token,ctx.branchId,req.nextUrl.searchParams):await repo.mutate(ctx.token,ctx.branchId,req.method as 'POST'|'PATCH',await readRequestJson(req),req.headers.get('idempotency-key')),{headers:{'Cache-Control':'no-store'}});}catch(error){return postgresFailure(error);}}
