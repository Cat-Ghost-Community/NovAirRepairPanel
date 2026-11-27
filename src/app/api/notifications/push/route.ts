import type {NextRequest} from 'next/server';
import {readRequestJson} from '@/lib/request-json';
import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresFailure} from '@/lib/db/pg-http';
import {configureNotificationPush,notificationPushKeys} from '@/lib/db/pg-notification-push';

export async function GET(req:NextRequest){
 try{
  await postgresFinancialRequest(req,undefined);
  return Response.json({publicKey:notificationPushKeys().publicKey},{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return postgresFailure(error);}
}
export async function POST(req:NextRequest){
 try{
  const {database,schema,token}=await postgresFinancialRequest(req,undefined);
  return Response.json(await configureNotificationPush(database,schema,token,await readRequestJson(req)),{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return postgresFailure(error);}
}
