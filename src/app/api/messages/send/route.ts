
import {postgresSmsHttp} from '@/lib/db/pg-sms-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** ارسال دستی پیام به مشتری — در صف ثبت می‌شود تا سرویس SMS آن را ارسال کند */
export async function POST(req: NextRequest) {
  return postgresSmsHttp(req,'queue');

}
