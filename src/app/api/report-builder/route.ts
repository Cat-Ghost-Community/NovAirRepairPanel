
import {postgresReportBuilderHttp} from '@/lib/db/pg-report-builder-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * گزارش‌ساز سفارشی — منابع داده امن (whitelist) با ستون‌ها، فیلتر و مرتب‌سازی.
 * SQL از پیش تعریف‌شده برای هر منبع؛ ورودی کاربر فقط پارامتر است (بدون SQL injection).
 */

const DATE_FROM = "2020-01-01";
const DATE_TO = "2099-12-31";
const SOURCE_BRANCH:Record<string,string>={repairs:"t.branch_id",invoices:"i.branch_id",sales:"sa.branch_id",payments:"p.branch_id",customers:"c.branch_id"};

export async function GET(req: NextRequest) {
  return postgresReportBuilderHttp(req);

}

/** اجرای گزارش: { source, from, to, sort, desc, filters: {key: value}, cols: [کلیدهای انتخابی] } */
export async function POST(req: NextRequest) {
  return postgresReportBuilderHttp(req);

}

/** ذخیره گزارش سفارشی */
export async function PUT(req: NextRequest) {
  return postgresReportBuilderHttp(req);

}

export async function DELETE(req: NextRequest) {
  return postgresReportBuilderHttp(req);

}
