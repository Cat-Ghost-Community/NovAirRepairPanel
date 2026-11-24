
import {postgresSupplierListHttp} from '@/lib/db/pg-supplier-list-http';
import {NextRequest} from 'next/server';

export async function POST(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 return postgresSupplierListHttp(req,(await params).id,'convert');
}