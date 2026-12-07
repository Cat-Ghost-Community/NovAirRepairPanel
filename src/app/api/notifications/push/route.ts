import type {NextRequest} from 'next/server';
import {readRequestJson} from '@/lib/request-json';
import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresFailure} from '@/lib/db/pg-http';
import {configureNotificationPush,notificationPushKeys} from '@/lib/db/pg-notification-push';
import {externalWebPushEnabled} from '@/lib/network-policy';
import {HttpError} from '@/lib/http-error';

export async function GET(req:NextRequest){
 try{
  await postgresFinancialRequest(req,undefined);
  return Response.json({publicKey:externalWebPushEnabled()?notificationPushKeys().publicKey:null},{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return postgresFailure(error);}
}
export async function POST(req:NextRequest){
 try{
  const {database,schema,token}=await postgresFinancialRequest(req,undefined);
  const body=await readRequestJson(req);
  if(body.action==='subscribe'&&!externalWebPushEnabled())throw new HttpError(409,'ارسال اعلان با پنل بسته در این استقرار فعال نیست.');
  return Response.json(await configureNotificationPush(database,schema,token,body),{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return postgresFailure(error);}
}
