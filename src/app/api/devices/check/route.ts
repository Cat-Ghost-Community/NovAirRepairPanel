
import {postgresDeviceSupportHttp} from '@/lib/db/pg-device-support-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** بررسی سریال/IMEI: هشدار تکراری بودن + لیست سیاه دستگاه */
export async function GET(req: NextRequest) {
  return postgresDeviceSupportHttp(req,'check');

}

/** افزودن دستگاه به لیست سیاه */
export async function POST(req: NextRequest) {
  return postgresDeviceSupportHttp(req,'check');

}
