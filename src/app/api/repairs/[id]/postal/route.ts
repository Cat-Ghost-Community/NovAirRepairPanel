

import {postgresTrackingHttp} from '@/lib/db/pg-tracking-http';
import { NextRequest } from "next/server";

/** ثبت کد رهگیری پستی — هنگام ارسال پستی دستگاه پس از اتمام کار */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresTrackingHttp(req,'postal',(await params).id);

}
