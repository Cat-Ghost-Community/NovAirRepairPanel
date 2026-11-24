
import {postgresInventoryCommandHttp} from '@/lib/db/pg-inventory-command-http';
import {postgresFailure} from '@/lib/db/pg-http';
import {pgId} from '@/lib/db/pg-customer-finance';
import { NextRequest } from "next/server";

import { MovementType } from "@/lib/inventory";

const ALLOWED: MovementType[] = ["purchase", "adjustment", "damage", "loss", "supplier_return", "warranty_return"];

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  {try{return postgresInventoryCommandHttp(req,pgId((await params).id));}catch(error){return postgresFailure(error);}}

}
