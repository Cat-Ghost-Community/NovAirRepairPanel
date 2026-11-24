
import {postgresInvoiceSourceHttp} from '@/lib/db/pg-invoice-source-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** یک فروش صندوق با اقلام — برای پیش‌پرکردن «فاکتور رسمی از فروش» */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 return postgresInvoiceSourceHttp(req,(await params).id,'sale');

}
