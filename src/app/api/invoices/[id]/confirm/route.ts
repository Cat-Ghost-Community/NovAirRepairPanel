
import {postgresCustomerFinanceHttp} from '@/lib/db/pg-customer-finance-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** ثبت نهایی فاکتور: انبار + پرداخت‌های اولیه + وضعیت (ضدتکرار وضعیت‌محور) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresCustomerFinanceHttp(req,'confirm',Number((await params).id));

}
