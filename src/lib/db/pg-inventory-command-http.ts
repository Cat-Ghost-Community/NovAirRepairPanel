import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {createPostgresPart,changePostgresPartStock} from './pg-inventory-commands';

export async function postgresInventoryCommandHttp(req:NextRequest,id?:number){
 try{
  const {database,schema,token,branchId}=await postgresFinancialRequest(req,'inventory.edit'),body=await readRequestJson(req),key=req.headers.get('idempotency-key');
  const result=id==null?await createPostgresPart(database,schema,token,branchId,body,key):await changePostgresPartStock(database,schema,token,branchId,id,body,key);
  return Response.json(result,{headers:{'Cache-Control':'no-store'}});
 }catch(error){return postgresFailure(error);}
}
