import {NextRequest} from 'next/server';

import {postgresCustomerCreditHttp} from '@/lib/db/pg-customer-credit-http';

import { fail } from '@/lib/api';

export const dynamic='force-dynamic';

export async function GET(req:NextRequest){try{
 return postgresCustomerCreditHttp(req);

}catch(e){return fail(e);}}

export async function POST(req:NextRequest){try{
 return postgresCustomerCreditHttp(req);

}catch(e){return fail(e);}}
