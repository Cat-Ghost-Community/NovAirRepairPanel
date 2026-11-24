import { NextRequest } from "next/server";

import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {postgresPurchasePreview} from '@/lib/db/pg-purchasing';
import {postgresFailure} from '@/lib/db/pg-http';

export const dynamic = "force-dynamic";

/** پیش‌نمایش سفارش خرید برای «فاکتور خرید» — اقلام با مقدار دریافت‌شده و بهای واحد */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  {
    try{const {database,schema,token,branchId}=await postgresFinancialRequest(req,'purchasing.manage');const {id}=await params;return Response.json(await postgresPurchasePreview(database,schema,token,branchId,Number(id)),{headers:{'Cache-Control':'no-store'}});}catch(error){return postgresFailure(error);}
  }

}
