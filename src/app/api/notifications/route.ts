import { NextRequest } from "next/server";

import {postgresNotificationsHttp} from '@/lib/db/pg-notifications-http';

export async function GET(req: NextRequest) {
  return postgresNotificationsHttp(req);

}

export async function POST(req: NextRequest) {
  return postgresNotificationsHttp(req);

}
