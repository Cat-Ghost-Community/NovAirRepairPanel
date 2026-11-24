import type {NextRequest} from 'next/server';

import { validate } from '@/lib/api';

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresFailure} from '@/lib/db/pg-http';
import {PostgresDevicesRepository} from '@/lib/db/pg-operational-profiles';
import {updatePostgresDevice} from '@/lib/db/pg-device-profile';
import {readRequestJson} from '@/lib/request-json';

export async function GET(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 try{
  const id=validate.id((await params).id);
  {
   const {database,schema,token,branchId}=await postgresFinancialRequest(req,'devices.view');
   const result=await new PostgresDevicesRepository(database,schema).detail(token,branchId,id);
   return Response.json({device:result.device,catalog:result.catalog},{headers:{'Cache-Control':'no-store'}});
  }

}catch(error){return (postgresFailure(error));}
}
export async function POST(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 try{
  const id=validate.id((await params).id);
  {
   const {database,schema,token,branchId}=await postgresFinancialRequest(req,'devices.edit');
   return Response.json(await updatePostgresDevice(database,schema,token,branchId,id,await readRequestJson(req),req.headers.get('idempotency-key')));
  }

}catch(error){return (postgresFailure(error));}
}
