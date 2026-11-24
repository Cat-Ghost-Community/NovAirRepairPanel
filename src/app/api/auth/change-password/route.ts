import { NextRequest, NextResponse } from "next/server";

import { HttpError } from "@/lib/api";
import { sessionCookie } from "@/lib/auth";

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {changePostgresPassword} from '@/lib/db/pg-app-auth';
import {postgresFailure} from '@/lib/db/pg-http';
import {isSameOriginMutation} from '@/lib/request-security';
import {readRequestJson} from '@/lib/request-json';

export const dynamic = "force-dynamic";

/** تغییر رمز عبور توسط خود کاربر — نیازمند رمز فعلی */
export async function POST(req: NextRequest) {
  try{
    if(!isSameOriginMutation(req))throw new HttpError(403,'درخواست از منبع غیرمجاز رد شد.');
    const body=await readRequestJson(req),{database,schema}=await readyApplicationPostgres();const token=await changePostgresPassword(database,schema,req.cookies.get('repaid_session')?.value,body.current_password,body.new_password);
    const response=NextResponse.json({ok:true});response.cookies.set(sessionCookie(token));return response;
  }catch(error){return postgresFailure(error);}

}
