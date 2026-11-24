import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresSettings} from './pg-settings';
export async function postgresSettingsHttp(req:NextRequest,flags=false){
 try{const ctx=await postgresFinancialRequest(req,flags?req.method==='POST'?'team.manage':undefined:'settings.edit'),repo=new PostgresSettings(ctx.database,ctx.schema);return Response.json(req.method==='POST'?await repo.save(ctx.token,await readRequestJson(req),req.headers.get('idempotency-key'),flags):await repo.flags(ctx.token),{headers:{'Cache-Control':'no-store'}});}catch(error){return postgresFailure(error);}
}
