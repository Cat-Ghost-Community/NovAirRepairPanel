import type {NextRequest} from 'next/server';
import { ok, fail } from '@/lib/api';

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {readPostgresDeviceCatalog,savePostgresDeviceCatalog} from '@/lib/db/pg-device-catalog';
import {isSameOriginMutation} from '@/lib/request-security';
import {HttpError} from '@/lib/http-error';
import {readRequestJson} from '@/lib/request-json';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){try{
 {const ctx=await postgresFinancialRequest(req,undefined);return Response.json(await readPostgresDeviceCatalog(ctx.database,ctx.schema),{headers:{'Cache-Control':'no-store'}});}

}catch(error){return fail(error);}}
export async function PUT(req:NextRequest){try{
 if(!isSameOriginMutation(req))throw new HttpError(403,'منبع درخواست مجاز نیست.');
 {const ctx=await postgresFinancialRequest(req,'settings.edit');return ok(await savePostgresDeviceCatalog(ctx.database,ctx.schema,ctx.token,await readRequestJson(req)));}

}catch(error){return fail(error);}}
