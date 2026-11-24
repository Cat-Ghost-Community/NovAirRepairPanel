
import {postgresWarrantyHttp} from '@/lib/db/pg-warranty-http';

import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {return postgresWarrantyHttp(req,false);

}

export async function POST(req:NextRequest){return postgresWarrantyHttp(req,false);}
export async function PATCH(req:NextRequest){return postgresWarrantyHttp(req,false);}
export async function DELETE(req:NextRequest){return postgresWarrantyHttp(req,false);}
