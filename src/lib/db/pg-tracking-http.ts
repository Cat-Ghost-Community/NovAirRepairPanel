import type {NextRequest} from 'next/server';
import {isIP} from 'node:net';
import {HttpError} from '../http-error';
import {readRequestJson} from '../request-json';
import {isSameOriginMutation} from '../request-security';
import {readyApplicationPostgres} from './pg-application';
import {postgresFailure} from './pg-http';
import {postgresFinancialRequest} from './pg-financial-http';
import {PostgresTracking} from './pg-tracking';
import {PostgresRepairDelivery} from './pg-repair-delivery';
import {pgId} from './pg-customer-finance';

export async function postgresTrackingHttp(req:NextRequest,action:'verify'|'sign'|'request'|'postal',id?:string){try{
 if(!isSameOriginMutation(req))throw new HttpError(403,'درخواست از منبع غیرمجاز رد شد.');
 let result:unknown;
 if(action==='verify'||action==='sign'){
  const app=await readyApplicationPostgres(),body=await readRequestJson(req);
  const ip=(req.headers.get('x-forwarded-for')??'').split(',')[0].trim();
  result=action==='verify'?await new PostgresTracking(app.database,app.schema).verify(body):await new PostgresRepairDelivery(app.database,app.schema).sign(body,isIP(ip)?ip:null);
 }else{
  const ctx=await postgresFinancialRequest(req,action==='request'?'repairs.deliver':'repairs.edit'),repo=new PostgresRepairDelivery(ctx.database,ctx.schema),ticket=pgId(id);
  result=action==='request'?await repo.request(ctx.token,ctx.branchId,ticket):await repo.postal(ctx.token,ctx.branchId,ticket,await readRequestJson(req),req.headers.get('idempotency-key'));
 }
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
