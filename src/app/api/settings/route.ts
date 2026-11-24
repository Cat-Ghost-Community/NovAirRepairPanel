import { NextRequest } from "next/server";

import {postgresSettingsHttp} from '@/lib/db/pg-settings-http';

export async function POST(req: NextRequest) {
  return postgresSettingsHttp(req);

}
