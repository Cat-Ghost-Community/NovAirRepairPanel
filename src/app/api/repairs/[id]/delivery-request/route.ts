import type {NextRequest} from 'next/server';
import { fail } from '@/lib/api';

import {postgresTrackingHttp} from '@/lib/db/pg-tracking-http';

export async function POST(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 try{
  return postgresTrackingHttp(req,'request',(await params).id);

}catch(error){return fail(error);}
}
