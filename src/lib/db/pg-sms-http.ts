import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {HttpError} from '../http-error';
import {SmsGatewayError} from '../sms-provider';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresSms} from './pg-sms';

export async function postgresSmsHttp(req:NextRequest,kind:'templates'|'queue'|'dispatch'|'account',id?:number){
 try{
  const write=!['GET','HEAD'].includes(req.method),permission=kind==='account'?'settings.edit':kind==='templates'?write?'communication.manage':'communication.view':write?'communication.send':'communication.view',ctx=await postgresFinancialRequest(req,permission),repo=new PostgresSms(ctx.database,ctx.schema),key=req.headers.get('idempotency-key');
  const recipients=req.nextUrl.searchParams.get('recipient_query');
  if(!write&&kind==='templates'&&recipients!=null)return Response.json(await repo.recipients(ctx.token,ctx.branchId,recipients),{headers:{'Cache-Control':'private, no-store'}});
  const result=kind==='account'?await repo.account(ctx.token):kind==='templates'?write?await repo.configure(ctx.token,await readRequestJson(req),key,id):await repo.configuration(ctx.token,ctx.branchId):kind==='queue'?await repo.queue(ctx.token,ctx.branchId,await readRequestJson(req),key):write?await repo.action(ctx.token,ctx.branchId,await readRequestJson(req),key):await repo.list(ctx.token,ctx.branchId,req.nextUrl.searchParams.get('status')??'');
  return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return postgresFailure(error instanceof SmsGatewayError?new HttpError(502,error.message):error);}
}
