import { NextRequest } from "next/server";

import {postgresInvoiceEditHttp} from '@/lib/db/pg-invoice-edit-http';

export const dynamic = "force-dynamic";

/** ویرایش پیش‌نویس فاکتور — فقط تا قبل از ثبت نهایی */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresInvoiceEditHttp(req,(await params).id);

}
