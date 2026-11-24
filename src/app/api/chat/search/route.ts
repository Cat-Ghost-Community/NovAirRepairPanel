
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** جست‌وجوی پیام‌ها — فقط در مکالمه‌هایی که کاربر عضو آن‌هاست */
export async function GET(req: NextRequest) {
  return postgresChatHttp(req,'search');

}
