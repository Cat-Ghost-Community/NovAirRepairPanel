
import {postgresSupplierListHttp} from '@/lib/db/pg-supplier-list-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** خروجی اکسل لیست خرید یک تأمین‌کننده — برای فرستادن سفارش به تأمین‌کننده */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 return postgresSupplierListHttp(req,(await params).id,'excel');

}
