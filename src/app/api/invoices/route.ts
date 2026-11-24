import {postgresInvoiceEditHttp} from '@/lib/db/pg-invoice-edit-http';

import {postgresCustomerFinanceHttp} from '@/lib/db/pg-customer-finance-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** فهرست فاکتورها — نوع/وضعیت/جست‌وجو/بازهٔ تاریخ/طرف حساب */
export async function GET(req: NextRequest) {
  return postgresCustomerFinanceHttp(req,'invoices');

}

/** صدور فاکتور (خرید/فروش/تعمیر) — پیش‌نویس یا ثبت نهایی، ضدتکرار با client_key */
export async function POST(req: NextRequest) {
  return postgresCustomerFinanceHttp(req,'invoices');

}

/** ویرایش فاکتور — فعلاً موعد تسویه */
export async function PATCH(req: NextRequest) {
  return postgresInvoiceEditHttp(req);

}
