import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresInventoryTools} from './pg-inventory-tools';
export async function postgresInventoryToolsHttp(req:NextRequest){try{const ctx=await postgresFinancialRequest(req,'inventory.edit');return Response.json(await new PostgresInventoryTools(ctx.database,ctx.schema).run(ctx.token,ctx.branchId,await readRequestJson(req),req.headers.get('idempotency-key')),{headers:{'Cache-Control':'no-store'}});}catch(error){return postgresFailure(error);}}
