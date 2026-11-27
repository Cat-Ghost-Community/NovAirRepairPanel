import type {NextRequest} from 'next/server';
import {HttpError} from '@/lib/http-error';
import {readRequestJson} from '@/lib/request-json';
import {configureAccountTotp} from '@/lib/db/pg-account-totp';
import {postgresSessionDigest} from '@/lib/db/pg-app-auth';
import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresFailure} from '@/lib/db/pg-http';
import {postgresRelation} from '@/lib/db/postgres-auth';

export async function GET(req:NextRequest){
 try{
  const {database,schema,scope}=await postgresFinancialRequest(req,undefined);
  const enabled=Boolean((await database.query(`SELECT 1 FROM ${postgresRelation(schema,'account_totp')} WHERE user_id=$1 AND enrolled_at IS NOT NULL`,[scope.session.user.id])).rowCount);
  return Response.json({enabled},{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return postgresFailure(error);}
}

export async function POST(req:NextRequest){
 try{
  const {database,schema,token,scope}=await postgresFinancialRequest(req,undefined);
  const user=scope.session.user;
  if(!['owner','admin'].includes(user.role))throw new HttpError(403,'راه‌اندازی تأیید دومرحله‌ای برای مدیران ارشد است.');
  const result=await configureAccountTotp(database,schema,user.id,postgresSessionDigest(token),await readRequestJson(req));
  return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return postgresFailure(error);}
}
