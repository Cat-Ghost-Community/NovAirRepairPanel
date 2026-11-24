
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** جریان رویدادها برای همگام‌سازی چند کاربر/چند تب — با polling کوتاه (cursor پایدار) */
export async function GET(req: NextRequest) {
  return postgresChatHttp(req,'events');

}
