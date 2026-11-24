
import {postgresCustomerFinanceHttp} from '@/lib/db/pg-customer-finance-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** لغو فاکتور — با برگشت کنترل‌شدهٔ انبار و حفظ کامل تاریخچه */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresCustomerFinanceHttp(req,'cancel',Number((await params).id));

}
