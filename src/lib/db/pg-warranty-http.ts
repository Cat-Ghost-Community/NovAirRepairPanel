import type {NextRequest} from 'next/server';
import {HttpError} from '../http-error';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresWarranties} from './pg-warranty';

export async function postgresWarrantyHttp(req:NextRequest,claim=false){
 try{
  const write=!['GET','HEAD'].includes(req.method),permission=write?req.method==='POST'?'warranty.create':'warranty.manage':'warranty.view';
  const {database,schema,token,branchId}=await postgresFinancialRequest(req,permission),repository=new PostgresWarranties(database,schema),key=req.headers.get('idempotency-key');
  let result:unknown;
  if(!write&&!claim){const query=req.nextUrl.searchParams;result=await repository.list(token,branchId,{status:query.get('status')??'',archived:query.get('archived')==='1',q:query.get('q')??'',page:Number(query.get('page')??1),perPage:Number(query.get('perPage')??200)});}
  else if(req.method==='POST')result=claim?await repository.createClaim(token,branchId,await readRequestJson(req),key):await repository.create(token,branchId,await readRequestJson(req),key);
  else if(['PATCH','DELETE'].includes(req.method))result=claim?await repository.changeClaim(token,branchId,await readRequestJson(req),key,req.method==='DELETE'):await repository.change(token,branchId,await readRequestJson(req),key,req.method==='DELETE');
  else throw new HttpError(405,'روش درخواست معتبر نیست.');
  return Response.json(result,{headers:{'Cache-Control':'no-store'}});
 }catch(error){return postgresFailure(error);}
}
