
import {postgresInvoiceSourceHttp} from '@/lib/db/pg-invoice-source-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * پیش‌نمایش فاکتور تعمیر برای فرم: مشخصات دستگاه/مشتری + اقلام ثبت‌شدهٔ پذیرش (اسنپ‌شات).
 * اقلام فقط برای پیش‌پرکردن است؛ ویرایش آن‌ها در فاکتور، رکورد پذیرش را تغییر نمی‌دهد.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 return postgresInvoiceSourceHttp(req,(await params).id,'repair');

}
