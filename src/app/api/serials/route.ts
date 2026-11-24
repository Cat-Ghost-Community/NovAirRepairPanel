import { NextRequest } from "next/server";

import {postgresSerialsHttp} from '@/lib/db/pg-serials-http';

export const dynamic = "force-dynamic";

/** کالای سریال‌دار — ثبت سریال، جستجو، فروش، رهگیری */
export async function GET(req: NextRequest) {
  return postgresSerialsHttp(req);

}

/** ثبت سریال جدید (خرید/ورود به انبار) */
export async function POST(req: NextRequest) {
  return postgresSerialsHttp(req);

}

/** تغییر وضعیت سریال: فروختن، ارسال به تعمیر، برگشت به انبار */
export async function PATCH(req: NextRequest) {
  return postgresSerialsHttp(req);

}
