
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** فهرست مکالمه‌های من — فیلتر/جست‌وجو سمت سرور */
export async function GET(req: NextRequest) {
  return postgresChatHttp(req,'conversations');

}

/** ساخت مکالمه: خصوصی، گروه، کانال یا مکالمهٔ عملیاتی مرتبط با پذیرش */
export async function POST(req: NextRequest) {
  return postgresChatHttp(req,'conversations');

}
