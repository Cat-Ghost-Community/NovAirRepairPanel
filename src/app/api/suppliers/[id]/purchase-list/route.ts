
import {postgresSupplierListHttp} from '@/lib/db/pg-supplier-list-http';

import { NextRequest } from "next/server";

const PURCHASE_PRIORITIES = ["low", "normal", "urgent"];

/** لیست خرید یک تأمین‌کننده: چه چیزهایی باید از این تأمین‌کننده خریده شود */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 return postgresSupplierListHttp(req,(await params).id,'list');

}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 return postgresSupplierListHttp(req,(await params).id,'list');

}
