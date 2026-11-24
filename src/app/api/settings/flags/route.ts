import { NextRequest } from "next/server";

import {postgresSettingsHttp} from '@/lib/db/pg-settings-http';

export const dynamic = "force-dynamic";

const KNOWN = ["hide.prices", "repairs.only_assigned", "hide.costs"];

export async function GET(req: NextRequest) {
  return postgresSettingsHttp(req,true);

}

export async function POST(req: NextRequest) {
  return postgresSettingsHttp(req,true);

}
