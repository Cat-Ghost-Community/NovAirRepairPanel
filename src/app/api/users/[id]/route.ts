
import {postgresTeamHttp} from '@/lib/db/pg-team-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** ویرایش کاربر: نام/نقش/شعبه/رنگ/فعال‌غیرفعال + ریست رمز توسط مدیر */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresTeamHttp(req,Number((await params).id));

}
