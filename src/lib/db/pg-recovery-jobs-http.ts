import type {NextRequest} from 'next/server';
import {readRequestJson} from '../request-json';
import {HttpError} from '../http-error';
import {postgresFinancialRequest} from './pg-financial-http';
import {postgresFailure} from './pg-http';
import {PostgresRecoveryJobs} from './pg-recovery-jobs';

export async function postgresRecoveryJobsHttp(req:NextRequest){try{
 const {database,schema,token}=await postgresFinancialRequest(req,'settings.edit'),repo=new PostgresRecoveryJobs(database,schema);
 if(req.nextUrl.searchParams.has('download'))throw new HttpError(409,'پشتیبان PostgreSQL در مخزن رمزنگاری‌شده نگهداری می‌شود؛ بازیابی از مرکز پشتیبان‌گیری انجام می‌شود.');
 const result=req.method==='POST'?await repo.request(token,await readRequestJson(req),req.headers.get('idempotency-key')):await repo.list(token,Number(req.nextUrl.searchParams.get('before')??0));
 return Response.json(result,{status:req.method==='POST'?202:200,headers:{'Cache-Control':'private, no-store'}});
}catch(error){return postgresFailure(error);}}
