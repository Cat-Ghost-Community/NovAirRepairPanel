import { NextRequest } from "next/server";

import {postgresInventoryToolsHttp} from '@/lib/db/pg-inventory-tools-http';

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return postgresInventoryToolsHttp(req);

}
