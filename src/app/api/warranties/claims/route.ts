
import {postgresWarrantyHttp} from '@/lib/db/pg-warranty-http';
import type {NextRequest} from 'next/server';

export async function POST(req:NextRequest){return postgresWarrantyHttp(req,true);}
export async function PATCH(req:NextRequest){return postgresWarrantyHttp(req,true);}
export async function DELETE(req:NextRequest){return postgresWarrantyHttp(req,true);}
