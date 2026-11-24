

import {postgresRepairTransfersHttp} from '@/lib/db/pg-repair-transfers-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/* انتقال دستگاه بین تعمیرکاران با تایید دریافت */

export async function GET(req: NextRequest) {
  return postgresRepairTransfersHttp(req);

}

/** ارسال دستگاه برای تعمیرکار دیگر */
export async function POST(req: NextRequest) {
  return postgresRepairTransfersHttp(req);

}

/** تایید یا رد دریافت توسط تعمیرکار مقصد */
export async function PATCH(req: NextRequest) {
  return postgresRepairTransfersHttp(req);

}
