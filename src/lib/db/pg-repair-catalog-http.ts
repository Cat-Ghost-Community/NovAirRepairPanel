import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {pgId} from './pg-customer-finance';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresRepairCatalog,type RepairCatalog} from './pg-repair-catalog';
export async function postgresRepairCatalogHttp(req:NextRequest,kind:RepairCatalog,id?:number){
 try{
  const write=!['GET','HEAD'].includes(req.method),{database,schema,token}=await postgresFinancialRequest(req,write?'settings.edit':kind==='services'?'settings.view':'repairs.view'),repo=new PostgresRepairCatalog(database,schema);
  const body=write?req.method==='DELETE'&&kind!=='services'?{id:id??pgId(req.nextUrl.searchParams.get('id'))}:await readRequestJson(req):undefined;
  return Response.json(write?await repo.mutate(token,kind,req.method as 'POST'|'PATCH'|'DELETE',body,req.headers.get('idempotency-key'),id):await repo.list(token,kind,req.nextUrl.searchParams),{headers:{'Cache-Control':'no-store'}});
 }catch(error){return postgresFailure(error);}
}
