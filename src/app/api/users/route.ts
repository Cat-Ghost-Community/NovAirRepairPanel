
import {postgresTeamHttp} from '@/lib/db/pg-team-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return postgresTeamHttp(req);

}

/** ساخت کاربر جدید — فقط مدیر ارشد */
export async function POST(req: NextRequest) {
  return postgresTeamHttp(req);

}
