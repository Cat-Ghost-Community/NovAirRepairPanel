

import {postgresRepairItemsHttp} from '@/lib/db/pg-repair-items-http';

import { NextRequest } from "next/server";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return postgresRepairItemsHttp(req,(await params).id);

}
