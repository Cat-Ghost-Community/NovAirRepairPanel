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
import {postgresRepairAccess} from './pg-repair-workflow';
import {postgresRelation} from './postgres-auth';
import {fetchPostalEventsWithSettings} from '../postal';

export async function postgresTrackingHttp(req:NextRequest,action:'verify'|'sign'|'request'|'postal',id?:string){try{
 if(!isSameOriginMutation(req))throw new HttpError(403,'درخواست از منبع غیرمجاز رد شد.');
 let result:unknown;
 if(action==='postal'&&['GET','HEAD'].includes(req.method)){
  const ctx=await postgresFinancialRequest(req,'repairs.view');
  const {ticket}=await postgresRepairAccess(ctx.database,ctx.schema,ctx.token,ctx.branchId,pgId(id),{permission:'repairs.view'});
  const code=ticket.postal_tracking;
  if(typeof code!=='string'||!code)throw new HttpError(404,'کد رهگیری این پذیرش ثبت نشده است.');
  const setting=(await ctx.database.query(`SELECT value FROM ${postgresRelation(ctx.schema,'settings')} WHERE key='postal_api_url'`)).rows[0];
  result={events:req.method==='HEAD'?[]:await fetchPostalEventsWithSettings(code,String(setting?.value??''))};
 }else if(action==='verify'||action==='sign'){
  const app=await readyApplicationPostgres(),body=await readRequestJson(req);
  const ip=(req.headers.get('x-forwarded-for')??'').split(',')[0].trim();
  result=action==='verify'?await new PostgresTracking(app.database,app.schema).verify(body):await new PostgresRepairDelivery(app.database,app.schema).sign(body,isIP(ip)?ip:null);
 }else{
  const ctx=await postgresFinancialRequest(req,action==='request'?'repairs.deliver':'repairs.edit'),repo=new PostgresRepairDelivery(ctx.database,ctx.schema),ticket=pgId(id);
  result=action==='request'?await repo.request(ctx.token,ctx.branchId,ticket):await repo.postal(ctx.token,ctx.branchId,ticket,await readRequestJson(req),req.headers.get('idempotency-key'));
 }
 return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
