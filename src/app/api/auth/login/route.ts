import { NextRequest, NextResponse } from "next/server";
import { sessionCookie } from "@/lib/auth";
import { authenticate } from "@/lib/login";

import {postgresFailure} from '@/lib/db/pg-http';
import {readRequestJson} from '@/lib/request-json';

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await readRequestJson(req));
    const token = await authenticate(body?.email, body?.password, req.cookies.get("repaid_session")?.value,body.code);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(sessionCookie(token));
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return postgresFailure(error);

}
}
