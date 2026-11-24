
import {postgresCustomerFinanceHttp} from '@/lib/db/pg-customer-finance-http';
import { NextRequest } from "next/server";

export async function GET(req: NextRequest) {
  return postgresCustomerFinanceHttp(req,'payments');

}

export async function POST(req: NextRequest) {
  return postgresCustomerFinanceHttp(req,'payments');

}
