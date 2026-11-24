import { NextRequest } from 'next/server';

import {postgresReturnsHttp} from '@/lib/db/pg-returns-http';

export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 return postgresReturnsHttp(req);

}
export async function POST(req:NextRequest){
 return postgresReturnsHttp(req);

}
