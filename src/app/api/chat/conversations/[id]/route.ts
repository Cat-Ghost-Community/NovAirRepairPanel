
import {postgresChatHttp} from '@/lib/db/pg-chat-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** جزئیات مکالمه: اعضا، کارت موجودیت، پیام‌های سنجاق‌شده */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresChatHttp(req,'conversation',Number((await params).id));

}

/** اکشن‌های مکالمه: خواندن، تایپ، سنجاق، بی‌صدا، آرشیو، اعضا، ویرایش مشخصات */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresChatHttp(req,'conversation',Number((await params).id));

}
