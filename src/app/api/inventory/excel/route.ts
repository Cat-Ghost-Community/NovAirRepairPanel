import { NextRequest } from "next/server";

import {postgresInventoryExcelHttp} from '@/lib/db/pg-inventory-excel-http';

export const dynamic = "force-dynamic";

/**
 * ورود/خروجی اکسل کالاها:
 * GET  → دانلود فایل اکسل همه کالاها (قابل ویرایش برای ویرایش گروهی)
 * POST → بارگذاری فایل اکسل: به‌روزرسانی قیمت/موجودی/کمینه بر اساس id یا barcode
 */
export async function GET(req: NextRequest) {
  return postgresInventoryExcelHttp(req);

}

export async function POST(req: NextRequest) {
  return postgresInventoryExcelHttp(req);

}
