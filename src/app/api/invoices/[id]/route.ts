
import {postgresCustomerFinanceHttp} from '@/lib/db/pg-customer-finance-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** جزئیات کامل فاکتور: اقلام، پرداخت‌ها، چک‌ها، طرف حساب */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresCustomerFinanceHttp(req,'invoice',Number((await params).id));

}
