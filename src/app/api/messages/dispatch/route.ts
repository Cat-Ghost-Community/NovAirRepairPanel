
import {postgresSmsHttp} from '@/lib/db/pg-sms-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** صف پیام‌ها + ارسال دستی/تلاش مجدد/لغو */
export async function GET(req: NextRequest) {
  return postgresSmsHttp(req,'dispatch');

}

export async function PATCH(req: NextRequest) {
  return postgresSmsHttp(req,'dispatch');

}
