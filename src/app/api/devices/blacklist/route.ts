
import {postgresDeviceSupportHttp} from '@/lib/db/pg-device-support-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return postgresDeviceSupportHttp(req,'blacklist');

}

/** حذف اشتباه از لیست سیاه (اگر دستگاهی به‌اشتباه ثبت شده باشد) */
export async function DELETE(req: NextRequest) {
  return postgresDeviceSupportHttp(req,'blacklist');

}
