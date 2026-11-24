
import {postgresInventoryReadHttp} from '@/lib/db/pg-inventory-read-http';
import { NextRequest } from "next/server";

export async function GET(req: NextRequest) {
  return postgresInventoryReadHttp(req,'search');

}
