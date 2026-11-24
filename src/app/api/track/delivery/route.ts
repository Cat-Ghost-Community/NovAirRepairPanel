import type {NextRequest} from 'next/server';

import {postgresTrackingHttp} from '@/lib/db/pg-tracking-http';

export async function POST(req:NextRequest){
 return postgresTrackingHttp(req,'sign');

}
