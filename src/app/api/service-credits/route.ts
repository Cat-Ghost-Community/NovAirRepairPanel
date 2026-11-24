
import {postgresServiceCreditsHttp} from '@/lib/db/pg-service-credits-http';
import {NextRequest} from 'next/server';
import { fail } from '@/lib/api';

export const dynamic='force-dynamic';
export async function GET(req:NextRequest){try{
 return postgresServiceCreditsHttp(req);

}catch(error){return fail(error);}}
export async function POST(req:NextRequest){try{
 return postgresServiceCreditsHttp(req);

}catch(error){return fail(error);}}
