import type {NextRequest} from 'next/server';

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresFailure} from '@/lib/db/pg-http';
import {claimPostgresNotifications} from '@/lib/db/pg-notification-delivery';
import {readRequestJson} from '@/lib/request-json';
import {HttpError} from '@/lib/http-error';

export async function POST(req:NextRequest){
 try{
  {
   const {database,schema,token,branchId}=await postgresFinancialRequest(req,undefined);
   const body=await readRequestJson(req);
   if(typeof body.client_id!=='string'||!Array.isArray(body.acknowledged))throw new HttpError(400,'درخواست دریافت اعلان معتبر نیست.');
   return Response.json({notifications:await claimPostgresNotifications(database,schema,token,branchId,body.client_id,body.acknowledged)},{headers:{'Cache-Control':'no-store'}});
  }

}catch(error){return (postgresFailure(error));}
}
