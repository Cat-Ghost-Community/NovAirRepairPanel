
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** دریافت امن پیوست — فقط اعضای مکالمه (یا آپلودکننده برای فایل هنوز ارسال‌نشده) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresChatHttp(req,'attachment',Number((await params).id));

}
