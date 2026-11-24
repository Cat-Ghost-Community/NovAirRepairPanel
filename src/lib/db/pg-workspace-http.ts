import type {NextRequest} from 'next/server';
import {HttpError} from '../http-error';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {postgresWorkspaceData,writePostgresWorkspace} from './pg-workspace';

export async function postgresWorkspaceHttp(req:NextRequest){
 try{
  const {database,schema,token,branchId}=await postgresFinancialRequest(req,'dashboard.view');
  if(req.method==='GET'||req.method==='HEAD')return Response.json(await postgresWorkspaceData(database,schema,token,branchId,Object.fromEntries(req.nextUrl.searchParams)),{headers:{'Cache-Control':'no-store'}});
  if(req.method!=='POST')throw new HttpError(405,'روش درخواست معتبر نیست.');
  return Response.json(await writePostgresWorkspace(database,schema,token,await readRequestJson(req),req.headers.get('idempotency-key')),{headers:{'Cache-Control':'no-store'}});
 }catch(error){return postgresFailure(error);}
}
