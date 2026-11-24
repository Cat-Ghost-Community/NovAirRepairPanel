import { NextRequest } from "next/server";

import {postgresIranReportsHttp} from '@/lib/db/pg-iran-reports-http';

export const dynamic = "force-dynamic";

/**
 * گزارش‌های حسابداری ایرانی:
 * ?type=ar_ap  → بدهکاران و بستانکاران
 * ?type=journal&days=N → دفتر روزنامه (اسناد دریافت/پرداخت/خرید/فروش)
 * ?type=pl&days=N → سود و زیان تفکیکی (اجرت‌ها، قطعات، فروش، هزینه‌ها)
 * ?type=stock_value → موجودی ریالی انبار
 */
export async function GET(req: NextRequest) {
  return postgresIranReportsHttp(req);

}
