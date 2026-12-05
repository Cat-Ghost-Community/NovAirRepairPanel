import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {pgId} from './pg-customer-finance';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresTeam} from './pg-team';
import {sectionBlocked} from '../page-permissions';
import {HttpError} from '../http-error';

export async function postgresTeamHttp(req:NextRequest,id?:number,permissions=false){
 try{
  const write=!['GET','HEAD'].includes(req.method),ctx=await postgresFinancialRequest(req,permissions?write?'team.manage':'team.view':write?'settings.edit':undefined),{database,schema,token,branchId}=ctx,team=new PostgresTeam(database,schema),key=req.headers.get('idempotency-key');
  if(write&&sectionBlocked(ctx.permissions,'/team'))throw new HttpError(403,'دسترسی به این بخش بسته است.');
  const result=permissions?write?await team.setPermissions(token,await readRequestJson(req),key):await team.permissions(token,branchId,req.nextUrl.searchParams.has('user_id')?pgId(req.nextUrl.searchParams.get('user_id')):undefined):!write?await team.choices(token,branchId,req.nextUrl.searchParams.get('role')??undefined):id==null?await team.create(token,await readRequestJson(req),key):await team.patch(token,id,await readRequestJson(req),key);
  return Response.json(result,{status:req.method==='POST'?201:200,headers:{'Cache-Control':'no-store'}});
 }catch(error){return postgresFailure(error);}
}
