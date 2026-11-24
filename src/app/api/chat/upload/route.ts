
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** آپلود پیوست چت — اعتبارسنجی پسوند/نوع/حجم سمت سرور */
export async function POST(req: NextRequest) {
  return postgresChatHttp(req,'upload');

}
