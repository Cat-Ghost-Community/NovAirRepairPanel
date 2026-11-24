
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** فهرست کارکنان برای انتخاب مخاطب/عضو — محدودهٔ شعبه رعایت می‌شود */
export async function GET(req: NextRequest) {
  return postgresChatHttp(req,'users');

}
