
import {postgresTeamHttp} from '@/lib/db/pg-team-http';
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/** کاتالوگ کامل دسترسی‌ها برای UI سوییچی */

export async function GET(req: NextRequest) {
  return postgresTeamHttp(req,undefined,true);

}

/** ذخیره دسترسی‌های یک کاربر — آرایه کامل {perm, effect} جایگزین می‌شود */
export async function PUT(req: NextRequest) {
  return postgresTeamHttp(req,undefined,true);

}
