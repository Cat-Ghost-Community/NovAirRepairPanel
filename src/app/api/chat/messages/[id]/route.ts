
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** اکشن‌های یک پیام: ویرایش، حذف، واکنش، سنجاق */
export async function POST(req: NextRequest, { params }: Ctx) {
  return postgresChatHttp(req,'message',Number((await params).id));

}

/** یک پیام کامل (برای پرش از جست‌وجو و نمایش متنوع) */
export async function GET(req: NextRequest, { params }: Ctx) {
  return postgresChatHttp(req,'message',Number((await params).id));

}
