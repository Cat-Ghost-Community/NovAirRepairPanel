
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** پیام‌های صفحه‌بندی‌شدهٔ مکالمه (before/after/around برای پرش و بارگذاری تدریجی) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresChatHttp(req,'messages',Number((await params).id));

}

/** ارسال پیام — idempotent با client_key (ارسال دوباره همان client_key پیام تکراری نمی‌سازد) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresChatHttp(req,'messages',Number((await params).id));

}
