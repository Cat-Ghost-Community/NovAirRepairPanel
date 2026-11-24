import { NextRequest } from "next/server";

import {postgresDailyReportsHttp} from '@/lib/db/pg-daily-reports-http';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** GET — گزارش‌های یک کارمند در یک بازه + آمار ماه */
export async function GET(req: NextRequest) {
  return postgresDailyReportsHttp(req);

}

/** POST — ثبت/به‌روزرسانی گزارش روز (ذخیرهٔ پیش‌نویس یا ثبت نهایی) */
export async function POST(req: NextRequest) {
  return postgresDailyReportsHttp(req);

}
