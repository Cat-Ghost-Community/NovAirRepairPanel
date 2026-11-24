

import {postgresRepairItemsHttp} from '@/lib/db/pg-repair-items-http';
import { NextRequest } from "next/server";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; itemId: string }> }) {
  {const {id,itemId}=await params;return postgresRepairItemsHttp(req,id,itemId);}

}
