
import {postgresCustomerFinanceHttp} from '@/lib/db/pg-customer-finance-http';
import { NextRequest } from 'next/server';

export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
  return postgresCustomerFinanceHttp(req,'installments');

}
export async function POST(req:NextRequest){
  return postgresCustomerFinanceHttp(req,'installments');

}
