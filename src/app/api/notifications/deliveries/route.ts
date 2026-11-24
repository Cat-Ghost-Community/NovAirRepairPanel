import type {NextRequest} from 'next/server';

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresFailure} from '@/lib/db/pg-http';
import {claimPostgresNotifications} from '@/lib/db/pg-notification-delivery';

export async function POST(req:NextRequest){
 try{
  {
   const {database,schema,token,branchId}=await postgresFinancialRequest(req,undefined);
   return Response.json({notifications:await claimPostgresNotifications(database,schema,token,branchId)},{headers:{'Cache-Control':'no-store'}});
  }

}catch(error){return (postgresFailure(error));}
}
