
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** خلاصهٔ ناخواندهٔ چت — برای نشان منو (polling سبک) */
export async function GET(req: NextRequest) {
  return postgresChatHttp(req,'summary');

}
