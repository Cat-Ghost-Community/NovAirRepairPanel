import { NextRequest } from "next/server";

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresFinancialConfig} from '@/lib/db/pg-financial-config';
import {postgresFailure} from '@/lib/db/pg-http';

export const dynamic = "force-dynamic";

/** تنظیمات مؤثر مالی برای فرم فاکتور — کلاینت فقط برای «نمایش» از همین فرمول استفاده می‌کند */
export async function GET(req: NextRequest) {
  {
    try{const {database,schema,token,branchId}=await postgresFinancialRequest(req,undefined);return Response.json(await postgresFinancialConfig(database,schema,token,branchId),{headers:{'Cache-Control':'no-store'}});}catch(error){return postgresFailure(error);}
  }

}
