import type {NextRequest} from 'next/server';
import {isIP} from 'node:net';
import {HttpError} from '../http-error';
import {isSameOriginMutation} from '../request-security';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {readyApplicationPostgres} from './pg-application';
import {postgresFailure} from './pg-http';
import {pgId} from './pg-customer-finance';
import {PostgresEstimates} from './pg-estimates';
export async function postgresEstimatesHttp(req:NextRequest,id?:string){try{
 let result:unknown;if(id!=null){const ctx=await postgresFinancialRequest(req,'estimates.create');result=await new PostgresEstimates(ctx.database,ctx.schema).create(ctx.token,ctx.branchId,pgId(id),req.body==null?{}:await readRequestJson(req),req.headers.get('idempotency-key'));}
 else{if(!isSameOriginMutation(req))throw new HttpError(403,'درخواست از منبع غیرمجاز رد شد.');const app=await readyApplicationPostgres(),ip=(req.headers.get('x-forwarded-for')??'').split(',')[0].trim();result=await new PostgresEstimates(app.database,app.schema).respond(await readRequestJson(req),isIP(ip)?ip:null,req.headers.get('user-agent'));}
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
