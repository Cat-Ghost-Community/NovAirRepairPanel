
import {postgresDeviceSupportHttp} from '@/lib/db/pg-device-support-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** یادآور سرویس دوره‌ای: دستگاه‌هایی که next_service_date آن‌ها رسیده یا نزدیک است */
export async function GET(req: NextRequest) {
  return postgresDeviceSupportHttp(req,'service-reminders');

}

/** ثبت/به‌روزرسانی سرویس دوره‌ای دستگاه */
export async function POST(req: NextRequest) {
  return postgresDeviceSupportHttp(req,'service-reminders');

}
